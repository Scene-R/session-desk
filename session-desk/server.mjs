import http from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { DeskStore } from './store.mjs';
import { listCodexThreads } from './codex.mjs';

const root = dirname(fileURLToPath(import.meta.url));
export function createDeskServer({dbPath=resolve(root,'data/desk.sqlite'), workspace=resolve(root,'..'), codex=listCodexThreads}={}) {
  mkdirSync(dirname(dbPath),{recursive:true});
  const store = new DeskStore(dbPath,workspace);
  const runtime = {app:'session-desk', version:'0.2.1-prototype.1', instanceId:randomUUID(), pid:process.pid, startedAt:new Date().toISOString(), appRoot:root, dbPath:store.dbPath, workspace:store.workspace, shutdownToken:randomUUID()};
  let closing=false;
  let integration = {mode:'manual',available:null,description:'슬롯 배정은 작업 관리입니다. AI 자동 실행은 하지 않습니다.'};
  let discovery;
  let discovered;
  let discoveredAt=0;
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
        if(url.searchParams.get('refresh')!=='1' && discovered && Date.now()-discoveredAt<30000) return send(200,discovered);
        discovery ||= Promise.resolve().then(()=>codex(workspace)).then(result=>{
          discovered=result;discoveredAt=Date.now();return result;
        }).finally(()=>{discovery=null;});
        const result=await discovery;integration={...integration,available:result.available,error:result.error,checkedAt:result.checkedAt || new Date().toISOString()}; return send(200,result);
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
