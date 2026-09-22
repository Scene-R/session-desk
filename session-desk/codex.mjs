import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const normalized = value => String(value || '').replace(/\\/g,'/').replace(/\/$/,'').toLowerCase();
const folderName = value => String(value || '').replace(/\\/g,'/').split('/').filter(Boolean).at(-1) || '프로젝트 미지정';

// Read-only app-server API; never load, resume, start, or change a user's thread.
export function listCodexThreads(workspace, executable = process.env.SESSION_DESK_CODEX || 'codex', options = {}) {
  return new Promise(resolve => {
    let finished = false, nextId = 1;
    const pending = new Map();
    const child = spawn(executable, options.args || ['app-server', '--stdio'], { cwd: workspace, windowsHide: true, stdio: ['pipe','pipe','pipe'] });
    const failed = error => ({ available:false, threads:[], projects:[], error, checkedAt:new Date().toISOString() });
    const finish = result => {
      if (finished) return;
      finished = true; clearTimeout(timer);
      for (const entry of pending.values()) entry.reject(new Error('Codex 연결 종료'));
      pending.clear(); child.kill(); resolve(result);
    };
    const timer = setTimeout(() => finish(failed('Codex 조회 시간이 초과되었습니다. 다시 조회해 주세요.')), options.timeoutMs || 20000);
    child.on('error', e => finish(failed('Codex 실행 불가: '+(e.code || 'unknown'))));
    child.on('exit', () => finish(failed('Codex App Server가 종료되었습니다. 일반 사용자 환경에서 관제실을 다시 켜세요.')));
    child.stderr.on('data', () => {});
    child.stdin.on('error', () => {});
    const send = data => { if (!finished) child.stdin.write(JSON.stringify(data)+'\n'); };
    const request = (method,params) => new Promise((resolve,reject) => {
      const id=nextId++; pending.set(id,{resolve,reject}); send({id,method,params});
    });
    createInterface({input:child.stdout}).on('line', line => {
      let m; try { m=JSON.parse(line); } catch { return; }
      if (!m || typeof m!=='object') return;
      if (m.method && m.id != null) { send({id:m.id,error:{code:-32601,message:'Read-only client'}}); return; }
      const entry=pending.get(m.id); if(!entry)return;
      pending.delete(m.id);
      if(m.error)entry.reject(new Error(String(m.error.message || 'Codex 요청 실패').slice(0,300)));
      else entry.resolve(m.result);
    });
    async function pages(method,params) {
      const data=[], seen=new Set(); let cursor;
      for(let page=0;page<100;page++) {
        const result=await request(method,{...params,...(cursor?{cursor}:{})});
        if(!Array.isArray(result?.data))throw new Error('Codex 목록 응답 형식을 확인할 수 없습니다.');
        data.push(...result.data);
        cursor=result.nextCursor;
        if(!cursor)return {data,truncated:false};
        if(seen.has(cursor))return {data,truncated:true};
        seen.add(cursor);
      }
      return {data,truncated:true};
    }
    (async()=>{
      await request('initialize',{clientInfo:{name:'session_desk',title:'Session Desk',version:'0.2.1'},capabilities:{experimentalApi:true}});
      send({method:'initialized',params:{}});
      // No cwd filter: include projects outside the control room's own folder.
      const [threadResult,projectResult] = await Promise.allSettled([
        pages('thread/list',{limit:100,sortKey:'updated_at',sourceKinds:['cli','vscode','appServer'],archived:false,useStateDbOnly:true}),
        pages('project/list',{limit:100})
      ]);
      if(threadResult.status!=='fulfilled')throw threadResult.reason;
      const warnings=[];
      if(projectResult.status!=='fulfilled')warnings.push('프로젝트 목록 조회 실패: '+projectResult.reason.message+' · 작업 경로에서 프로젝트를 추정했습니다.');
      const projects = (projectResult.status==='fulfilled'?projectResult.value.data:[]).filter(p=>typeof p.id==='string').map(p=>({id:p.id,name:p.name || p.id,paths:(p.roots || []).map(r=>r.path).filter(p=>typeof p==='string'),threadCount:0}));
      const projectMap = new Map(projects.map(p=>[p.id,p]));
      const unique = new Map(threadResult.value.data.filter(t=>typeof t.id==='string').map(t=>[t.id,t]));
      const threads=[...unique.values()].map(t=>{
        let project=projectMap.get(t.projectId);
        if(!project && t.cwd)project=projects.find(p=>p.paths.some(path=>normalized(path)===normalized(t.cwd)));
        if(!project){
          const id=t.projectId || 'path:'+(normalized(t.cwd) || 'unassigned');
          project=projectMap.get(id);
          if(!project){project={id,name:folderName(t.cwd),paths:t.cwd?[t.cwd]:[],threadCount:0};projects.push(project);projectMap.set(id,project);}
        }
        project.threadCount++;
        return {id:t.id,title:t.name || t.preview || t.id,status:t.status?.type || 'unknown',updatedAt:t.updatedAt,cwd:t.cwd || '',projectId:project.id,projectName:project.name,sessionUrl:'codex://threads/'+encodeURIComponent(t.id)};
      });
      const truncated=threadResult.value.truncated || (projectResult.status==='fulfilled' && projectResult.value.truncated);
      if(truncated)warnings.push('목록이 길거나 페이지가 반복되어 일부 결과만 표시합니다.');
      finish({available:true,threads,projects,checkedAt:new Date().toISOString(),truncated:!!truncated,warning:warnings.join(' '),scope:'local-codex'});
    })().catch(e=>finish(failed('Codex 조회 실패: '+e.message)));
  });
}

