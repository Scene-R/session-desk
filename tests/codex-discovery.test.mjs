import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {listCodexThreads} from '../codex.mjs';
import {createDeskServer} from '../server.mjs';

const fixture = fileURLToPath(new URL('./fixtures/discovery-fake.mjs',import.meta.url));
const discover = (mode='normal',timeoutMs=3000) => listCodexThreads(process.cwd(),process.execPath,{args:[fixture,mode],timeoutMs});

test('discovery pages all projects and tasks without cwd restriction using only read-only RPCs',async()=>{
  const result=await discover();
  assert.equal(result.available,true,result.error);
  assert.equal(result.threads.length,3);
  assert.equal(result.projects.length,4);
  const outside=result.threads.find(t=>t.id==='task-outside');
  assert.equal(outside.title,'원래 작업 제목');
  assert.equal(outside.status,'active');
  assert.equal(outside.updatedAt,123);
  assert.equal(outside.projectId,'outside');
  assert.equal(outside.projectName,'외부 프로젝트 원래 이름');
  assert.equal(outside.sessionUrl,'codex://threads/task-outside');
  assert.equal(result.threads.find(t=>t.id==='task-root').projectId,'root');
  assert.equal(result.projects.find(p=>p.id==='empty').threadCount,0);
  assert.equal(result.projects.find(p=>p.id==='outside').threadCount,1);
  assert.equal(result.threads.find(t=>t.id==='task-unregistered').projectName,'unregistered');
  assert.equal(result.truncated,false);
});

test('unsupported project/list keeps discovered tasks and explicitly warns about inferred projects',async()=>{
  const result=await discover('unsupported');
  assert.equal(result.available,true,result.error);
  assert.equal(result.threads.length,3);
  assert.match(result.warning,/프로젝트.*추정/);
  assert.equal(result.threads.find(t=>t.id==='task-outside').projectName,'outside');
});

test('repeating cursor terminates and warns rather than looping or duplicating tasks',async()=>{
  const result=await discover('loop');
  assert.equal(result.available,true,result.error);
  assert.equal(result.truncated,true);
  assert.equal(result.threads.length,3);
  assert.match(result.warning,/일부 결과/);
});

for(const mode of ['malformed','null-entry','timeout']) {
  test(`discovery ${mode} fails safely with an actionable error and no invented tasks`,async()=>{
    const result=await discover(mode,mode==='timeout'?200:3000);
    assert.equal(result.available,false);
    assert.deepEqual(result.threads,[]);
    assert.deepEqual(result.projects,[]);
    assert.equal(typeof result.checkedAt,'string');
    assert.ok(result.error.length>0);
    if(mode==='timeout')assert.match(result.error,/시간.*초과/);
  });
}

test('HTTP discovery coalesces concurrent requests, caches results and explicitly refreshes',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'desk-discovery-'));
  let calls=0,release;
  const {server}=createDeskServer({dbPath:join(dir,'desk.sqlite'),workspace:dir,codex:async()=>{
    calls++;
    if(calls===1)await new Promise(resolve=>{release=resolve;});
    return {available:true,threads:[{id:'call-'+calls}],projects:[],checkedAt:new Date().toISOString()};
  }});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  try {
    const requests=Array.from({length:3},()=>fetch(base+'/api/codex/threads').then(r=>r.json()));
    while(!release)await new Promise(resolve=>setTimeout(resolve,5));
    await new Promise(resolve=>setTimeout(resolve,50));
    assert.equal(calls,1);
    release();
    const results=await Promise.all(requests);
    assert.ok(results.every(r=>r.threads[0].id==='call-1'));
    assert.equal((await(await fetch(base+'/api/codex/threads')).json()).threads[0].id,'call-1');
    assert.equal(calls,1);
    assert.equal((await(await fetch(base+'/api/codex/threads?refresh=1')).json()).threads[0].id,'call-2');
    assert.equal(calls,2);
    assert.equal((await(await fetch(base+'/api/state')).json()).integration.available,true);
  } finally {
    release?.();
    await new Promise(resolve=>server.close(resolve));
    rmSync(dir,{recursive:true,force:true});
  }
});
