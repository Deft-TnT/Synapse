import assert from "node:assert/strict";
import test from "node:test";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
  readFileSync,
  unlinkSync,
} from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { setTimeout as pause } from "node:timers/promises";
import {
  attachUnassigned,
  projectFor,
  verifyAssignment,
} from "../src/codex-projects.ts";
import {
  ensureDesktop,
  desktopProject,
  newFolderLink,
  matchDesktop,
} from "../src/codex-desktop.ts";
import { withRegistration, gateFor } from "../src/project-gate.ts";
import {
  agyProject,
  prepareAgy,
  agyHasProject,
  serviceProject,
} from "../src/agy-projects.ts";
import { visibleReceiver, visibleRequest } from "../src/visible-chat.ts";

function fixture(t) {
  const home = mkdtempSync(
    join(realpathSync.native(tmpdir()), "synapse-projects-"),
  );
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 4 }));
  const parent = join(home, "outer"),
    name = "应用 & demo #1",
    root = join(parent, name),
    other = join(home, name);
  const ag = join(home, "config", "projects"),
    history = join(home, "antigravity-cli", "conversations");
  for (const d of [root, other, ag, history, join(home, "collaboration")])
    mkdirSync(d, { recursive: true });
  const project = (dir = root, id = randomUUID()) => {
    const file = join(ag, id + ".json");
    writeFileSync(
      file,
      JSON.stringify({
        id,
        name,
        projectResources: {
          resources: [{ folderUri: pathToFileURL(dir).href }],
        },
      }),
    );
    return { id, file };
  };
  const bind = (pid) => {
    const id = randomUUID(),
      file = join(history, id + ".db");
    const db = new DatabaseSync(file);
    db.exec("CREATE TABLE trajectory_metadata_blob(data BLOB)");
    db.prepare("INSERT INTO trajectory_metadata_blob VALUES(?)").run(
      Buffer.concat([Buffer.from([0x92, 1, 36]), Buffer.from(pid)]),
    );
    db.close();
    return id;
  };
  return { home, parent, root, other, name, project, bind };
}

test("Codex registers the exact child directory, never its parent or a same-named clone", async (t) => {
  const { root, other, parent, name } = fixture(t);
  const calls = [];
  const call = async (m, p) => {
    calls.push(m);
    if (m === "project/list")
      return {
        data: [
          { id: "clone", roots: [{ path: other }] },
          { id: "outer", roots: [{ path: parent }] },
        ],
      };
    assert.equal(p.name, name);
    assert.equal(p.roots[0].path, root);
    return { project: { id: "here", roots: p.roots } };
  };
  assert.equal(await projectFor(call, root), "here");
  assert.deepEqual(calls, ["project/list", "project/create"]);
  await assert.rejects(
    projectFor(
      async (m) =>
        m === "project/list"
          ? { data: [] }
          : { project: { id: "clone", roots: [{ path: other }] } },
      root,
    ),
    /未确认/,
  );
});

test("a desktop mapping disambiguates duplicate server roots; stale ids and switched threads fail closed", async (t) => {
  const { root, other } = fixture(t);
  const list = async () => ({
    data: ["stale", "linked"].map((id) => ({ id, roots: [{ path: root }] })),
  });
  await assert.rejects(projectFor(list, root), /多个/);
  assert.equal(
    await projectFor(list, root, { serverIds: ["linked"] }),
    "linked",
  );
  await assert.rejects(
    projectFor(list, root, { serverIds: ["missing"] }),
    /不一致/,
  );
  await assert.rejects(
    projectFor(list, root, { serverIds: ["stale", "linked"] }),
    /不一致/,
  );
  for (const thread of [
    { projectId: "wrong", cwd: root },
    { projectId: "linked", cwd: other },
  ])
    await assert.rejects(
      verifyAssignment(thread, root, { id: "linked" }),
      /未确认/,
    );
});

