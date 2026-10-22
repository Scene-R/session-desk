import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const text = (value, limit = 6000) => typeof value === 'string' ? value.slice(0, limit) : '';
const timestamp = value => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
const status = value => ['inProgress', 'completed', 'failed', 'interrupted'].includes(value) ? value : 'unknown';
const empty = (threadId, error) => ({threadId, available:false, checkedAt:new Date().toISOString(), source:'stored-history', liveState:'unknown', latestTurn:null, outcome:'unknown', latestRequest:null, latestResponse:null, latestFinal:null, messages:[], activity:[], notification:null, error});

function message(item, turnId) {
  if (typeof item?.id !== 'string') return null;
  if (item.type === 'userMessage') {
    const content = Array.isArray(item.content) ? item.content.filter(c => c?.type === 'text' && typeof c.text === 'string').map(c => c.text).join('\n') : '';
    return {id:item.id, turnId, role:'user', phase:'request', text:text(content)};
  }
  if (item.type === 'agentMessage' && typeof item.text === 'string') return {id:item.id, turnId, role:'assistant', phase:item.phase === 'final_answer' ? 'final_answer' : 'commentary', text:text(item.text)};
  return null;
}

function activity(item, turnId) {
  if (typeof item?.id !== 'string') return null;
  const base = {id:item.id, turnId, type:item.type};
  const itemStatus = ['inProgress','completed','failed','declined','interrupted'].includes(item.status) ? item.status : 'unknown';
  if (item.type === 'commandExecution') return {...base, label:'명령 실행', status:itemStatus, ...(Number.isInteger(item.exitCode) ? {exitCode:item.exitCode} : {})};
  if (item.type === 'fileChange') return {...base, label:'파일 변경', status:itemStatus, paths:[...new Set((Array.isArray(item.changes) ? item.changes : []).map(c => text(c?.path, 2000)).filter(Boolean))].slice(0, 30)};
  if (item.type === 'subAgentActivity') return {...base, label:'하위 에이전트 활동', status:'unknown', ...(typeof item.agentThreadId === 'string' ? {agentThreadId:text(item.agentThreadId, 200)} : {})};
  if (item.type === 'webSearch') return {...base, label:'웹 검색', status:'unknown'};
  return null;
}

function project(threadId, turns, entries, warning) {
  // Without a shared turn ID neither snapshot can anchor the other. Do not
  // manufacture an ordering or reuse terminal metadata from an unrelated window.
  if (entries.length && !entries.some(entry => turns.some(turn => turn.id === entry.turnId))) {
    turns = [];
    warning = [warning, '요청 목록과 세부 활동의 범위가 겹치지 않아 최신 요청을 확정할 수 없습니다. 세부 활동만 표시합니다.'].filter(Boolean).join(' ');
  }
  // These two endpoints are independent snapshots: a new turn can appear only in
  // items. Insert item-only turns relative to their next known item turn, keeping
  // summary-only gaps and older out-of-window turns in chronological position.
  const itemTurnOrder = [...new Set(entries.map(e => e.turnId))];
  const descendingTurns = turns.map(t => t.id);
  for (let index = itemTurnOrder.length - 1; index >= 0; index--) {
    const id = itemTurnOrder[index];
    if (descendingTurns.includes(id)) continue;
    const next = descendingTurns.indexOf(itemTurnOrder[index + 1]);
    descendingTurns.splice(next < 0 ? descendingTurns.length : next, 0, id);
  }
  const latestId = descendingTurns[0];
  const latest = turns.find(t => t.id === latestId) || (latestId ? {id:latestId} : null);
  const latestTurn = latest ? {id:latest.id, status:status(latest.status), startedAt:timestamp(latest.startedAt), completedAt:timestamp(latest.completedAt)} : null;
  // The item endpoint is newest-first. Summary items only fill gaps in this bounded window.
  const byTurn = new Map();
  for (const entry of [...entries].reverse()) {
    if (!byTurn.has(entry.turnId)) byTurn.set(entry.turnId, []);
    byTurn.get(entry.turnId).push(entry.item);
  }
  const turnOrder = [...descendingTurns].reverse();
  const allMessages = new Map();
  for (const turnId of turnOrder) {
    const full = byTurn.get(turnId) || [];
    const ids = new Set(full.map(i => i.id));
    const summary = (turns.find(t => t.id === turnId)?.items || []).filter(i => i && !ids.has(i.id));
    const ordered = [...summary.filter(i => i.type === 'userMessage'), ...full, ...summary.filter(i => i.type !== 'userMessage')];
    for (const item of ordered) {
      const value = message(item, turnId);
      if (value && !allMessages.has(value.id)) allMessages.set(value.id, value);
    }
  }
  const messages = [...allMessages.values()];
  const current = messages.filter(m => m.turnId === latestTurn?.id);
  const activities = new Map();
  for (const entry of entries) {
    const value = activity(entry.item, entry.turnId);
    if (value && !activities.has(value.id)) activities.set(value.id, value);
  }
  let outcome = 'unknown', notification = null;
  if (latestTurn?.completedAt && (!latestTurn.startedAt || latestTurn.completedAt >= latestTurn.startedAt)) {
    const terminal = {
      completed:['response-complete','response','최근 요청 응답 완료'],
      failed:['failed','failed','최근 요청 실패'],
      interrupted:['interrupted','interrupted','최근 요청 중단']
    }[latestTurn.status];
    if (terminal) {
      outcome = terminal[0];
      notification = {id:`${threadId}:${latestTurn.id}:${latestTurn.status}`, kind:terminal[1], label:terminal[2]};
    }
  }
  return {threadId, available:true, checkedAt:new Date().toISOString(), source:'stored-history', liveState:'unknown', latestTurn, outcome,
    latestRequest:current.filter(m => m.role === 'user').at(-1) || null,
    latestResponse:current.filter(m => m.role === 'assistant').at(-1) || null,
    latestFinal:messages.filter(m => m.phase === 'final_answer').at(-1) || null,
    messages:messages.slice(-16), activity:[...activities.values()].slice(0,30), notification, ...(warning ? {warning} : {})};
}

