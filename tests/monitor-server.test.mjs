import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDeskServer} from '../server.mjs';

const threads=Array.from({length:26},(_,i)=>({id:`thread-${i}`,title:`작업 ${i}`,projectId:i===25?'outside':'main',updatedAt:100-i}));
const discovered=()=>({available:true,threads,projects:[{id:'main',name:'현재 프로젝트'},{id:'outside',name:'다른 프로젝트'},{id:'empty',name:'빈 프로젝트'}],checkedAt:new Date().toISOString(),scope:'local-codex'});
const observation=id=>({threadId:id,available:true,checkedAt:new Date().toISOString(),source:'stored-history',liveState:'unknown',outcome:'unknown',messages:[],activity:[],notification:null});
const collect=async(_workspace,selected)=>({available:true,observations:selected.map(t=>observation(t.id))});
async function withServer(options,run) {
  const dir=mkdtempSync(join(tmpdir(),'desk-monitor-'));
  const {server,store}=createDeskServer({dbPath:join(dir,'desk.sqlite'),workspace:dir,codex:async()=>discovered(),monitor:collect,...options});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  const get=async(path,options)=>{const res=await fetch(base+path,options);return {status:res.status,body:await res.json()};};
  try {await run(get,store);} finally {await new Promise(resolve=>server.close(resolve));rmSync(dir,{recursive:true,force:true});}
}

test('automatic monitor bounds history reads, includes all discovered tasks and never creates management records',async()=>{
  const batches=[];
  await withServer({monitor:async(w,t)=>{batches.push(t.map(t=>t.id));return collect(w,t);}},async(get,store)=>{
    const result=await get('/api/monitor');
    assert.equal(result.status,200);assert.equal(result.body.available,true);
    assert.equal(result.body.threads.length,26);assert.equal(result.body.monitoredCount,24);
    assert.equal(batches[0].length,24);assert.equal(result.body.threads[25].observation,null);
    assert.match(result.body.warning,/24/);
    const detail=await get('/api/monitor/threads/thread-25');
    assert.equal(detail.body.observation.threadId,'thread-25');
    assert.equal(batches[1].length,1);
    assert.equal(store.snapshot().works.length,0);
  });
});

test('selected project limits collected histories and empty projects remain usable',async()=>{
  const batches=[];
  await withServer({monitor:async(w,t)=>{batches.push(t.map(t=>t.id));return collect(w,t);}},async get=>{
    const outside=(await get('/api/monitor?projectId=outside')).body;
    assert.deepEqual(batches,[['thread-25']]);assert.equal(outside.projects.length,3);assert.equal(outside.threads.length,1);
    const empty=(await get('/api/monitor?projectId=empty')).body;
    assert.equal(empty.available,true);assert.equal(empty.monitoredCount,0);assert.deepEqual(empty.threads,[]);
    assert.equal(batches.length,1);
    assert.equal((await get('/api/monitor?projectId=not-registered')).status,404);
    assert.equal((await get('/api/monitor/threads/not-registered')).status,404);
    assert.equal(batches.length,1);
  });
});

test('concurrent list and detail history reads coalesce; cache and force refresh work',async()=>{
  let calls=0,release;
  await withServer({monitor:async(w,t)=>{calls++;if(calls===1)await new Promise(r=>{release=r;});return collect(w,t);}},async get=>{
    const listing=get('/api/monitor?projectId=outside');
    while(!release)await new Promise(r=>setTimeout(r,5));
    const detail=get('/api/monitor/threads/thread-25');
    await new Promise(r=>setTimeout(r,40));assert.equal(calls,1);
    release();await Promise.all([listing,detail]);
    await get('/api/monitor?projectId=outside');await get('/api/monitor/threads/thread-25');assert.equal(calls,1);
    await get('/api/monitor/threads/thread-25?refresh=1');assert.equal(calls,2);
    await get('/api/monitor?projectId=outside&refresh=1');assert.equal(calls,3);
  });
});

test('history failures replace freshness with explicit unknown and recover without writes',async()=>{
  let fails=false;
  await withServer({monitor:async(w,t)=>{if(fails)throw new Error('private raw error MUST NOT LEAK');return collect(w,t);}},async get=>{
    assert.equal((await get('/api/monitor?projectId=outside')).body.available,true);
    fails=true;
    const failed=(await get('/api/monitor?projectId=outside&refresh=1')).body;
    assert.equal(failed.available,false);assert.equal(failed.monitoredCount,0);
    assert.equal(failed.threads[0].observation.available,false);
    assert.equal(failed.threads[0].observation.liveState,'unknown');
    assert.equal(failed.threads[0].observation.notification,null);
    assert.doesNotMatch(JSON.stringify(failed),/MUST NOT LEAK/);
    fails=false;
    assert.equal((await get('/api/monitor?projectId=outside&refresh=1')).body.available,true);
  });
});

test('partial history failures preserve successful observations and explicit per-task errors',async()=>{
  await withServer({monitor:async(w,t)=>({available:true,observations:t.slice(1).map(t=>observation(t.id))})},async get=>{
    const result=(await get('/api/monitor')).body;
    assert.equal(result.available,true);assert.equal(result.monitoredCount,23);
    assert.equal(result.threads[0].observation.available,false);
    assert.equal(result.threads[1].observation.available,true);
    assert.match(result.warning,/1개 작업/);
  });
});

test('discovery disconnection blocks unverified history reads and HTTP origin restrictions remain',async()=>{
  let calls=0;
  await withServer({codex:async()=>({available:false,projects:[],threads:[],error:'연결 불가'}),monitor:async()=>{calls++;}},async get=>{
    assert.equal((await get('/api/monitor')).body.available,false);
    assert.equal((await get('/api/monitor/threads/thread-25')).status,503);
    assert.equal((await get('/api/monitor',{headers:{Origin:'https://untrusted.example'}})).status,403);
    assert.equal(calls,0);
  });
});
