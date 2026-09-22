import http from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { DeskStore } from './store.mjs';
import { listCodexThreads } from './codex.mjs';
import { readCodexActivity } from './monitor.mjs';

const root = dirname(fileURLToPath(import.meta.url));
export function createDeskServer({dbPath=resolve(root,'data/desk.sqlite'), workspace=resolve(root,'..'), codex=listCodexThreads, monitor=readCodexActivity}={}) {
  mkdirSync(dirname(dbPath),{recursive:true});
  const store = new DeskStore(dbPath,workspace);
  const runtime = {app:'session-desk', version:'0.3.0-prototype.1', instanceId:randomUUID(), pid:process.pid, startedAt:new Date().toISOString(), appRoot:root, dbPath:store.dbPath, workspace:store.workspace, shutdownToken:randomUUID()};
  let closing=false;
  let integration = {mode:'manual',available:null,description:'슬롯 배정은 작업 관리입니다. AI 자동 실행은 하지 않습니다.'};
  let discovery;
  let discovered;
  let discoveredAt=0;
  const observations=new Map(), observing=new Map();
  async function discover(force=false) {
    if(!force && discovered && Date.now()-discoveredAt<30000)return discovered;
    discovery ||= Promise.resolve().then(()=>codex(workspace)).then(result=>{
      discovered=result; discoveredAt=Date.now();
      integration={...integration,available:result.available,error:result.error,checkedAt:result.checkedAt || new Date().toISOString()};
      if(result.available) {
        const ids=new Set(result.threads.map(t=>t.id));
        for(const id of observations.keys())if(!ids.has(id))observations.delete(id);
      }
      return result;
    }).finally(()=>{discovery=null;});
    return discovery;
  }
  const failedObservation=(threadId,error)=>({threadId,available:false,checkedAt:new Date().toISOString(),source:'stored-history',liveState:'unknown',latestTurn:null,outcome:'unknown',latestRequest:null,latestResponse:null,latestFinal:null,messages:[],activity:[],notification:null,error});
  async function observe(threads,force=false) {
    const fresh=threads.filter(t=>!observing.has(t.id) && (force || !observations.has(t.id) || Date.now()-observations.get(t.id).at >= (observations.get(t.id).value.available?20000:5000)));
    if(fresh.length) {
      const batch=Promise.resolve().then(()=>monitor(workspace,fresh)).then(result=>{
        const byId=new Map((result?.observations || []).map(o=>[o.threadId,o]));
        for(const t of fresh)observations.set(t.id,{at:Date.now(),value:byId.get(t.id) || failedObservation(t.id,'작업 이력을 확인하지 못했습니다. 다시 조회해 주세요.')});
      }).catch(()=>{
        for(const t of fresh)observations.set(t.id,{at:Date.now(),value:failedObservation(t.id,'Codex 이력 연결을 확인하지 못했습니다. 다시 조회해 주세요.')});
      }).finally(()=>{for(const t of fresh)observing.delete(t.id);});
      for(const t of fresh)observing.set(t.id,batch);
    }
    await Promise.all([...new Set(threads.map(t=>observing.get(t.id)).filter(Boolean))]);
    return new Map(threads.map(t=>[t.id,observations.get(t.id)?.value || failedObservation(t.id,'이력을 확인하지 못했습니다.')]));
  }
  const server = http.createServer(async (req,res) => {
    const send = (status,data,type='application/json; charset=utf-8') => {
      res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",'Referrer-Policy':'no-referrer'});
      res.end(type.startsWith('application/json') ? JSON.stringify(data) : data);
    };
    try {
      const allowedHosts = new Set([`127.0.0.1:${server.address().port}`,`localhost:${server.address().port}`]);
      if (!allowedHosts.has(req.headers.host)) return send(403,{error:'허용되지 않은 호스트입니다.'});
      const origin = `http://${req.headers.host}`;
      if (req.headers.origin && req.headers.origin !== origin) return send(403,{error:'다른 사이트의 요청은 허용하지 않습니다.'});
      const url = new URL(req.url,origin);
      let body;
      if (['POST','PATCH'].includes(req.method)) {
        if (!req.headers['content-type']?.startsWith('application/json')) return send(415,{error:'application/json이 필요합니다.'});
        let text='';
        for await (const chunk of req) { text+=chunk; if (Buffer.byteLength(text)>65536) { const e=new Error('요청이 너무 큽니다.');e.status=413;throw e; } }
        try { body=JSON.parse(text); } catch { return send(400,{error:'올바른 JSON이 필요합니다.'}); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return send(400,{error:'객체가 필요합니다.'});
      }
      if (closing) return send(503,{error:'관제실이 종료 중입니다.'});
      if (req.method==='GET' && url.pathname==='/api/runtime') return send(200,runtime);
      if (req.method==='POST' && url.pathname==='/api/shutdown') {
        if(body.token!==runtime.shutdownToken) return send(403,{error:'현재 관제실의 종료 확인 정보가 필요합니다.'});
        closing=true;
        res.once('finish',()=>{server.close();server.closeIdleConnections();});
        return send(200,{ok:true});
      }
      if (req.method==='GET' && url.pathname==='/api/state') return send(200,{...store.snapshot(),integration,runtime});
      if (req.method==='GET' && url.pathname==='/api/export') { res.setHeader('Content-Disposition','attachment; filename="session-desk-export.json"');return send(200,store.snapshot()); }
      if (req.method==='GET' && url.pathname==='/api/codex/threads') {
        return send(200,await discover(url.searchParams.get('refresh')==='1'));
      }
      if (req.method==='GET' && url.pathname==='/api/monitor') {
        const force=url.searchParams.get('refresh')==='1';
        const result=await discover(force);
        if(!result.available)return send(200,{...result,monitoredCount:0,scope:'local-codex'});
        const projectId=url.searchParams.get('projectId');
        if(projectId && !result.projects.some(p=>p.id===projectId))return send(404,{error:'선택한 프로젝트를 찾을 수 없습니다. 전체 프로젝트로 다시 조회하세요.'});
        const threads=result.threads.filter(t=>!projectId || t.projectId===projectId).sort((a,b)=>(b.updatedAt || 0)-(a.updatedAt || 0));
        const watched=threads.slice(0,24);
        const current=await observe(watched,force);
        const values=[...current.values()];
        const errors=values.filter(o=>!o.available).length;
        const available=errors===0 || errors<values.length;
        const warning=[result.warning,threads.length>24?'최근 24개 작업을 자동 관찰합니다. 나머지는 작업 상세에서 조회하거나 프로젝트를 선택하세요.':'',errors?`${errors}개 작업의 이력 조회에 실패했습니다. 작업 상세에서 다시 조회할 수 있습니다.`:''].filter(Boolean).join(' ');
        return send(200,{...result,available,checkedAt:new Date().toISOString(),threads:threads.map(t=>({...t,observation:current.get(t.id) || null})),monitoredCount:values.filter(o=>o.available).length,warning,...(!available?{error:'Codex 작업 이력을 확인하지 못했습니다. 이전 내용을 최신 상태로 사용하지 마세요.'}:{})});
      }
      const monitorMatch=url.pathname.match(/^\/api\/monitor\/threads\/([^/]+)$/);
      if (req.method==='GET' && monitorMatch) {
        const result=await discover();
        if(!result.available)return send(503,{error:'작업 목록 연결을 확인하지 못했습니다. 다시 조회해 주세요.'});
        const id=decodeURIComponent(monitorMatch[1]);
        const thread=result.threads.find(t=>t.id===id);
        if(!thread)return send(404,{error:'조회 가능한 Codex 작업이 아닙니다.'});
        const current=await observe([thread],url.searchParams.get('refresh')==='1');
        return send(200,{thread,observation:current.get(id)});
      }
      if (req.method==='POST' && url.pathname==='/api/works') return send(201,store.createWork(body));
      if (req.method==='POST' && url.pathname==='/api/dispatch') return send(200,store.dispatch());
      const match=url.pathname.match(/^\/api\/works\/([^/]+)(\/resume)?$/);
      if (match && req.method==='GET' && !match[2]) return send(200,store.getWork(decodeURIComponent(match[1])));
      if (match && req.method==='PATCH' && !match[2]) return send(200,store.updateWork(decodeURIComponent(match[1]),body));
      if (match && req.method==='GET' && match[2]) return send(200,store.resume(decodeURIComponent(match[1])));
      const files={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8']};
      if (req.method==='GET' && files[url.pathname]) { const [name,type]=files[url.pathname];return send(200,readFileSync(resolve(root,'public',name)),type); }
      return send(404,{error:'찾을 수 없습니다.'});
    } catch (e) { send(e.status || 500,{error:e.status ? e.message : '서버 오류입니다. 저장 상태를 확인하세요.'}); }
  });
  server.on('close',()=>store.close());
  return {server,store};
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const port=Number(process.env.SESSION_DESK_PORT || 4318);
  const {server}=createDeskServer({dbPath:process.env.SESSION_DESK_DB,workspace:process.env.SESSION_DESK_WORKSPACE});
  server.listen(port,'127.0.0.1',()=>console.log(`Session Desk prototype: http://127.0.0.1:${port}`));
  for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>server.close());
}
