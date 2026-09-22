import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import net from 'node:net';
import http from 'node:http';
const exec=promisify(execFile);
const manager=fileURLToPath(new URL('../manager.mjs',import.meta.url));
async function freePort(){const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const port=s.address().port;await new Promise(r=>s.close(r));return port;}
test('launcher repeated start reuses process; stop and restart preserve work',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'desk-manager-'));const port=await freePort();
 const env={...process.env,SESSION_DESK_PORT:String(port),SESSION_DESK_DB:join(dir,'desk.sqlite'),SESSION_DESK_WORKSPACE:dir};
 const run=cmd=>exec(process.execPath,[manager,cmd],{env,windowsHide:true,timeout:15000});
 const base=`http://127.0.0.1:${port}`;
 try{
  await run('start');const first=await(await fetch(base+'/api/runtime')).json();
  await run('start');const second=await(await fetch(base+'/api/runtime')).json();assert.equal(second.instanceId,first.instanceId);
  const create=await fetch(base+'/api/works',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:'restart proof'})});assert.equal(create.status,201);
  await run('stop');await run('stop');await run('start');
  const state=await(await fetch(base+'/api/state')).json();assert.equal(state.works[0].title,'restart proof');assert.notEqual(state.runtime.instanceId,first.instanceId);
 }finally{await run('stop');rmSync(dir,{recursive:true,force:true});}
});
test('launcher refuses to shut down another installation',async()=>{
 let shutdownCalled=false;
 const server=http.createServer((req,res)=>{if(req.url==='/api/shutdown')shutdownCalled=true;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({app:'session-desk',appRoot:'C:/other-install',shutdownToken:'other'}));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  await assert.rejects(exec(process.execPath,[manager,'stop'],{env:{...process.env,SESSION_DESK_PORT:String(server.address().port)},windowsHide:true,timeout:5000}),/다른 설치/);
  assert.equal(shutdownCalled,false);
 }finally{await new Promise(r=>server.close(r));}
});
