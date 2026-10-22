import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
test('MCP stdio handshake, durable tools, errors and clean JSON output',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'desk-mcp-'));
 const p=spawn(process.execPath,[fileURLToPath(new URL('../mcp.mjs',import.meta.url))],{windowsHide:true,env:{...process.env,SESSION_DESK_DB:join(dir,'desk.sqlite'),SESSION_DESK_WORKSPACE:dir}});
 let buffer='',seq=0;const pending=new Map();
 p.stdout.on('data',chunk=>{buffer+=chunk;let idx;while((idx=buffer.indexOf('\n'))>=0){const m=JSON.parse(buffer.slice(0,idx));buffer=buffer.slice(idx+1);pending.get(m.id)?.(m);pending.delete(m.id);}});
 const rpc=(method,params)=>new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>reject(new Error('RPC timeout')),4000);pending.set(id,m=>{clearTimeout(timer);resolve(m);});p.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');});
 try{
  assert.equal((await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'test',version:'1'}})).result.serverInfo.name,'session-desk');
  assert.equal((await rpc('tools/list',{})).result.tools.length,6);
  const call=(name,args)=>rpc('tools/call',{name,arguments:args});
  const created=JSON.parse((await call('work_create',{title:'MCP 실제 왕복',files:['src/mcp'],project:'MCP 검사',priority:'high',checklist:[{id:'one',text:'도구 기록 확인',done:false}]})).result.content[0].text);
  await call('work_dispatch',{});
  assert.equal((await call('work_update',{id:created.id,expectedRevision:0,status:'done'})).result.isError,true);
  const update=await call('work_update',{id:created.id,expectedRevision:1,checkpoint:'MCP 저장',status:'review'});assert.ok(!update.result.isError);
  assert.match((await call('work_resume',{id:created.id})).result.content[0].text,/MCP 저장/);
  const detail=JSON.parse((await call('work_get',{id:created.id})).result.content[0].text);
  assert.equal(detail.work.project,'MCP 검사');assert.equal(detail.work.priority,'high');assert.equal(detail.work.checklist[0].text,'도구 기록 확인');assert.ok(detail.events.length>=3);
  assert.equal((await rpc('unknown',{})).error.code,-32601);
 }finally{p.stdin.end();await new Promise(r=>p.once('exit',r));rmSync(dir,{recursive:true,force:true});}
});