test("desktop preferences are only read, filtered by exact root, never edited to set trust", async (t) => {
  const { home, root, other } = fixture(t);
  assert.equal(await desktopProject(root, home), undefined);
  const dbFile = join(home, ".codex-global-state.sqlite");
  const db = new DatabaseSync(dbFile);
  db.exec("CREATE TABLE settings(scope TEXT,key TEXT,value TEXT)");
  const insert = db.prepare("INSERT INTO settings VALUES('global',?,?)");
  insert.run(
    "local-projects",
    JSON.stringify({
      a: { id: "a", name: "actual", rootPaths: [root] },
      b: { id: "b", rootPaths: [other] },
    }),
  );
  insert.run(
    "app-server-project-id-by-legacy-project-id-by-host",
    JSON.stringify({ local: { a: "p1", b: "p2" } }),
  );
  db.close();
  const before = readFileSync(dbFile);
  assert.deepEqual(await desktopProject(root, home), {
    id: "a",
    serverIds: ["p1"],
    name: "actual",
  });
  assert.equal(await desktopProject(home, home), null);
  assert.deepEqual(before, readFileSync(dbFile));
  assert.throws(
    () =>
      matchDesktop(
        [
          {
            key: "local-projects",
            value: JSON.stringify({
              a: { id: "a", rootPaths: [root] },
              b: { id: "b", rootPaths: [root] },
            }),
          },
        ],
        root,
      ),
    /多个/,
  );
});

test("Codex asks once with only a folder URI, and never proceeds on denial, missing mapping or cancellation", async (t) => {
  const { root } = fixture(t);
  const url = new URL(newFolderLink(root));
  assert.equal(url.searchParams.size, 1);
  assert.equal(url.searchParams.get("path"), root);
  let count = 0;
  const accepted = { id: "desktop", serverIds: ["app"] };
  assert.equal(
    await ensureDesktop(
      root,
      {},
      async () => (count ? accepted : null),
      async () => count++,
      500,
      2,
    ),
    accepted,
  );
  assert.equal(count, 1);
  await assert.rejects(
    ensureDesktop(
      root,
      {},
      async () => null,
      async () => count++,
      2,
      1,
    ),
    /信任/,
  );
  await assert.rejects(
    ensureDesktop(
      root,
      {},
      async () => ({ id: "d", serverIds: [] }),
      async () => assert.fail(),
      2,
      1,
    ),
    /信任/,
  );
  const req = {
    task_id: "one",
    state: "DISPATCHED",
    project: root,
    executor: { client: "codex" },
  };
  const gate = gateFor(req, async () => ({
    task: { ...req, state: "CANCELLED" },
  }));
  await assert.rejects(
    ensureDesktop(
      root,
      gate,
      async () => null,
      async () => assert.fail(),
    ),
    /取消/,
  );
});

test("independent MCP clients serialize registration, release after exceptions and permit unrelated projects", async (t) => {
  const { home, root, other } = fixture(t);
  const order = [];
  let ready;
  const started = new Promise((r) => {
    ready = r;
  });
  const a = withRegistration(
    "codex",
    root,
    async () => {
      order.push("first");
      ready();
      await pause(70);
      order.push("done");
    },
    home,
  );
  await started;
  const b = withRegistration(
    "codex",
    root,
    async () => {
      order.push("second");
    },
    home,
  );
  await withRegistration(
    "codex",
    other,
    async () => {
      order.push("other");
    },
    home,
  );
  await Promise.all([a, b]);
  assert.deepEqual(order, ["first", "other", "done", "second"]);
  await assert.rejects(
    withRegistration(
      "antigravity",
      root,
      async () => {
        throw Error("stop");
      },
      home,
    ),
    /stop/,
  );
  assert.equal(
    await withRegistration("antigravity", root, async () => true, home),
    true,
  );
});

test("agy --new-project confirms the created native id before input; later visits reuse --project", async (t) => {
  const { home, root, other, project, bind } = fixture(t);
  project(other);
  const first = await prepareAgy(root, undefined, {}, home);
  assert.deepEqual(first.args, ["--new-project"]);
  const p = project();
  const sid = bind(p.id);
  assert.deepEqual(await first.confirm(sid, {}), {
    project_id: p.id,
    project_scope: "cli",
  });
  assert.deepEqual((await prepareAgy(root, undefined, {}, home)).args, [
    "--project",
    p.id,
  ]);
  const resume = await prepareAgy(root, sid, { previousId: p.id }, home);
  assert.deepEqual(resume.args, []);
  await resume.confirm(sid, {});
  const saved = process.env.ANTIGRAVITY_PROJECT_ID;
  try {
    process.env.ANTIGRAVITY_PROJECT_ID = p.id;
    assert.equal(serviceProject(root, home), p.id);
    assert.throws(() => serviceProject(other, home), /没有绑定/);
  } finally {
    if (saved === undefined) delete process.env.ANTIGRAVITY_PROJECT_ID;
    else process.env.ANTIGRAVITY_PROJECT_ID = saved;
  }
});

