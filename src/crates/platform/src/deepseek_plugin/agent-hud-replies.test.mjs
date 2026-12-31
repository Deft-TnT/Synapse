// The real plugin against an in-process Harness 0.4 SDK stand-in. No provider
// calls, settings changes, user sessions or authentication data.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
const source = ["agent-hud","agent-hud-inbox","agent-hud-starts","agent-hud-steer","agent-hud-replies","agent-hud-channel"]
  .map(name=> fs.readFileSync(new URL(name+".mjs",import.meta.url),"utf8")).join("\n");
const {start} = await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
const chosen={provider:"ds",model:"flash",reasoningEffort:"off"};
const sessionId="session-test";
const usage={inputTokens:191,outputTokens:6,cacheReadTokens:420,cacheWriteTokens:2,totalTokens:619};
function open(t){
  const cwd=fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(),"reply-")));
  const replies=path.join(cwd,"direct");
  fs.mkdirSync(replies);
  const on=new Map(),sent=[];
  const session={id:sessionId,header:{cwd}};
  let model;
  const agent={id:sessionId,session,model:{select(v){model=v},current(){return model}}};
  const services={
    sessionController:{
      resolveAgent:async()=>({agent}),
      create:async()=>({sessionId,cwd}),
      prompt:async p=>{sent.push(p);return {accepted:true}},
    },
    modelController:{
      catalog:()=>({default:chosen,groups:[{id:"ds",name:"DS",models:[{id:"flash",name:"Flash",reasoning:{efforts:[{id:"off",name:"Off"}]}}]}]}),
    },
  };
  const ctx={get:k=>services[k],agents:{list:()=>[agent]},on(k,f){on.set(k,[...(on.get(k)||[]),f])}};
  const emit=(k,...args)=>{for(const f of on.get(k)||[])f(...args)};
  const plugin=start(ctx,cwd,{host:4242,checkInMs:60000,promptPollMs:60000});
  t.after(()=>{plugin.stop();fs.rmSync(cwd,{recursive:true,force:true})});
  const send=async(resume=false)=>{
    const id=randomUUID(), file=id+".json";
    const dir=path.join(cwd,resume?"prompts":"starts",resume?sessionId:"4242");
    fs.mkdirSync(dir,{recursive:true});
    const initial=sent.length;
    fs.writeFileSync(path.join(replies,file),JSON.stringify({id,project:cwd,until:Date.now()+120000,session:resume?sessionId:null}));
    const text="只读，直接简答。\n测试内容";
    fs.writeFileSync(path.join(dir,file),JSON.stringify({text,id,cwd,model:{...chosen,expectedFolder:cwd}}));
    plugin.tick();
    for(let i=0;i<100&&sent.length===initial;i++)await delay(10);
    assert.equal(sent.length,initial+1);
    assert.equal(sent.at(-1).requestId,id);
    assert.deepEqual(sent.at(-1).content,[{type:"text",text}]);
    assert.deepEqual(model,chosen);
    assert.equal(JSON.parse(fs.readFileSync(path.join(cwd,"hosts","4242.json"))).channelVersion,5);
    return id;
  };
  const reply=id=>{
    const f=path.join(replies,id+".reply.json");
    return fs.existsSync(f)?JSON.parse(fs.readFileSync(f)):undefined;
  };
  const claim=(id,turn=3)=>emit("agent/inbox/claimed",{agent,message:{source:{kind:"user",rpcId:id}},turn});
  const event=(type,data={},o=session)=>emit("session/event",o,{type,data:{turn:3,...data}});
  const answer=(text,extra={},o=session)=>event("assistant/message",{message:{source:chosen,content:[{type:"reasoning",text:"never export"},{type:"text",text}]},usage,...extra},o);
  const finish=(turn=3)=>event("turn/end",{turn,reason:{kind:"completed"}});
  return {send,claim,event,answer,finish,reply,session,agent,emit,cwd};
}
test("DSH 0.4 binds by request, session and turn and exports only final text and actual use",async t=>{
  const {send,claim,answer,finish,reply,session}=open(t);
  const id=await send();
  claim(randomUUID());
  answer("unrelated");finish();
  assert.equal(reply(id),undefined);
  claim(id);
  answer("different session",{}, {...session,id:"other"});
  answer("wrong turn",{turn:4});finish(4);
  assert.equal(reply(id),undefined);
  answer("57");finish();
  const got=reply(id);
  assert.equal(got.event,"result");assert.equal(got.work,"57");
  assert.equal(got.turn_id,"3");assert.equal(got.session_id,sessionId);
  assert.equal(got.task_id,id);
  assert.equal(got.evidence.model,"ds/flash");assert.equal(got.evidence.effort,"off");
  assert.deepEqual(got.evidence.usage,{input:613,output:6,cached:420});
  assert(!JSON.stringify(got).includes("never export"));
  answer("late");finish();
  assert.deepEqual(reply(id),got);
});
test("a resumed question counts distinct steps, drops tool content and uses the last answer", async t=>{
  const {send,claim,answer,finish,reply}=open(t);
  const id=await send(true);
  claim(id);
  answer("",{step:1,message:{content:[{type:"tool-call",text:"private"}],source:chosen}});
  answer("last",{step:2});answer("duplicate",{step:2});finish();
  assert.equal(reply(id).work,"last");
  assert.deepEqual(reply(id).evidence.usage,{input:1226,output:12,cached:840});
  assert(!JSON.stringify(reply(id)).includes("private"));
});
test("interleaving, lost ticket, moved folder, interrupted generation and incomplete usage fail closed",async t=>{
  for(const failure of ["mixed","removed","moved","interrupted","usage","aborted","agent ended"]) {
    const {send,claim,answer,finish,event,reply,session,agent,emit,cwd}=open(t);
    const id=await send();claim(id);
    if (failure==="mixed")claim(randomUUID());
    if (failure==="moved")session.header.cwd=path.dirname(cwd);
    if (failure==="removed")fs.unlinkSync(path.join(cwd,"direct",id+".json"));
    if (failure==="aborted")event("turn/end",{reason:{kind:"aborted"}});
    if (failure==="agent ended")emit("agent/disposed",{agent});
    answer("never conflate",{interrupted:failure==="interrupted",usage:undefined});
    finish();
    if (failure==="removed")assert.equal(reply(id),undefined);
    else if(failure==="usage"){
      assert.equal(reply(id).event,"result");assert.equal(reply(id).evidence.usage,undefined);
    } else {
      assert.equal(reply(id).event,"stopped");assert.equal(reply(id).work,undefined);
    }
  }
});