// A separate read-only app-server cannot reliably report another process's live state.
// Only whitelisted persisted message/activity fields leave this module.
export function readCodexActivity(workspace, threads, executable = process.env.SESSION_DESK_CODEX || 'codex', options = {}) {
  const ids = [...new Set((Array.isArray(threads) ? threads : []).map(t => t?.id).filter(id => typeof id === 'string' && id.length > 0))];
  if (!ids.length) return Promise.resolve({available:true, observations:[], checkedAt:new Date().toISOString()});
  return new Promise(resolve => {
    let finished = false, nextId = 1, child, timer;
    const pending = new Map(), observations = new Map();
    const finish = error => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      for (const entry of pending.values()) entry.reject(new Error('Codex 연결 종료'));
      pending.clear();
      child?.kill();
      const result = ids.map(id => observations.get(id) || empty(id, error || 'Codex 작업 이력을 조회하지 못했습니다.'));
      const successes = result.filter(o => o.available).length;
      resolve({available:successes > 0, observations:result, checkedAt:new Date().toISOString(),
        ...(!successes ? {error:error || 'Codex 작업 이력을 조회하지 못했습니다.'} : {}),
        ...(successes < ids.length ? {warning:'일부 작업의 이력을 조회하지 못했습니다. 작업별 오류를 확인하세요.'} : {})});
    };
    try {
      child = spawn(executable, options.args || ['app-server','--stdio'], {cwd:workspace, windowsHide:true, stdio:['pipe','pipe','pipe']});
    } catch { finish('Codex를 실행할 수 없습니다. 실행 경로를 확인하세요.'); return; }
    timer = setTimeout(() => finish('Codex 이력 조회 시간이 초과되었습니다. 다시 조회해 주세요.'), options.timeoutMs || 20000);
    child.on('error', () => finish('Codex를 실행할 수 없습니다. 실행 경로를 확인하세요.'));
    child.on('exit', () => finish('Codex 조회 연결이 종료되었습니다. 관제실을 다시 켜거나 재조회해 주세요.'));
    child.stderr.on('data', () => {});
    child.stdin.on('error', () => {});
    const send = value => { if (!finished) child.stdin.write(JSON.stringify(value) + '\n'); };
    const request = (method, params) => new Promise((resolveRequest, reject) => {
      if (finished) { reject(new Error('Codex 연결 종료')); return; }
      const id = nextId++;
      pending.set(id, {resolve:resolveRequest, reject});
      send({id, method, params});
    });
    createInterface({input:child.stdout}).on('line', line => {
      let value; try { value = JSON.parse(line); } catch { return; }
      if (!value || typeof value !== 'object') return;
      if (value.method && value.id != null) { send({id:value.id, error:{code:-32601, message:'Read-only client'}}); return; }
      const entry = pending.get(value.id);
      if (!entry) return;
      pending.delete(value.id);
      if (value.error) entry.reject(new Error('Codex 이력 API 요청을 처리할 수 없습니다.'));
      else entry.resolve(value.result);
    });
    const read = async threadId => {
      const [turnResult, itemResult] = await Promise.allSettled([
        request('thread/turns/list', {threadId, limit:3, sortDirection:'desc', itemsView:'summary'}),
        request('thread/items/list', {threadId, limit:60, sortDirection:'desc'})
      ]);
      if (finished) return;
      if (turnResult.status !== 'fulfilled' || !Array.isArray(turnResult.value?.data) || turnResult.value.data.some(t => !t || typeof t.id !== 'string' || !Array.isArray(t.items))) {
        observations.set(threadId, empty(threadId, 'Codex 요청 이력을 읽지 못했습니다. 설치 버전과 연결 상태를 확인한 뒤 재조회해 주세요.'));
        return;
      }
      const seenTurns = new Set();
      const turns = turnResult.value.data.slice(0,3).filter(t => !seenTurns.has(t.id) && seenTurns.add(t.id));
      const itemsValid = itemResult.status === 'fulfilled' && Array.isArray(itemResult.value?.data) && itemResult.value.data.every(e => e && typeof e.turnId === 'string' && e.item && typeof e.item === 'object');
      const seenItems = new Set();
      const entries = itemsValid ? itemResult.value.data.slice(0,60).filter(e => typeof e.item.id === 'string' && !seenItems.has(e.item.id) && seenItems.add(e.item.id)) : [];
      const warning = itemsValid ? '' : '세부 활동 조회에 실패하여 요청·응답 요약만 표시합니다.';
      observations.set(threadId, project(threadId, turns, entries, warning));
    };
    (async () => {
      await request('initialize', {clientInfo:{name:'session_desk_monitor', title:'Session Desk Monitor', version:'0.3.0'}, capabilities:{experimentalApi:true}});
      send({method:'initialized', params:{}});
      let index = 0;
      await Promise.all(Array.from({length:Math.min(3,ids.length)}, async () => {
        while (!finished && index < ids.length) await read(ids[index++]);
      }));
      finish();
    })().catch(() => finish('Codex 이력 조회를 시작할 수 없습니다. 설치 버전과 연결 상태를 확인하세요.'));
  });
}
