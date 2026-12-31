import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { canonical } from "./binding.ts";
import { DeliveryRefused } from "./delivery-errors.ts";
import type { Data } from "./native-clients.ts";

export type ProjectGate = {
  previousId?: string;
  direct?: (reply: Data) => void;
  check?: () => Promise<void>;
  codexReleased?: (canOpen: boolean) => void;
};

export function gateFor(
  t: Data,
  ctl: (op: string, p: Data) => Promise<Data>,
): ProjectGate {
  return {
    previousId: t.resume_project_id ?? t.receipt?.project_id ?? undefined,
    async check() {
      const { task } = await ctl("status", { task_id: t.task_id });
      if (
        task?.task_id !== t.task_id ||
        task.state !== t.state ||
        task.project !== t.project ||
        task.executor?.client !== t.executor.client ||
        !["DISPATCHED", "REVISING"].includes(task.state)
      )
        throw new DeliveryRefused("派发已取消或状态已改变，未发送任务正文。");
    },
  };
}

type Db = {
  exec(sql: string): void;
  prepare(sql: string): {
    all(...args: unknown[]): Data[];
    run(...args: unknown[]): { changes: number };
  };
  close(): void;
};

// The packaged relay uses Bun. The same code also runs in the Node test runner.
export async function openProjectDb(
  path: string,
  readOnly: boolean,
): Promise<Db> {
  if (existsSync(path) && !lstatSync(path).isFile())
    throw Error("Invalid project database");
  const bun = !!process.versions.bun;
  const module = bun ? "bun:sqlite" : "node:sqlite";
  const sql = await import(module);
  const db: Db = bun
    ? new sql.Database(path, readOnly ? { readonly: true } : { create: true })
    : new sql.DatabaseSync(path, { readOnly });
  db.exec(
    readOnly
      ? "PRAGMA query_only=ON; PRAGMA busy_timeout=800"
      : "PRAGMA busy_timeout=1200",
  );
  return db;
}

// Two read-only tasks can race across different MCP processes. Only serialize
// native project registration. Never keep a SQLite transaction open while the
// user confirms a folder or while a model is running.
export async function withRegistration<T>(
  client: string,
  cwd: string,
  run: () => Promise<T>,
  data = process.env.AGENTHUD_DATA_DIR,
): Promise<T> {
  if (!data) return run();
  const key = createHash("sha256")
    .update(client + "\0" + canonical(cwd))
    .digest("hex");
  const token = randomUUID();
  const db = await openProjectDb(
    join(data, "collaboration", "project-leases.sqlite"),
    false,
  );
  try {
    db.exec(
      "CREATE TABLE IF NOT EXISTS leases (id TEXT PRIMARY KEY, token TEXT NOT NULL, until_ms INTEGER NOT NULL)",
    );
    const acquire = db.prepare(
      "INSERT INTO leases VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET token=excluded.token,until_ms=excluded.until_ms WHERE leases.until_ms<=?",
    );
    const end = Date.now() + 70_000;
    for (;;) {
      const now = Date.now();
      if (acquire.run(key, token, now + 120_000, now).changes) break;
      if (now > end)
        throw new DeliveryRefused(
          "另一项协作仍在建立同一项目，请确认客户端的项目提示后重试。",
        );
      await pause(250);
    }
    try {
      return await run();
    } finally {
      db.prepare("DELETE FROM leases WHERE id=? AND token=?").run(key, token);
    }
  } finally {
    db.close();
  }
}
export function sameDirectory(path: unknown, key: string) {
  try {
    return typeof path === "string" && canonical(path) === key;
  } catch {
    return false;
  }
}
