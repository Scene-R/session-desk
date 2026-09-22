import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDeskServer} from '../server.mjs';
import {once} from 'node:events';

test('runtime shutdown requires this instance token and preserves database on reopen',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'desk-runtime-'));
 const options={dbPath:join(dir,'desk.sqlite'),workspace:dir};
 const {server,store}=createDeskServer(options);
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base=`http://127.0.0.1:${server.address().port}`;
 try{
  const work=store.createWork({title:'서버 종료 뒤 보존'});
  const runtime=await(await fetch(base+'/api/runtime')).json();
  assert.equal(runtime.app,'session-desk');
  assert.ok(runtime.instanceId && runtime.shutdownToken);
  const shutdown=(token,origin)=>fetch(base+'/api/shutdown',{method:'POST',headers:{'Content-Type':'application/json',...(origin?{Origin:origin}:{})},body:JSON.stringify({token})});
  assert.equal((await shutdown('wrong')).status,403);
  assert.equal((await shutdown(runtime.shutdownToken,'http://attacker.invalid')).status,403);
  assert.equal((await fetch(base+'/api/state')).status,200);
  const closed=once(server,'close');
  assert.equal((await shutdown(runtime.shutdownToken)).status,200);await closed;
  const reopened=createDeskServer(options);
  assert.equal(reopened.store.getWork(work.id).work.title,work.title);
  reopened.store.close();
 }finally{if(server.listening)await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true});}
});
