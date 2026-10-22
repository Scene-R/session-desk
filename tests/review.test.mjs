import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DeskStore} from '../store.mjs';

test('malformed JSON-RPC values return errors and do not crash MCP',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'desk-review-'));
 const child=spawn(process.execPath,[fileURLToPath(new URL('../mcp.mjs',import.meta.url))],{windowsHide:true,env:{...process.env,SESSION_DESK_DB:join(dir,'desk.sqlite'),SESSION_DESK_WORKSPACE:dir}});
 let output='',error='';
 child.stdout.on('data',chunk=>output+=chunk);
 child.stderr.on('data',chunk=>error+=chunk);
 const exited=new Promise(resolve=>child.on('exit',resolve));
 const timer=setTimeout(()=>child.kill(),4000);
 try {
  child.stdin.end('null\n[]\n42\n{"jsonrpc":"2.0","id":90,"method":"ping"}\n');
  const code=await exited;
  assert.equal(code,0,error);
  const messages=output.trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(messages.filter(m=>m.error?.code===-32600).length,3);
  assert.deepEqual(messages.find(m=>m.id===90)?.result,{});
 } finally { clearTimeout(timer);child.kill();rmSync(dir,{recursive:true,force:true}); }
});

test('independent CLI processes serialize competing queue assignments durably',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'desk-concurrency-'));
 const db=join(dir,'desk.sqlite');
 const initial=new DeskStore(db,dir);
 for(let i=0;i<12;i++)initial.createWork({title:`Concurrent ${i}`,files:[`src/${i%8}.mjs`]});
 initial.close();
 try {
  const results=await Promise.all(Array.from({length:6},()=>new Promise(resolve=>{
   const p=spawn(process.execPath,[fileURLToPath(new URL('../cli.mjs',import.meta.url)),'dispatch'],{windowsHide:true,env:{...process.env,SESSION_DESK_DB:db,SESSION_DESK_WORKSPACE:dir}});
   let error='';p.stderr.on('data',chunk=>error+=chunk);p.stdout.resume();p.on('exit',code=>resolve({code,error}));
  })));
  for(const result of results)assert.equal(result.code,0,result.error);
  const reopened=new DeskStore(db,dir);
  try {
   const state=reopened.snapshot(),running=state.works.filter(w=>w.status==='running');
   assert.equal(running.length,6);
   assert.equal(new Set(running.map(w=>w.lane)).size,6);
   assert.equal(new Set(running.flatMap(w=>w.files)).size,6);
   assert.equal(state.events.filter(e=>e.type==='assigned').length,6);
  } finally {reopened.close();}
 } finally {rmSync(dir,{recursive:true,force:true});}
});
