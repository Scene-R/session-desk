import {createInterface} from 'node:readline';

const mode = process.argv[2] || 'normal';
const send = value => process.stdout.write(JSON.stringify(value)+'\n');
const fail = id => send({id,error:{code:-32601,message:'SECRET_SERVER_OUTPUT must never be exposed'}});
let initialized = false, rejectedServerRequest = false;
const active = new Map(), visited = new Set();
const user = {id:'request-new',type:'userMessage',content:[{type:'text',text:'현재 요청 <script>alert(1)</script>'},{type:'image',imageUrl:'SECRET_IMAGE'}]};
const final = {id:'final-old',type:'agentMessage',text:'이전 최종 답변',phase:'final_answer',reasoning:'SECRET_REASONING'};
const summary = threadId => {
  const state = ['completed','failed','interrupted'].includes(mode) ? mode : 'interrupted';
  return [{id:'turn-new',status:state,startedAt:100,completedAt:['completed','failed','interrupted'].includes(mode)?200:mode==='invalid-time'?50:null,
    items:[user],itemsView:'summary'},
    {id:'turn-old',status:'completed',startedAt:1,completedAt:50,items:[{id:'request-old',type:'userMessage',content:[{type:'text',text:'이전 요청'}]},final],itemsView:'summary'}];
};
const items = () => [
  {turnId:'turn-new',item:{id:'reasoning',type:'reasoning',summary:['SECRET_REASONING'],content:['SECRET_REASONING']}},
  {turnId:'turn-new',item:{id:'file',type:'fileChange',status:'completed',changes:[{path:'src/app.mjs',diff:'SECRET_DIFF'}]}},
  {turnId:'turn-new',item:{id:'command',type:'commandExecution',status:'completed',command:'SECRET_COMMAND',aggregatedOutput:'SECRET_OUTPUT',exitCode:7}},
  {turnId:'turn-new',item:{id:'child',type:'subAgentActivity',agentThreadId:'agent-1',kind:'started',agentPath:'SECRET_AGENT_PATH'}},
  {turnId:'turn-new',item:{id:'comment',type:'agentMessage',text:'지금 작업 중',phase:'commentary'}},
  {turnId:'turn-new',item:user},
  {turnId:'turn-old',item:final}
];
createInterface({input:process.stdin}).on('line', line => {
  const request = JSON.parse(line);
  const {id,method,params} = request;
  if (id === 'server-request') {
    if (request.error?.code !== -32601 || request.result) return process.exit(3);
    rejectedServerRequest = true;
    return;
  }
  if (method === 'initialize') {
    if (!params.capabilities.experimentalApi) return fail(id);
    initialized = true;
    send({id,result:{userAgent:'monitor-test'}});
    if (mode === 'server-request') send({id:'server-request',method:'item/commandExecution/requestApproval',params:{command:'SECRET_APPROVAL'}});
    return;
  }
  if (method === 'initialized') return;
  if (!initialized || !['thread/turns/list','thread/items/list'].includes(method)) return fail(id);
  if (params.sortDirection !== 'desc' || ('turnId' in params) || (method === 'thread/turns/list' ? params.limit !== 3 || params.itemsView !== 'summary' : params.limit !== 60)) return fail(id);
  const threadId = params.threadId;
  if (mode === 'timeout' || mode === 'partial-timeout' && threadId === 'blocked') return;
  if (mode === 'exit') return process.exit(1);
  if (mode === 'failure' || mode === 'partial' && threadId === 'bad' || mode === 'items-fail' && method === 'thread/items/list') return fail(id);
  if (mode === 'malformed') return send({id,result:{data:[null]}});
  if (mode === 'empty') return send({id,result:{data:[]}});
  if (mode === 'concurrency') {
    if (!active.has(threadId)) {
      if (visited.has(threadId) || active.size >= 3) return process.exit(2);
      active.set(threadId,0); visited.add(threadId);
    }
    active.set(threadId,active.get(threadId)+1);
  }
  setTimeout(() => {
    if (mode === 'server-request' && !rejectedServerRequest) return process.exit(4);
    let data = method === 'thread/turns/list' ? summary(threadId) : items();
    if (mode === 'snapshot-race') {
      if (method === 'thread/turns/list') data = summary(threadId).slice(1);
      else data = [
        {turnId:'turn-new',item:{id:'new-progress',type:'agentMessage',text:'새 요청 처리 중',phase:'commentary'}},
        {turnId:'turn-new',item:user},
        {turnId:'turn-old',item:final},
        {turnId:'turn-ancient',item:{id:'ancient-final',type:'agentMessage',text:'오래된 응답',phase:'final_answer'}}
      ];
    }
    if (mode === 'summary-gap') {
      if (method === 'thread/turns/list') data = [summary(threadId)[0],
        {id:'turn-gap',status:'completed',startedAt:55,completedAt:70,items:[{id:'gap-final',type:'agentMessage',text:'중간 응답',phase:'final_answer'}]},summary(threadId)[1]];
      else data = [...items(),{turnId:'turn-ancient',item:{id:'ancient-final',type:'agentMessage',text:'오래된 응답',phase:'final_answer'}}];
    }
    if (mode === 'disjoint-newer') {
      if (method === 'thread/turns/list') data = summary(threadId).slice(1);
      else data = [
        {turnId:'turn-new',item:{id:'new-progress',type:'agentMessage',text:'새 요청 처리 중',phase:'commentary'}},
        {turnId:'turn-new',item:user}
      ];
    }
    if (mode === 'disjoint-older') {
      if (method === 'thread/turns/list') data = [{...summary(threadId)[0],status:'completed',completedAt:200}];
      else data = [{turnId:'turn-old',item:final}];
    }
    if (mode === 'duplicate' && method === 'thread/items/list') data.push({turnId:'turn-new',item:{...user,content:[{type:'text',text:'outdated duplicate'}]}});
    if (mode === 'bounds' && method === 'thread/items/list') data = Array.from({length:60},(_,i) => ({turnId:'turn-new',item:i%2?{id:'message-'+i,type:'agentMessage',phase:'commentary',text:'a'.repeat(9000)}:{id:'action-'+i,type:'commandExecution',status:'completed'}}));
    send({id,result:{data,nextCursor:'older-history-omitted'}});
    if (mode === 'concurrency') {
      active.set(threadId,active.get(threadId)-1);
      if (!active.get(threadId)) active.delete(threadId);
    }
  },mode === 'concurrency'?30:0);
});
