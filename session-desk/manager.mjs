import { spawn } from 'node:child_process';
import { openSync, closeSync, mkdirSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const appRoot=dirname(fileURLToPath(import.meta.url));
const port=Number(process.env.SESSION_DESK_PORT || 4318);
const dbPath=resolve(process.env.SESSION_DESK_DB || resolve(appRoot,'data/desk.sqlite'));
const workspace=resolve(process.env.SESSION_DESK_WORKSPACE || resolve(appRoot,'..'));
const address=`http://127.0.0.1:${port}`;
const normalize=p=>process.platform==='win32' ? resolve(p).toLowerCase() : resolve(p);

export async function probe() {
  try {
    const response=await fetch(`${address}/api/runtime`,{signal:AbortSignal.timeout(2000)});
    if(!response.ok) throw new Error('해당 포트에 다른 서버 또는 이전 관제실 버전이 실행 중입니다. 자동 종료하지 않습니다.');
    const runtime=await response.json();
    if(runtime.app!=='session-desk' || typeof runtime.appRoot!=='string' || normalize(runtime.appRoot)!==normalize(realpathSync(appRoot)) || typeof runtime.shutdownToken!=='string') {
      throw new Error('다른 설치 경로의 서버입니다. 실행/종료를 중단했습니다.');
    }
    if(typeof runtime.dbPath!=='string' || typeof runtime.workspace!=='string' || normalize(runtime.dbPath)!==normalize(dbPath) || normalize(runtime.workspace)!==normalize(workspace)) {
      throw new Error('다른 작업 저장소 또는 작업공간의 관제실입니다. 실행/종료를 중단했습니다.');
    }
    return runtime;
  } catch(e) {
    if(e.cause?.code==='ECONNREFUSED') return null;
    throw e;
  }
}

async function openBrowser() {
  const command=process.platform==='win32' ? ['explorer.exe',[address]] : process.platform==='darwin' ? ['open',[address]] : ['xdg-open',[address]];
  const child=spawn(command[0],command[1],{windowsHide:true,detached:true,stdio:'ignore'});
  child.on('error',()=>console.error(`브라우저에서 ${address}를 여세요.`));
  child.unref();
}

export async function start({open=false}={}) {
  if(!Number.isInteger(port) || port<1 || port>65535) throw new Error('올바른 포트가 필요합니다.');
  let runtime=await probe();
  if(!runtime) {
    const logDir=dirname(dbPath);mkdirSync(logDir,{recursive:true});
    const out=openSync(resolve(logDir,'server.log'),'a');
    const err=openSync(resolve(logDir,'server-error.log'),'a');
    const child=spawn(process.execPath,[resolve(appRoot,'server.mjs')],{cwd:appRoot,windowsHide:true,detached:true,stdio:['ignore',out,err],env:{...process.env,SESSION_DESK_DB:dbPath,SESSION_DESK_WORKSPACE:workspace}});
    let spawnError;child.on('error',e=>{spawnError=e;});child.unref();closeSync(out);closeSync(err);
    for(let n=0;n<32;n++) {
      if(spawnError) throw spawnError;
      await delay(250);runtime=await probe();if(runtime)break;
    }
    if(!runtime) throw new Error('관제실을 시작하지 못했습니다. data/server-error.log를 확인하세요.');
  }
  console.log(`관제실 켜짐 · ${address}\n버전 ${runtime.version} · PID ${runtime.pid}`);
  if(open) await openBrowser();
  return runtime;
}

export async function stop() {
  const runtime=await probe();
  if(!runtime){console.log('관제실이 이미 꺼져 있습니다.');return;}
  const response=await fetch(`${address}/api/shutdown`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:runtime.shutdownToken}),signal:AbortSignal.timeout(3000)});
  if(!response.ok) throw new Error('관제실 종료 요청이 거부되었습니다.');
  for(let n=0;n<40;n++) {
    await delay(250);
    try {if(!(await probe())){console.log('관제실을 껐습니다. 작업 기록과 다른 AI 세션은 유지됩니다.');return;}} catch(e) {if(n===39)throw e;}
  }
  throw new Error('종료가 아직 진행 중입니다. 다른 프로세스는 강제 종료하지 않았습니다.');
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const command=process.argv[2] || 'start';
    if(command==='start') await start({open:process.argv.includes('--open')});
    else if(command==='stop') await stop();
    else if(command==='status') {const r=await probe();console.log(r?`관제실 켜짐 · ${address} · ${r.version} · PID ${r.pid}`:'관제실 꺼짐');}
    else throw new Error('사용법: node manager.mjs start [--open] | stop | status');
  }catch(e){console.error(e.message);process.exitCode=1;}
}
