import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  realpathSync,
} from "node:fs";
import { agyChatProof, desktopChatRoots } from "../src/agy-projects.ts";
import {
  codexChatRoot,
  codexSenderRoots,
  receiveInProject,
} from "../src/visible-chat.ts";
import { bind, canonical, workspaceRoots } from "../src/binding.ts";
import { connectionBinding } from "../src/caller-binding.ts";

function app(t) {
  // Windows CI may report an 8.3 TEMP alias. Pass real workspace paths.
  const home = mkdtempSync(
    join(realpathSync.native(tmpdir()), "synapse-ag-app-"),
  );
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 3 }));
  const cwd = join(home, "安装路径");
  const config = join(home, "config", "projects");
  for (const p of [cwd, config]) mkdirSync(p, { recursive: true });
  const project = (parent) => {
    const dir = join(home, parent, "联调");
    mkdirSync(dir, { recursive: true });
    const id = randomUUID();
    writeFileSync(
      join(config, id + ".json"),
      JSON.stringify({
        id,
        projectResources: {
          resources: [{ folderUri: pathToFileURL(dir).href }],
        },
      }),
    );
    return { id, dir };
  };
  const history = (
    pid,
    client = "antigravity",
    sid = randomUUID(),
    tag = true,
  ) => {
    const dir = join(home, client, "conversations");
    mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(join(dir, sid + ".db"));
    db.exec("CREATE TABLE trajectory_metadata_blob(data BLOB)");
    db.prepare("INSERT INTO trajectory_metadata_blob VALUES (?)").run(
      Buffer.concat([
        Buffer.from(tag ? [0x92, 1, 36] : [0x0a, 36]),
        Buffer.from(pid),
      ]),
    );
    db.close();
    return sid;
  };
  const accept = (sid, path, roots = [], rows = []) =>
    receiveInProject(
      "antigravity",
      sid,
      path,
      new Set(roots),
      rows,
      cwd,
      (root, session) => agyChatProof(root, session, home, ""),
    );
  return { home, history, accept, a: project("a"), b: project("b") };
}

test("an unindexed desktop sender with no project_path is bound to the host's project, not the install cwd", async (t) => {
  const { home, history, a, b } = app(t);
  const sid = history(a.id);
  const uris = await desktopChatRoots(sid, [], home);
  const send = (project) =>
    bind(
      "antigravity",
      uris,
      home,
      [],
      { client: "antigravity", sessionId: sid },
      undefined,
      Date.now(),
      { awaiting: true, connection: "local", project },
    );
  assert.equal(send(undefined).actor.project, canonical(a.dir));
  assert.throws(() => send(b.dir), /不一致/);
  await assert.rejects(
    desktopChatRoots(sid, [pathToFileURL(b.dir).href], home),
    /项目/,
  );
  assert.deepEqual(await desktopChatRoots(randomUUID(), [], home), []);
});

test("Codex sender uses its exact indexed folder or a matching native thread/read when no hints exist", async (t) => {
  const { home, a, b } = app(t);
  const id = randomUUID();
  const read = async () => canonical(a.dir);
  const rows = [{ source: "codex", id, cwd: b.dir }];
  assert.ok(
    workspaceRoots(await codexSenderRoots(id, [], home, read)).has(
      canonical(a.dir),
    ),
  );
  assert.ok(
    workspaceRoots(await codexSenderRoots(id, rows, home, read)).has(
      canonical(b.dir),
    ),
  );
  await assert.rejects(
    codexSenderRoots(
      id,
      [...rows, { source: "codex", id, cwd: a.dir }],
      home,
      read,
    ),
    /project_path/,
  );
  await assert.rejects(
    codexSenderRoots(id, [], home, async () => undefined),
    /project_path/,
  );
  let closed = 0;
  const provider = (threadId) => async () => ({
    async call(method, p) {
      assert.equal(method, "thread/read");
      assert.deepEqual(p, { threadId: id, includeTurns: false });
      return { thread: { id: threadId, cwd: a.dir } };
    },
    async close() {
      closed++;
    },
  });
  assert.equal(await codexChatRoot(id, home, provider(id)), canonical(a.dir));
  assert.equal(
    await codexChatRoot(id, home, provider(randomUUID())),
    undefined,
  );
  assert.equal(closed, 2);
});

test("explicit project_path cannot override an unindexed native Codex thread for dispatch, discovery or acceptance", async (t) => {
  const { a, b } = app(t);
  const sessionId = randomUUID();
  const named = { client: "codex", sessionId };
  const snapshot = { sessions: [], named };
  let roots = [];
  const server = {
    server: {
      getClientCapabilities: () => ({ roots: {} }),
      listRoots: async () => ({
        roots: roots.map((dir) => ({ uri: pathToFileURL(dir).href })),
      }),
    },
  };
  const { resolve } = connectionBinding(server, "codex", async (id) => {
    assert.equal(id, sessionId);
    return canonical(a.dir);
  });
  for (const op of ["list_sessions", "delegate_task", "accept_task"]) {
    const send = (path) =>
      resolve(op, { project_path: path, wait_mode: "await" }, snapshot);
    roots = [];
    assert.equal((await send(a.dir)).actor.project, canonical(a.dir));
    await assert.rejects(send(b.dir), /不一致|交接目录/);
    roots = [b.dir];
    await assert.rejects(send(b.dir), /不一致/);
    roots = [a.dir, b.dir];
    await assert.rejects(send(b.dir), /不一致|交接目录/);
  }
});

test("Antigravity CLI session restricts the relay to its project even when the supplied path is valid", async (t) => {
  const { home, history, a, b } = app(t);
  const id = history(a.id, "antigravity-cli");
  const roots = await desktopChatRoots(id, [], home);
  assert.deepEqual([...workspaceRoots(roots)], [canonical(a.dir)]);
  await assert.rejects(
    desktopChatRoots(id, [pathToFileURL(b.dir).href], home),
    /项目/,
  );
  history(b.id, "antigravity", id);
  await assert.rejects(desktopChatRoots(id, [], home), /项目/);
});

test("Antigravity desktop can claim an unindexed conversation by native project metadata, without MCP roots or useful cwd", async (t) => {
  const { home, history, a, b, accept } = app(t);
  const sid = history(a.id);
  const actor = await accept(sid, a.dir);
  assert.equal(actor.sessionId, sid);
  assert.equal(actor.project, canonical(a.dir));
  assert.equal(actor.binding, "native-visible");
  await assert.rejects(accept(sid, b.dir), /交接目录/);
  await assert.rejects(accept(sid, a.dir, [canonical(b.dir)]), /交接目录/);
  await assert.rejects(
    accept(
      sid,
      a.dir,
      [],
      [{ id: sid, client: "antigravity", project: b.dir }],
    ),
    /交接目录/,
  );
  assert.equal(await agyChatProof(a.dir, sid, home, b.id), false);
  const cli = history(a.id, "antigravity-cli");
  assert.equal((await accept(cli, a.dir)).project, actor.project);
});
test("Antigravity never infers a project from titles, duplicate identities or a client hint", async (t) => {
  const { history, a, b, accept } = app(t);
  const trial = history(a.id, "antigravity", randomUUID(), false);
  await assert.rejects(accept(trial, a.dir), /交接目录/);
  const sid = history(a.id);
  history(b.id, "antigravity-cli", sid);
  await assert.rejects(accept(sid, a.dir), /交接目录/);
  await assert.rejects(accept(randomUUID(), a.dir), /交接目录/);
  await assert.rejects(accept(undefined, a.dir), /原生会话/);
  await assert.rejects(accept("../bad", a.dir), /交接目录/);
});
