import { test } from "node:test";
import assert from "node:assert/strict";
import childProcess, { type SpawnOptions } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { EngineClient } from "../src/index.ts";

// Run a real child on all platforms. Only its command line is substituted
// in this test worker so Windows doesn't need to execute a shebang file.
const responder = String.raw`
process.stdin.once("data",(line)=>{
 const {id}=JSON.parse(String(line));
 const bytes=Buffer.from(JSON.stringify({id,result:{title:"中文会话😀"}})+"\n");
 const first=bytes.indexOf(Buffer.from("中"))+1;
 const second=bytes.indexOf(Buffer.from("😀"))+2;
 process.stdout.write(bytes.subarray(0,first));
 setTimeout(()=>process.stdout.write(bytes.subarray(first,second)),40);
 setTimeout(()=>process.stdout.write(bytes.subarray(second)),80);
});
`;
test("an answer split inside Chinese and emoji characters arrives whole", async (t) => {
  const spawn = childProcess.spawn;
  const runner = t.mock.method(
    childProcess,
    "spawn",
    (file: string, args: string[], options: SpawnOptions) => {
      assert.equal(file, process.execPath);
      assert.deepEqual(args, []);
      return spawn(file, ["-e", responder], options);
    },
  );
  syncBuiltinESMExports();
  const client = new EngineClient(process.execPath);
  try {
    const result = await client.request<{ title: string }>(
      "snapshot",
      {},
      10000,
    );
    assert.equal(result.title, "中文会话😀");
    assert.equal(runner.mock.callCount(), 1);
  } finally {
    client.close();
    runner.mock.restore();
    syncBuiltinESMExports();
  }
});
