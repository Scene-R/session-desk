import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDeskServer} from '../server.mjs';
import http from 'node:http';

test('HTTP workflow persists checkpoints, rejects stale writes and unsafe origins',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'desk-http-'));
 const {server}=createDeskServer({dbPath:join(dir,'desk.sqlite'),workspace:dir,codex:async()=>({available:false,threads:[],error:'test unavailable'})});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base=`http://127.0.0.1:${server.address().port}`;
 const call=(path,method='GET',body,headers={})=>fetch(base+path,{method,headers:{'Content-Type':'application/json',...headers},body:body===undefined?undefined:JSON.stringify(body)});
 try{
  let r=await call('/api/works','POST',{title:'검증',files:['src/a']});assert.equal(r.status,201);const work=await r.json();
  r=await call('/api/dispatch','POST',{});const state=await r.json();assert.equal(state.works[0].status,'running');
  r=await call(`/api/works/${work.id}`,'PATCH',{expectedRevision:1,checkpoint:'검사 통과',nextAction:'재개 검증'});assert.equal(r.status,200);
  r=await call(`/api/works/${work.id}`,'PATCH',{expectedRevision:1,status:'done'});assert.equal(r.status,409);
  assert.match((await(await call(`/api/works/${work.id}/resume`)).json()).text,/검사 통과/);
  assert.equal((await call('/api/dispatch','POST',{}, {Origin:'https://example.com'})).status,403);
  const badHost=await new Promise((resolve,reject)=>{http.get(base+'/api/state',{headers:{Host:'evil.example'}},r=>{r.resume();resolve(r.statusCode);}).on('error',reject);});
  assert.equal(badHost,403);
  assert.equal((await call('/data/desk.sqlite')).status,404);
  assert.equal((await call('/api/codex/threads')).status,200);
  assert.equal((await(await call('/api/state')).json()).integration.available,false);
  assert.equal((await call('/api/works','POST',null)).status,400);
 }finally{await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true});}
});