test("DSH treats a conflicting native total as unknown without losing the answer",async t=>{
  const {send,claim,answer,finish,reply}=open(t);
  const id=await send();claim(id);
  answer("ok",{usage:{...usage,totalTokens:99}});finish();
  assert.equal(reply(id).work,"ok");assert.equal(reply(id).evidence.usage,undefined);
});

test("DSH startup retries empty and failed catalogs, publishes immediately and keeps a warm cache",async t=>{
  const cwd=fs.mkdtempSync(path.join(tmpdir(),"dsh-cold-"));
  const file=path.join(cwd,"hosts","4242.json");
  let now=Date.now(),calls=0;
  const reader={async catalog(){
    calls++;
    if(calls===1)return {groups:[]};
    if(calls===2)throw Error("account loading");
    return {groups:[{id:"ds",models:[{id:"flash"}]}]};
  }};
  const ctx={get:k=>k==="modelController"?reader:undefined,agents:{list:()=>[]},on(){}};
  const plugin=start(ctx,cwd,{now:()=>now,host:4242,checkInMs:60000,promptPollMs:60000});
  t.after(()=>{plugin.stop();fs.rmSync(cwd,{recursive:true,force:true})});
  const tick=async delta=>{now+=delta;plugin.tick();await delay(0)};
  await tick(0);
  assert.equal(calls,1);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).models.groups,[]);
  await tick(4999);assert.equal(calls,1);
  await tick(1);assert.equal(calls,2);
  await tick(9999);assert.equal(calls,2);
  await tick(1);assert.equal(calls,3);
  assert.equal(JSON.parse(fs.readFileSync(file)).models.groups[0].models[0].id,"flash");
  await tick(599999);assert.equal(calls,3);
  now++;plugin.tick();plugin.stop();await delay(0);
  assert.equal(fs.existsSync(file),false,"a late reply must not resurrect an unloaded plugin");
});
