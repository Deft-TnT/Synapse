import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export async function visibleHandoff({
  call,
  sender,
  receiver,
  root,
  project,
  report,
}) {
  const native = () => readFileSync(join(root, "native.log"), "utf8");
  const launches = () => native().match(/thread\/start/g)?.length;
  const before = launches();
  const request = {
    message_id: "vis-1",
    target: "codex",
    project_path: project,
    delivery: "visible",
    task: "Read-only visible handoff",
    access: "read",
    review: false,
    wait_mode: "await",
  };
  const handoff = await call(sender, "delegate_task", request);
  assert.equal(handoff.status, "AWAITING_RECEIVER");
  const { task_id } = handoff;
  const args = handoff.accept_in_target.arguments;
  assert.equal(args.task_id, task_id);
  const retry = await call(sender, "delegate_task", request);
  assert.equal(retry.task_id, task_id);
  assert.equal(
    (
      await receiver.callTool({
        name: "accept_task",
        arguments: { ...args, project_path: root },
      })
    ).isError,
    true,
  );
  writeFileSync(join(project, "pending"), "before claim");
  const accepted = await call(receiver, "accept_task", args);
  assert.equal(accepted.task_id, task_id);
  assert.match(accepted.prompt, /Read-only visible handoff/);
  const contract = JSON.parse(
    accepted.prompt.match(/synapse\.submit_result\((.+)\)$/)[1],
  );
  assert.equal(contract.task_id, task_id);
  assert.equal(typeof contract.report.work, "string");
  assert.equal(accepted.prompt.split(task_id).length, 2);
  assert.equal(
    (await receiver.callTool({ name: "accept_task", arguments: args })).isError,
    true,
  );
  const brief = await call(receiver, "get_task_status", {
    task_id,
    brief: true,
  });
  assert.equal(brief.task.access, "read");
  assert.equal(brief.task.review, false);
  assert.equal(brief.task.task, "Read-only visible handoff");
  const short = { task_id, report: { work: report.work } };
  const result = await call(receiver, "submit_result", short);
  assert.equal(result.task.state, "COMPLETED");
  assert.equal(result.task.report, undefined);
  assert.equal((await call(receiver, "submit_result", short)).duplicate, true);
  assert.equal(
    (
      await receiver.callTool({
        name: "submit_result",
        arguments: { task_id, report: { work: "different" } },
      })
    ).isError,
    true,
  );
  const read = await call(sender, "await_task_result", {
    task_id,
    binding_token: handoff.binding_token,
  });
  assert.equal(read.task.receipt.route, "visible");
  assert.equal(read.task.executor.sessionId, "codex-1");
  assert.equal(read.task.scoped_diff.files.length, 0);
  assert.deepEqual(read.task.report, short.report);
  const stored = (
    await call(sender, "get_task_status", {
      task_id,
      binding_token: handoff.binding_token,
    })
  ).task;
  assert.equal(stored.report.work, report.work);
  assert.deepEqual(stored.report.tests, []);
  assert.deepEqual(stored.report.risks, []);
  assert.equal(launches(), before);
}
