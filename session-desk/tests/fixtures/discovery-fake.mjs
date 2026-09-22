import { createInterface } from 'node:readline';

const mode = process.argv[2] || 'normal';
const send = value => process.stdout.write(JSON.stringify(value) + '\n');
const fail = (id, message) => send({id,error:{code:-32602,message}});
let initialized = false;
createInterface({input:process.stdin}).on('line', line => {
  const request = JSON.parse(line);
  if (request.method === 'initialize') {
    initialized = true;
    send({id:request.id,result:{userAgent:'discovery-test'}});
    return;
  }
  if (request.method === 'initialized') return;
  if (!initialized || !['thread/list','project/list'].includes(request.method)) {
    fail(request.id,'Mutating or unexpected RPC method: ' + request.method);
    return;
  }
  const {id,method,params} = request;
  if (mode === 'timeout') return;
  if (method === 'project/list') {
    if (mode === 'unsupported') return send({id,error:{code:-32601,message:'Method not found'}});
    if (params.cursor && params.cursor !== 'project-page-2') return fail(id,'Bad project cursor');
    return send({id,result:params.cursor ? {
      data:[{id:'empty',name:'작업 없는 프로젝트',roots:[{path:'C:\\projects\\empty'}]}],nextCursor:null
    } : {
      data:[{id:'outside',name:'외부 프로젝트 원래 이름',roots:[{path:'C:\\projects\\outside'}]},
        {id:'root',name:'메인 프로젝트',roots:[{path:process.cwd()}]}],nextCursor:'project-page-2'
    }});
  }
  if ('cwd' in params) return fail(id,'Workspace filter would hide other projects');
  if (JSON.stringify([...params.sourceKinds].sort()) !== JSON.stringify(['appServer','cli','vscode'])) return fail(id,'Subagents must be excluded by sourceKinds');
  if (params.archived !== false) return fail(id,'Archived tasks must be excluded');
  if (mode === 'malformed') return send({id,result:{data:null}});
  if (mode === 'null-entry') return send({id,result:{data:[null]}});
  if (params.cursor && params.cursor !== 'thread-page-2') return fail(id,'Bad thread cursor');
  const first = {id:'task-outside',name:'원래 작업 제목',preview:'대체 요약을 제목으로 쓰지 않음',cwd:'c:/PROJECTS/outside/',status:{type:'active'},updatedAt:123};
  const second = {id:'task-root',name:'루트 작업',projectId:'root',cwd:process.cwd(),status:{type:'idle'},updatedAt:124};
  const third = {id:'task-unregistered',preview:'경로 추정 작업',cwd:'C:\\other\\unregistered',status:{type:'notLoaded'},updatedAt:125};
  send({id,result:params.cursor ? {data:[second,third],nextCursor:mode === 'loop'?'thread-page-2':null} : {data:[first],nextCursor:'thread-page-2'}});
});