test("agy default-project fallback, switched projects and missing session files are rejected without guessing", async (t) => {
  const { home, root, other, project, bind } = fixture(t);
  const a = project(),
    b = project(other),
    sid = bind(b.id);
  const request = await prepareAgy(root, undefined, {}, home);
  await assert.rejects(
    request.confirm(bind("default-cli-project"), {}),
    /没有绑定/,
  );
  await assert.rejects(
    request.confirm(bind(a.id), { project_id: b.id }),
    /没有绑定/,
  );
  await assert.rejects(
    prepareAgy(root, sid, { previousId: a.id }, home),
    /没有绑定/,
  );
  await assert.rejects(
    prepareAgy(root, bind(a.id), { previousId: b.id }, home),
    /没有绑定/,
  );
  assert.equal(await agyHasProject("../invalid", a.id, home), false);
  assert.equal(await agyHasProject(randomUUID(), a.id, home), false);
  unlinkSync(a.file);
  await assert.rejects(request.confirm(bind(a.id), {}), /没有绑定/);
  project();
  project();
  assert.throws(() => agyProject(root, home), /多个/);
});

test("visible handoff requires a native identity and matching project; a hint alone cannot claim work", (t) => {
  const { root, other } = fixture(t);
  const receiver = (sid, paths = [], sessions = []) =>
    visibleReceiver("codex", sid, root, new Set(paths), sessions, other);
  assert.throws(() => receiver(undefined), /原生/);
  assert.throws(() => receiver("await-foo"), /原生/);
  assert.throws(() => receiver("real"), /交接目录/);
  assert.throws(
    () => receiver("real", [], [{ source: "codex", id: "real", cwd: other }]),
    /交接目录/,
  );
  assert.equal(
    receiver("real", [], [{ source: "codex", id: "real", cwd: root }]).binding,
    "native-visible",
  );
  const task = { target: "codex", access: "read", review: false };
  for (const patch of [
    { access: "write" },
    { model: "x" },
    { effort: "high" },
    { repair_rounds: 1 },
    { review: true },
  ]) {
    assert.throws(
      () => visibleRequest({ ...task, ...patch }, "antigravity", {}),
      /只读/,
    );
  }
  assert.equal(visibleRequest(task, "antigravity", {}).route, "visible");
});
test("legacy unassigned threads can join only the exact verified project and require readback", async (t) => {
  const { root, other } = fixture(t);
  const calls = [];
  const call = async (method, params) => {
    calls.push(method);
    assert.equal(params.threadId, "known");
    if (method === "thread/metadata/update")
      assert.equal(params.projectId, "expected");
    return { thread: { id: "known", cwd: root, projectId: "expected" } };
  };
  const thread = { id: "known", cwd: root, projectId: null };
  const repaired = await attachUnassigned(
    call,
    thread,
    root,
    "known",
    "expected",
  );
  assert.equal(repaired.projectId, "expected");
  assert.deepEqual(calls, ["thread/metadata/update", "thread/read"]);
  await assert.rejects(
    attachUnassigned(call, thread, other, "known", "expected"),
    /不匹配/,
  );
  await assert.rejects(
    attachUnassigned(call, thread, root, "unknown", "expected"),
    /不匹配/,
  );
  await attachUnassigned(
    call,
    { ...thread, projectId: "third" },
    root,
    "known",
    "expected",
  );
  assert.equal(calls.length, 2);
  await assert.rejects(
    attachUnassigned(
      async () => ({ thread }),
      thread,
      root,
      "known",
      "expected",
    ),
    /未确认/,
  );
});
