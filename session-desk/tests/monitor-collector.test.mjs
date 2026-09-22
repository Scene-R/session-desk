import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {readCodexActivity} from '../monitor.mjs';

const fixture = fileURLToPath(new URL('./fixtures/monitor-fake.mjs',import.meta.url));
const read = (mode='normal',threads=[{id:'task'}],timeoutMs=3000) => readCodexActivity(process.cwd(),threads,process.execPath,{args:[fixture,mode],timeoutMs});

test('read-only RPC collects bounded persisted messages and activity without exposing raw tool or reasoning fields',async()=>{
  const result = await read();
  assert.equal(result.available,true,result.error);
  const o = result.observations[0];
  assert.equal(o.source,'stored-history');
  assert.equal(o.liveState,'unknown');
  assert.equal(o.outcome,'unknown');
  assert.equal(o.notification,null);
  assert.equal(o.latestTurn.status,'interrupted');
  assert.equal(o.latestTurn.completedAt,null);
  assert.match(o.latestRequest.text,/현재 요청/);
  assert.equal(o.latestResponse.text,'지금 작업 중');
  assert.equal(o.latestFinal.text,'이전 최종 답변');
  assert.deepEqual(o.messages.map(m=>m.id),['request-old','final-old','request-new','comment']);
  assert.deepEqual(o.activity.map(a=>a.id),['file','command','child']);
  assert.deepEqual(o.activity[0].paths,['src/app.mjs']);
  assert.equal(o.activity[1].exitCode,7);
  assert.equal(o.activity[2].agentThreadId,'agent-1');
  assert.doesNotMatch(JSON.stringify(result),/SECRET|aggregatedOutput|reasoning|diff|command":/);
});

for (const [mode,outcome,kind] of [['completed','response-complete','response'],['failed','failed','failed'],['interrupted','interrupted','interrupted']]) {
  test(`only timestamp-backed ${mode} generates a stable terminal notification`,async()=>{
    const a = (await read(mode)).observations[0], b = (await read(mode)).observations[0];
    assert.equal(a.outcome,outcome);
    assert.equal(a.notification.kind,kind);
    assert.equal(a.notification.id,b.notification.id);
    assert.equal(a.liveState,'unknown');
  });
}

test('completion before the request timestamp cannot be terminal evidence',async()=>{
  const o = (await read('invalid-time')).observations[0];
  assert.equal(o.outcome,'unknown'); assert.equal(o.notification,null);
});

test('items endpoint failure preserves turn summaries with explicit partial warning',async()=>{
  const result = await read('items-fail');
  const o = result.observations[0];
  assert.equal(result.available,true);
  assert.equal(o.available,true);
  assert.equal(o.latestFinal.text,'이전 최종 답변');
  assert.equal(o.activity.length,0);
  assert.match(o.warning,/요약/);
  assert.doesNotMatch(JSON.stringify(result),/SECRET/);
});

test('one task failure does not erase successful observations and server errors are sanitized',async()=>{
  const result = await read('partial',[{id:'good'},{id:'bad'}]);
  assert.equal(result.available,true);
  assert.equal(result.observations[0].available,true);
  assert.equal(result.observations[1].available,false);
  assert.match(result.warning,/일부/);
  assert.doesNotMatch(JSON.stringify(result),/SECRET/);
});

test('global timeout retains already completed task observations',async()=>{
  const result = await read('partial-timeout',[{id:'good'},{id:'blocked'}],600);
  assert.equal(result.available,true);
  assert.equal(result.observations[0].available,true);
  assert.equal(result.observations[1].available,false);
  assert.match(result.observations[1].error,/초과/);
});

for (const mode of ['failure','malformed','timeout','exit']) {
  test(`${mode} fails explicitly without invented history or notifications`,async()=>{
    const result = await read(mode,undefined,mode==='timeout'?300:3000);
    assert.equal(result.available,false);
    assert.ok(result.error);
    const o = result.observations[0];
    assert.equal(o.available,false);
    assert.deepEqual(o.messages,[]);
    assert.equal(o.notification,null);
    assert.doesNotMatch(JSON.stringify(result),/SECRET/);
  });
}

test('deduplicates task and item IDs while preserving newest item and chronological message order',async()=>{
  const result = await read('duplicate',[{id:'task'},{id:'task'}]);
  assert.equal(result.observations.length,1);
  const o = result.observations[0];
  assert.equal(o.messages.filter(m=>m.id==='request-new').length,1);
  assert.match(o.latestRequest.text,/현재 요청/);
});

test('history limits retain 16 messages with 6000 characters and at most 30 activity entries',async()=>{
  const o = (await read('bounds')).observations[0];
  assert.equal(o.messages.length,16);
  assert.equal(o.activity.length,30);
  assert.ok(o.messages.every(m=>m.text.length<=6000));
  assert.equal(o.messages.at(-1).id,'message-1');
});

test('scheduler limits simultaneous threads to three and queries each unique task once',async()=>{
  const result = await read('concurrency',Array.from({length:11},(_,i)=>({id:'task-'+i})));
  assert.equal(result.available,true,result.error);
  assert.equal(result.observations.filter(o=>o.available).length,11);
});

test('empty stored history is available but has no inferred state, and empty input needs no executable',async()=>{
  const o = (await read('empty')).observations[0];
  assert.equal(o.available,true);
  assert.equal(o.latestTurn,null);
  assert.equal(o.outcome,'unknown');
  const result = await readCodexActivity(process.cwd(),[], 'missing-codex-executable');
  assert.equal(result.available,true);
  assert.deepEqual(result.observations,[]);
});

test('missing executable returns a controlled failure',async()=>{
  const result = await readCodexActivity(process.cwd(),[{id:'task'}],'definitely-missing-codex-executable');
  assert.equal(result.available,false);
  assert.match(result.error,/실행/);
});

test('unexpected app-server approval requests are rejected rather than approved or surfaced',async()=>{
  const result = await read('server-request');
  assert.equal(result.available,true,result.error);
  assert.doesNotMatch(JSON.stringify(result),/SECRET_APPROVAL/);
});

test('a new item-only turn racing an older completed turn snapshot suppresses stale completion and stays chronological',async()=>{
  const o = (await read('snapshot-race')).observations[0];
  assert.deepEqual(o.latestTurn,{id:'turn-new',status:'unknown',startedAt:null,completedAt:null});
  assert.equal(o.outcome,'unknown');
  assert.equal(o.notification,null);
  assert.equal(o.latestRequest.id,'request-new');
  assert.equal(o.latestResponse.id,'new-progress');
  assert.equal(o.latestFinal.id,'final-old');
  assert.deepEqual(o.messages.map(m=>m.id),['ancient-final','request-old','final-old','request-new','new-progress']);
});

test('summary-only gaps remain ordered ahead of older item-only turns',async()=>{
  const o = (await read('summary-gap')).observations[0];
  assert.equal(o.latestTurn.id,'turn-new');
  assert.equal(o.latestFinal.id,'gap-final');
  assert.deepEqual(o.messages.map(m=>m.id),['ancient-final','request-old','final-old','gap-final','request-new','comment']);
});

test('disjoint newer items cannot inherit older completion or mix unorderable summary history',async()=>{
  const o = (await read('disjoint-newer')).observations[0];
  assert.deepEqual(o.latestTurn,{id:'turn-new',status:'unknown',startedAt:null,completedAt:null});
  assert.equal(o.outcome,'unknown');
  assert.equal(o.notification,null);
  assert.equal(o.latestRequest.id,'request-new');
  assert.equal(o.latestResponse.id,'new-progress');
  assert.equal(o.latestFinal,null);
  assert.deepEqual(o.messages.map(m=>m.id),['request-new','new-progress']);
  assert.match(o.warning,/최신 요청을 확정할 수 없/);
});

test('disjoint older items are also explicitly uncertain and never inherit newer summary completion',async()=>{
  const o = (await read('disjoint-older')).observations[0];
  assert.deepEqual(o.latestTurn,{id:'turn-old',status:'unknown',startedAt:null,completedAt:null});
  assert.equal(o.outcome,'unknown');
  assert.equal(o.notification,null);
  assert.equal(o.latestRequest,null);
  assert.deepEqual(o.messages.map(m=>m.id),['final-old']);
  assert.match(o.warning,/범위가 겹치지 않아/);
});
