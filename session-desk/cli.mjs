import { resolve,dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync,readFileSync } from 'node:fs';
import { DeskStore } from './store.mjs';
const root=dirname(fileURLToPath(import.meta.url));
const db=process.env.SESSION_DESK_DB || resolve(root,'data/desk.sqlite');
mkdirSync(dirname(db),{recursive:true});
const store=new DeskStore(db,process.env.SESSION_DESK_WORKSPACE || resolve(root,'..'));
const [command,id,payloadPath]=process.argv.slice(2);
try {
  let result;
  if(command==='list') result=store.snapshot();
  else if(command==='get') result=store.getWork(id);
  else if(command==='resume') result=store.resume(id);
  else if(command==='dispatch') result=store.dispatch();
  else if(command==='create') result=store.createWork(JSON.parse(readFileSync(id,'utf8').replace(/^\uFEFF/,'')));
  else if(command==='update') result=store.updateWork(id,JSON.parse(readFileSync(payloadPath,'utf8').replace(/^\uFEFF/,'')));
  else throw new Error('Usage: node cli.mjs list | get ID | resume ID | dispatch | create payload.json | update ID payload.json');
  console.log(JSON.stringify(result,null,2));
} catch(e) { console.error(e.message);process.exitCode=1; } finally {store.close();}
