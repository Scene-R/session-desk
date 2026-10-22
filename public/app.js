const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const labels = { pending: '대기', running: '배정됨', blocked: '중단', review: '검토', done: '완료' };
const priorities = { high: '높음', normal: '보통', low: '낮음' };
const views = {
  monitor: ['자동 모니터링', '입력은 Codex에, 확인은 한곳에서.', '프로젝트를 선택하면 실제 작업의 최근 요청과 응답을 자동으로 모아 보여드립니다.', 'AUTO MONITOR'],
  summary: ['한눈에 보기', '작업의 흐름을 한눈에.', '여러 세션의 담당, 진행 상황, 다음 행동을 하나의 공간에서 관리하세요.', 'SUMMARY'],
  slots: ['세션 슬롯', '각자의 자리에서, 함께.', '여섯 개의 슬롯에 담당 작업을 배정하고 다음 행동을 확인하세요.', 'SLOTS'],
  tasks: ['작업 관리', '작업마다 맥락을 남기세요.', '프로젝트별로 정리하고, 작은 완료 조건부터 하나씩 해결하세요.', 'QUEUE'],
  activity: ['활동 기록', '무엇이 바뀌었는지, 언제든.', '배정부터 인계까지, 관제실에서 기록한 실제 변경을 확인하세요.', 'ACTIVITY'],
  connections: ['프로젝트·작업', '내 Codex 작업을 한곳에서.', '모든 로컬 프로젝트와 실제 작업을 찾고, 관리할 작업만 관제실에 등록하세요.', 'PROJECTS & TASKS'],
};
let state = { works: [], lanes: [], events: [] };
let selected = null;
let detailBaseline = '';
let createBaseline = '';
let checklist = [];
let displayMode = 'board';
let pollTimer;
let refreshing = false;
let detailBusy = false;
let lastSnapshot = '';
let threads = [];
let codexProjects = [];
let discovery = { busy: false, checkedAt: null, error: '', warning: '', loaded: false };
let offline = false;
let intentionalShutdown = false;
let suspendedDialogs = [];
let activeView = 'monitor';
const monitorStorageKey = 'session-desk-monitor-v1';
function readMonitorPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(monitorStorageKey) || '{}');
    return { projectId: typeof saved.projectId === 'string' ? saved.projectId : '', records: Array.isArray(saved.records) ? saved.records.filter(r => r && typeof r.threadId === 'string' && typeof r.id === 'string').slice(-100) : [] };
  } catch { return { projectId: '', records: [] }; }
}
const monitorPreferences = readMonitorPreferences();
const monitor = { projects: [], threads: [], cache: new Map(), checkedAt: null, loaded: false, busy: false, error: '', warning: '', detailId: null, detailBusy: false, detailError: '', projectId: monitorPreferences.projectId, request: 0 };
function persistMonitorPreferences() {
  try { localStorage.setItem(monitorStorageKey, JSON.stringify({ projectId: monitor.projectId, records: monitorPreferences.records.slice(-100) })); } catch { /* Monitoring remains available when storage is disabled. */ }
}
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const date = value => {
  const d = new Date(typeof value === 'number' && value < 1e12 ? value * 1000 : value);
  return Number.isNaN(d.valueOf()) ? '' : d.toLocaleString('ko-KR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const pathLines = value => value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
function notice(message, error = false) {
  $('#notice').textContent = message;
  $('#notice').className = message ? (error ? 'notice error' : 'notice') : '';
}
async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : data.error?.message || data.message || '요청을 처리하지 못했습니다.');
  return data;
}
function startPolling() {
  clearInterval(pollTimer);
  pollTimer = setInterval(refresh, 7000);
}
async function refresh({ reconnect = false } = {}) {
  if (refreshing) return false;
  refreshing = true;
  try {
    const next = await api('/api/state');
    if (intentionalShutdown) return false;
    const signature = JSON.stringify(next);
    if (signature !== lastSnapshot) {
      state = next;
      lastSnapshot = signature;
      render();
    }
    offline = false;
    $('#offline-panel').hidden = true;
    for (const dialog of suspendedDialogs) if (!dialog.open) dialog.showModal();
    suspendedDialogs = [];
    $('#connection-status').innerHTML = '<i class="status-dot"></i>서버 연결됨';
    if (selected && $('#detail-dialog').open) {
      const latest = state.works.find(work => work.id === selected.id);
      $('#detail-stale').hidden = !latest || latest.revision === selected.revision;
    }
    if (reconnect) startPolling();
    return true;
  } catch (error) {
    if (intentionalShutdown) return false;
    if (activeView === 'monitor') {
      $('#connection-status').textContent = '서버 연결 확인 실패';
      monitor.error = `서버 연결을 확인하지 못했습니다. ${error.message}`;
      renderMonitor();
      if ($('#monitor-dialog').open) renderMonitorDetail();
      return false;
    }
    showOffline(false);
    $('#offline-error').textContent = `연결을 확인하지 못했습니다. ${error.message}`;
    return false;
  } finally {
    refreshing = false;
  }
}
function badge(work) {
  return `<span class="badge ${escape(work.status)}">${escape(labels[work.status] || work.status)}</span>${work.archived ? '<span class="badge archived">보관됨</span>' : ''}`;
}
function priority(work) {
  return `<span class="priority ${escape(work.priority || 'normal')}">${work.priority === 'high' ? '↑' : work.priority === 'low' ? '↓' : '—'} ${priorities[work.priority] || '보통'}</span>`;
}
function waitReason(work) {
  if (work.status !== 'pending') return '';
  if (work.waitReason === 'file-conflict') {
    const blockers = (work.blockingIds || []).map(id => state.works.find(other => other.id === id)?.title || id);
    return `경로 충돌 · ${blockers.join(', ') || '다른 작업'}의 예약 해제가 필요합니다.`;
  }
  if (work.waitReason === 'no-free-lane') return '빈 슬롯을 기다리고 있습니다.';
  return '';
}
function reservation(work) {
  return work.reserved && work.files?.length ? `담당 경로 ${work.files.length}개 예약 유지 중` : '파일 예약 없음';
}
function safeUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:', 'codex:'].includes(url.protocol) ? url.href : '';
  } catch { return ''; }
}
function workRow(work) {
  const reason = waitReason(work);
  return `<button class="work-row" data-work="${escape(work.id)}"><span class="work-mark">${escape(work.lane || '↳')}</span><span class="work-info"><strong>${escape(work.title)}</strong><small>${escape(work.project || '기본 프로젝트')} · ${escape(date(work.updatedAt))} · ${escape(reservation(work))}</small>${reason ? `<small class="wait-reason">${escape(reason)}</small>` : ''}</span>${badge(work)}</button>`;
}
function events(items, showWork = true) {
  if (!items.length) return '<div class="empty">아직 기록이 없습니다.<small>작업을 만들고 진행 상황을 기록해 보세요.</small></div>';
  return items.map(event => {
    const work = state.works.find(item => item.id === event.workId);
    return `<article class="event"><i></i><div><p>${escape(event.message || event.type)}</p>${showWork && work ? `<button class="text-button event-link" data-work="${escape(work.id)}">${escape(work.title)} ↗</button>` : ''}<time>${escape(date(event.createdAt))}</time></div></article>`;
  }).join('');
}
function laneCard(lane, compact) {
  const work = state.works.find(item => item.id === lane.workId);
  const url = safeUrl(work?.sessionUrl);
  return `<article class="lane ${work ? 'occupied' : ''}"><div class="lane-head"><span class="lane-letter">${escape(lane.id)}</span><span>SLOT ${escape(lane.id)}</span><span class="lane-status">${work ? '● 배정됨' : '○ 비어 있음'}</span></div>${work ? `<h3>${escape(work.title)}</h3><p>${escape(work.nextAction || work.description || '다음 행동을 작업 상세에 기록하세요.')}</p><div class="lane-bottom"><small>${escape(work.project || '기본 프로젝트')} · ${work.files?.length || 0}개 경로</small><div class="lane-tools">${!compact ? `<button class="text-button" data-work="${escape(work.id)}" data-open-action="pause">중단</button>${url ? `<a class="text-button" href="${escape(url)}" target="_blank" rel="noopener noreferrer">세션 ↗</a>` : ''}` : ''}<button class="text-button" data-work="${escape(work.id)}">작업 열기 ↗</button></div></div>` : `<div class="lane-empty"><span>＋</span><p>다음 작업을 위한 자리</p><button class="text-button" data-new-work>새 작업 등록 ↗</button></div>`}</article>`;
}
function render() {
  const active = state.works.filter(work => !work.archived);
  const running = active.filter(work => work.status === 'running');
  const pending = active.filter(work => work.status === 'pending');
  const attention = active.filter(work => ['blocked', 'review'].includes(work.status) || work.waitReason === 'file-conflict');
  $('#count-running').innerHTML = `${running.length}<em>/6</em>`;
  $('#count-pending').textContent = pending.length;
  $('#count-attention').textContent = attention.length;
  $('#count-done').textContent = state.works.filter(work => work.status === 'done').length;
  $('#slot-badge').textContent = `${running.length}/6`;
  $('#queue-badge').textContent = pending.length;
  $('#attention-count').textContent = attention.length;
  $('#workspace-path').textContent = `작업 공간 · ${state.workspace || ''}`;
  $('#summary-lanes').innerHTML = state.lanes.map(lane => laneCard(lane, true)).join('');
  $('#lanes').innerHTML = state.lanes.map(lane => laneCard(lane, false)).join('');
  $('#attention-list').innerHTML = attention.slice(0, 4).map(workRow).join('') || '<div class="empty">확인할 문제가 없습니다.<small>대기 중인 작업을 시작하거나 새 작업을 추가하세요.</small></div>';
  const weights = { high: 0, normal: 1, low: 2 };
  $('#preview-queue').innerHTML = [...pending].sort((a, b) => (weights[a.priority] ?? 1) - (weights[b.priority] ?? 1) || (a.seq || 0) - (b.seq || 0)).map(workRow).join('') || '<div class="empty">대기 중인 작업이 없습니다.</div>';
  $('#preview-events').innerHTML = events(state.events.slice(0, 4));
  $('#event-list').innerHTML = events(state.events);
  const projectFilter = $('#project-filter');
  const currentProject = projectFilter.value;
  const projects = [...new Set(state.works.map(work => work.project || '기본 프로젝트'))].sort();
  projectFilter.innerHTML = '<option value="">모든 프로젝트</option>' + projects.map(project => `<option value="${escape(project)}">${escape(project)}</option>`).join('');
  if (projects.includes(currentProject)) projectFilter.value = currentProject;
  $('#project-options').innerHTML = [...new Set([...projects, ...codexProjects.map(project => project.name)])].map(project => `<option value="${escape(project)}"></option>`).join('');
  renderTasks();
  renderThreads();
}
function filteredWorks() {
  const search = $('#search').value.trim().toLowerCase();
  const project = $('#project-filter').value;
  const status = $('#status-filter').value;
  const selectedPriority = $('#priority-filter').value;
  const archive = $('#archive-filter').value;
  return state.works.filter(work => {
    if (archive === 'active' && work.archived || archive === 'archived' && !work.archived) return false;
    if (project && (work.project || '기본 프로젝트') !== project) return false;
    if (status && work.status !== status) return false;
    if (selectedPriority && (work.priority || 'normal') !== selectedPriority) return false;
    return !search || [work.title, work.description, work.project, ...(work.files || [])].join(' ').toLowerCase().includes(search);
  });
}
function taskCard(work) {
  const checks = work.checklist || [];
  return `<button class="task-card" data-work="${escape(work.id)}"><span class="project">${escape(work.project || '기본 프로젝트')}${work.archived ? ' · 보관됨' : ''}</span><strong>${escape(work.title)}</strong><p>${escape(work.nextAction || work.description || '작업 상세에서 목표를 기록하세요.')}</p>${waitReason(work) ? `<p class="wait-reason">${escape(waitReason(work))}</p>` : ''}<div class="task-card-bottom">${priority(work)}<span>${checks.length ? `☑ ${checks.filter(item => item.done).length}/${checks.length}` : `${work.files?.length || 0}개 경로`}${work.lane ? ` · ${escape(work.lane)}` : ''}</span></div></button>`;
}
function renderTasks() {
  const works = filteredWorks();
  $('#filtered-count').textContent = `${works.length}개 작업`;
  $('#work-list').innerHTML = works.map(workRow).join('') || '<div class="empty">조건에 맞는 작업이 없습니다.<small>필터를 바꾸거나 새 작업을 추가하세요.</small></div>';
  const statuses = $('#status-filter').value ? [$('#status-filter').value] : Object.keys(labels);
  $('#work-board').innerHTML = statuses.map(status => {
    const group = works.filter(work => work.status === status);
    return `<section class="board-column"><div class="board-heading"><span class="badge ${status}">${labels[status]}</span><span class="pill">${group.length}</span></div>${group.map(taskCard).join('') || '<div class="empty">이 상태의 작업이 없습니다.</div>'}</section>`;
  }).join('');
  $('#work-board').hidden = displayMode !== 'board';
  $('#work-list').hidden = displayMode !== 'list';
  for (const mode of ['board', 'list']) {
    $(`#${mode}-mode`).classList.toggle('active', displayMode === mode);
    $(`#${mode}-mode`).setAttribute('aria-pressed', String(displayMode === mode));
  }
}
function view(name) {
  if (!views[name]) return;
  activeView = name;
  $$('.view-panel').forEach(panel => { panel.hidden = panel.id !== `${name}-panel`; });
  $$('.nav').forEach(button => button.classList.toggle('active', button.dataset.view === name));
  const [breadcrumb, title, description, kicker] = views[name];
  $('#breadcrumb').textContent = breadcrumb;
  $('#page-title').textContent = title;
  $('#page-description').textContent = description;
  $('#page-kicker').textContent = `MISSION CONTROL / ${kicker}`;
  $('#new-work').hidden = name === 'monitor';
  if (name === 'monitor') refreshMonitor();
  if (name === 'connections' && !offline && (!discovery.checkedAt || Date.now() - new Date(discovery.checkedAt).valueOf() > 45000)) discover();
}
function formValues(form) {
  const fields = ['title', 'project', 'priority', 'description', 'files', 'sessionUrl'];
  const values = Object.fromEntries(fields.map(field => [field, form.elements[field].value]));
  values.files = pathLines(values.files);
  if (form.id === 'detail-form') {
    values.checkpoint = form.elements.checkpoint.value;
    values.nextAction = form.elements.nextAction.value;
    values.checklist = checklist.map(item => ({ ...item }));
  }
  return values;
}
function detailDirty() { return selected && (JSON.stringify(formValues($('#detail-form'))) !== detailBaseline || !!$('#checklist-input').value.trim()); }
function createDirty() { return JSON.stringify(formValues($('#create-form'))) !== createBaseline; }
function updateDirtyLabel() { $('#dirty-label').textContent = detailDirty() ? '● 저장하지 않은 변경' : '저장된 상태'; }
function canClose(dialog) {
  if (detailBusy && dialog.id === 'detail-dialog') return false;
  const dirty = dialog.id === 'detail-dialog' ? detailDirty() : dialog.id === 'create-dialog' ? createDirty() : false;
  return !dirty || confirm('저장하지 않은 입력이 있습니다. 변경을 버리고 닫을까요?');
}
function closeDialog(dialog) {
  if (canClose(dialog)) dialog.close();
}
function linkedWork(sessionUrl) {
  const normalized = safeUrl(sessionUrl);
  return normalized ? state.works.find(work => safeUrl(work.sessionUrl) === normalized) : null;
}
function duplicateMessage() {
  const work = linkedWork($('#create-form').elements.sessionUrl.value);
  $('#create-duplicate').textContent = work ? `이미 ‘${work.title}’ 작업에 연결된 세션입니다. 중복 등록을 원하면 그대로 저장할 수 있습니다.` : '';
}
function openCreate(prefill = {}) {
  const form = $('#create-form');
  form.reset();
  for (const [key, value] of Object.entries(prefill)) if (form.elements[key]) form.elements[key].value = value;
  form.querySelector('.form-error').textContent = '';
  duplicateMessage();
  createBaseline = JSON.stringify(formValues(form));
  $('#create-dialog').showModal();
}
function switchDetailTab(name) {
  $$('[data-detail-tab]').forEach(button => {
    button.classList.toggle('active', button.dataset.detailTab === name);
    button.setAttribute('aria-current', button.dataset.detailTab === name ? 'page' : 'false');
  });
  $$('[data-detail-panel]').forEach(panel => { panel.hidden = panel.dataset.detailPanel !== name; });
}
function setSessionLink(value) {
  const link = $('#open-session');
  const url = safeUrl(value);
  link.hidden = !url;
  if (url) link.href = url;
  else link.removeAttribute('href');
}
function renderDetailActions() {
  let actions;
  if (selected.archived) actions = [['restore', '↶ 보관 해제']];
  else if (selected.status === 'done') actions = [['handoff', '↳ 다음 세션에 인계'], ['archive', '▣ 보관하기']];
  else actions = [
    ...(selected.status === 'running' ? [['pause', 'Ⅱ 중단']] : [['start', '▷ 시작 / 배정']]),
    ...(selected.status !== 'review' ? [['review', '◇ 검토 요청']] : []),
    ['done', '✓ 완료'], ['handoff', '↳ 다음 세션에 인계'],
  ];
  $('#detail-actions').innerHTML = actions.map(([action, text]) => `<button type="button" class="secondary" data-action="${action}">${text}</button>`).join('');
}
function renderChecklist() {
  $('#checklist-count').textContent = `${checklist.filter(item => item.done).length} / ${checklist.length}`;
  $('#checklist-items').innerHTML = checklist.length ? checklist.map(item => `<div class="checklist-row ${item.done ? 'done' : ''}"><input type="checkbox" data-check-id="${escape(item.id)}" ${item.done ? 'checked' : ''} ${selected.archived ? 'disabled' : ''} aria-label="${escape(item.text)} 완료"><input type="text" data-check-text="${escape(item.id)}" value="${escape(item.text)}" maxlength="300" ${selected.archived ? 'disabled' : ''} aria-label="체크리스트 항목"><button type="button" class="icon-button" data-remove-check="${escape(item.id)}" ${selected.archived ? 'disabled' : ''} aria-label="항목 삭제">×</button></div>`).join('') : '<div class="empty">작은 완료 조건부터 적어보세요.<small>다음 세션에서도 확인할 수 있습니다.</small></div>';
}
function populateDetail(work, history) {
  selected = work;
  checklist = (work.checklist || []).map(item => ({ ...item }));
  const form = $('#detail-form');
  for (const key of ['title', 'description', 'project', 'priority', 'files', 'checkpoint', 'nextAction', 'sessionUrl']) {
    form.elements[key].value = key === 'files' ? (work.files || []).join('\n') : work[key] || (key === 'project' ? '기본 프로젝트' : key === 'priority' ? 'normal' : '');
    form.elements[key].disabled = !!work.archived;
  }
  $('#detail-title').textContent = work.title;
  $('#detail-meta').textContent = `${work.id} · SESSION ${work.generation} · REV ${work.revision}`;
  $('#detail-badges').innerHTML = `${badge(work)}${priority(work)}`;
  $('#detail-reservation').textContent = `${reservation(work)} · 마지막 저장 ${date(work.updatedAt)}`;
  $('#detail-wait').textContent = waitReason(work);
  $('#detail-history').innerHTML = events(history, false);
  $('#detail-stale').hidden = true;
  $('#save-detail').disabled = !!work.archived;
  $('#checklist-input').disabled = !!work.archived;
  $('#add-checklist').disabled = !!work.archived;
  $('#checklist-input').value = '';
  $('#resume-label').hidden = true;
  $('#resume-message').textContent = '';
  form.querySelector('.form-error').textContent = '';
  setSessionLink(work.sessionUrl);
  renderDetailActions();
  renderChecklist();
  detailBaseline = JSON.stringify(formValues(form));
  updateDirtyLabel();
}
let openingWork = false;
async function openWork(id, action) {
  if (openingWork) return;
  if ($('#detail-dialog').open && !canClose($('#detail-dialog'))) return;
  openingWork = true;
  try {
    const result = await api(`/api/works/${encodeURIComponent(id)}`);
    populateDetail(result.work, result.events);
    switchDetailTab('overview');
    if (!$('#detail-dialog').open) $('#detail-dialog').showModal();
    if (action) await saveDetail(action);
  } catch (error) { notice(error.message, true); }
  finally { openingWork = false; }
}
async function saveDetail(action) {
  if (detailBusy || !selected) return false;
  const form = $('#detail-form');
  if ($('#checklist-input').value.trim() && !selected.archived) {
    if (checklist.length >= 50) {
      form.querySelector('.form-error').textContent = '체크리스트는 최대 50개입니다. 입력 중인 항목을 정리한 뒤 저장하세요.';
      switchDetailTab('checklist');
      return false;
    }
    addChecklist();
  }
  if (!selected.archived && !form.checkValidity()) {
    switchDetailTab('overview');
    form.reportValidity();
    return false;
  }
  detailBusy = true;
  const values = selected.archived ? {} : formValues(form);
  values.expectedRevision = selected.revision;
  if (['review', 'done'].includes(action)) values.status = action;
  else if (action) values.action = action;
  const buttons = [...form.querySelectorAll('button')];
  buttons.forEach(button => { button.disabled = true; });
  try {
    const updated = await api(`/api/works/${encodeURIComponent(selected.id)}`, { method: 'PATCH', body: JSON.stringify(values) });
    // A successful mutation establishes a new revision before the optional history refresh.
    selected = updated.work || updated;
    detailBaseline = JSON.stringify(formValues(form));
    const result = await api(`/api/works/${encodeURIComponent(selected.id)}`);
    populateDetail(result.work, result.events);
    notice(action === 'handoff' ? '체크포인트를 보존하고 다음 세션을 위한 대기열로 옮겼습니다.' : action === 'pause' ? '배정을 중단했습니다. 연결된 AI 세션은 별도로 조작하세요.' : action === 'start' ? '담당 슬롯을 배정했습니다. AI 세션은 직접 실행하세요.' : '작업 변경을 저장했습니다.');
    await refresh();
    return true;
  } catch (error) {
    form.querySelector('.form-error').textContent = `${error.message} 입력은 그대로 유지됩니다. 다른 세션과 충돌했다면 입력을 복사한 뒤 작업을 다시 열어 확인하세요.`;
    return false;
  } finally {
    detailBusy = false;
    buttons.forEach(button => { if (button.isConnected) button.disabled = false; });
    $('#save-detail').disabled = !!selected?.archived;
    $('#add-checklist').disabled = !!selected?.archived;
    updateDirtyLabel();
  }
}
function addChecklist() {
  const input = $('#checklist-input');
  const text = input.value.trim();
  if (!text || selected?.archived) return;
  if (checklist.length >= 50) { $('#detail-form .form-error').textContent = '체크리스트는 최대 50개까지 추가할 수 있습니다.'; return; }
  checklist.push({ id: crypto.randomUUID(), text, done: false });
  input.value = '';
  renderChecklist();
  updateDirtyLabel();
  input.focus();
}
function renderThreads() {
  const unregistered = threads.filter(thread => !linkedWork(thread.sessionUrl)).length;
  const summary = discovery.loaded ? `프로젝트 ${codexProjects.length}개 · 실제 작업 ${threads.length}개 · 미등록 ${unregistered}개` : 'Codex 프로젝트와 실제 작업을 자동으로 확인합니다.';
  $$('[data-discovery-summary]').forEach(element => { element.textContent = summary; });
  $$('[data-discovery-status]').forEach(element => { element.textContent = discovery.error ? (discovery.loaded ? '조회 실패 · 이전 목록 표시 중' : '조회 실패 · 프로젝트·작업에서 다시 시도하세요.') : discovery.busy ? 'Codex 조회 중…' : discovery.checkedAt ? `마지막 확인 ${date(discovery.checkedAt)}` : ''; });
  $('#discover').disabled = discovery.busy;
  $('#discover').textContent = discovery.busy ? '조회 중…' : discovery.error ? '↻ 다시 시도' : '↻ 지금 새로고침';
  $('#discovery-message').hidden = !discovery.error && !discovery.warning;
  $('#discovery-message').textContent = discovery.error ? `${discovery.error}${discovery.loaded ? ' 마지막으로 확인한 목록을 보존했습니다. 오래된 정보일 수 있습니다.' : ''}` : discovery.warning;
  const filter = $('#codex-project-filter');
  const projectId = filter.value;
  filter.innerHTML = '<option value="">모든 Codex 프로젝트</option>' + codexProjects.map(project => `<option value="${escape(project.id)}">${escape(project.name)} (${project.threadCount ?? 0})</option>`).join('');
  if (codexProjects.some(project => project.id === projectId)) filter.value = projectId;
  $('#codex-projects').innerHTML = codexProjects.map(project => `<button class="codex-project ${filter.value === project.id ? 'selected' : ''}" data-codex-project="${escape(project.id)}" aria-pressed="${filter.value === project.id}"><span>PROJECT · ${project.threadCount ?? 0}개 작업</span><strong>${escape(project.name)}</strong><small>${escape((project.paths || []).join(' · ') || '저장된 경로 없음')}</small></button>`).join('');
  const search = $('#codex-search').value.trim().toLowerCase();
  const found = threads.filter(thread => (!filter.value || thread.projectId === filter.value) && (!search || [thread.title, thread.projectName, thread.cwd, thread.id].join(' ').toLowerCase().includes(search)));
  $('#thread-count').textContent = `${found.length}개 표시 / ${threads.length}개 발견`;
  $('#threads').innerHTML = found.length ? found.map(thread => {
    const url = safeUrl(thread.sessionUrl);
    const linked = linkedWork(url);
    const rawStatus = typeof thread.status === 'string' ? thread.status : thread.status?.type;
    const statusText = !rawStatus || ['notLoaded', 'unknown'].includes(rawStatus) ? '실행 상태 확인 안 됨' : `원본 상태: ${rawStatus}`;
    return `<article class="thread-row"><div><span class="thread-project">${escape(thread.projectName || '프로젝트 미지정')}</span><strong>${escape(thread.title || thread.id)}</strong><small>${escape(thread.cwd || '작업 경로 없음')}</small><small>${escape(statusText)} · 최근 변경 ${escape(date(thread.updatedAt) || '확인 안 됨')}</small><small>${linked ? `관제실 등록됨 · ${escape(linked.title)} · 관리 상태 ${escape(labels[linked.status] || linked.status)}` : '관제실에 아직 등록하지 않은 실제 작업'}</small></div><div class="thread-actions">${url ? `<a class="text-button" href="${escape(url)}" target="_blank" rel="noopener noreferrer">Codex에서 열기 ↗</a>` : ''}${linked ? `<button class="secondary" data-work="${escape(linked.id)}">관리 작업 열기</button>` : `<button class="secondary" data-register-thread="${escape(thread.id)}">＋ 관리 작업 등록</button>`}</div></article>`;
  }).join('') : `<div class="empty">${discovery.loaded ? filter.value || search ? '조건에 맞는 실제 작업이 없습니다.' : '발견한 비보관 Codex 작업이 없습니다.' : discovery.error ? 'Codex 목록을 불러오지 못했습니다. 위에서 다시 시도하세요.' : 'Codex 프로젝트와 작업을 확인하고 있습니다…'}<small>관제실 관리 작업은 별도로 등록하며, 기존 Codex 작업은 변경하지 않습니다.</small></div>`;
}
async function discover(force = false) {
  if (discovery.busy || offline || intentionalShutdown || document.hidden) return;
  discovery.busy = true;
  renderThreads();
  try {
    const result = await api(`/api/codex/threads${force ? '?refresh=1' : ''}`);
    if (!result.available) throw new Error(result.error || 'Codex 프로젝트·작업을 조회할 수 없습니다.');
    threads = Array.isArray(result.threads) ? result.threads : [];
    codexProjects = Array.isArray(result.projects) ? result.projects : [];
    discovery.loaded = true;
    discovery.checkedAt = result.checkedAt || new Date().toISOString();
    discovery.error = '';
    discovery.warning = [result.warning, result.truncated ? '일부 작업만 조회되었습니다. 전체 목록이 아닐 수 있습니다.' : ''].filter(Boolean).join(' ');
  } catch (error) { discovery.error = error.message; }
  finally { discovery.busy = false; renderThreads(); }
}
// Only terminal outcomes with collector evidence can produce a notification.
function observeNotification(threadId, observation) {
  if (!observation?.available) return;
  const records = monitorPreferences.records;
  const knownThread = records.some(record => record.threadId === threadId);
  const id = observation.notification?.id || 'baseline';
  if (!records.some(record => record.threadId === threadId && record.id === id)) {
    records.push({ threadId, id, acknowledged: !knownThread || id === 'baseline' });
    monitorPreferences.records = records.slice(-100);
    persistMonitorPreferences();
  }
}
function unreadMonitor(threadId, observation) {
  const id = observation?.notification?.id;
  return !!id && monitorPreferences.records.some(record => record.threadId === threadId && record.id === id && !record.acknowledged);
}
function acknowledgeMonitor(threadId) {
  monitorPreferences.records.forEach(record => { if (!threadId || record.threadId === threadId) record.acknowledged = true; });
  persistMonitorPreferences();
  renderMonitor();
  if ($('#monitor-dialog').open) renderMonitorDetail();
}
function monitorOutcome(observation) {
  return ({ 'response-complete': '최근 요청 응답 완료', failed: '최근 요청 실패', interrupted: '최근 요청 중단' })[observation?.outcome] || '최근 요청 결과 미확인';
}
function monitorMessageText(message) {
  const text = String(message?.text || '');
  if (message?.role !== 'user') return text;
  return text.replace(/<in-app-browser-context source="ambient-ui-state">[\s\S]*?<\/in-app-browser-context>\s*(?:## My request:\s*)?/g, '').replace(/&#x20;|&#32;|&nbsp;/gi, ' ').trim();
}
function observationFor(thread) {
  const current = thread.observation;
  const previous = monitor.cache.get(thread.id)?.observation;
  return { observation: current?.available ? current : previous || current, stale: !!current && !current.available };
}
function rememberMonitorThread(thread, observation) {
  if (observation?.available) {
    monitor.cache.set(thread.id, { thread, observation });
    observeNotification(thread.id, observation);
  }
}
function renderMonitor() {
  const selector = $('#monitor-project');
  selector.innerHTML = '<option value="">모든 프로젝트</option>' + monitor.projects.map(project => `<option value="${escape(project.id)}">${escape(project.name)} (${Number(project.threadCount) || 0})</option>`).join('');
  if (monitor.projectId && !monitor.projects.some(project => project.id === monitor.projectId)) selector.insertAdjacentHTML('beforeend', `<option value="${escape(monitor.projectId)}">저장된 프로젝트 · 확인 중</option>`);
  selector.value = monitor.projectId;
  $('#monitor-refresh').disabled = monitor.busy;
  $('#monitor-refresh').textContent = monitor.busy ? '기록 확인 중…' : monitor.error ? '↻ 다시 확인' : '↻ 지금 새로고침';
  $('#monitor-checked').textContent = `${monitor.error ? '갱신 실패 · ' : ''}${monitor.checkedAt ? `마지막 성공 ${date(monitor.checkedAt)}` : '아직 확인한 기록이 없습니다.'}`;
  $('#monitor-warning').hidden = !monitor.error && !monitor.warning;
  $('#monitor-warning').textContent = monitor.error ? `${monitor.error} ${monitor.loaded ? '이전 내용은 보존했습니다. 최신 기록이 아닐 수 있습니다.' : ''}` : monitor.warning;
  const search = $('#monitor-search').value.trim().toLowerCase();
  const found = monitor.threads.filter(thread => !search || [thread.title, thread.projectName, thread.cwd, observationFor(thread).observation?.latestRequest?.text, observationFor(thread).observation?.latestResponse?.text, observationFor(thread).observation?.latestFinal?.text].join(' ').toLowerCase().includes(search));
  const unread = monitor.threads.filter(thread => unreadMonitor(thread.id, observationFor(thread).observation)).length;
  $('#monitor-count').textContent = `${found.length}개${search ? ` / ${monitor.threads.length}개` : ''}`;
  $('#monitor-badge').textContent = unread ? `새 ${unread}` : monitor.threads.length;
  $('#monitor-ack-all').hidden = unread === 0;
  $('#monitor-cards').innerHTML = found.map(thread => {
    const { observation, stale } = observationFor(thread);
    const isNew = unreadMonitor(thread.id, observation);
    const response = observation?.latestResponse || observation?.latestFinal;
    const previous = response && response.turnId !== observation?.latestTurn?.id;
    const url = safeUrl(thread.sessionUrl);
    return `<article class="monitor-card ${isNew ? 'has-update' : ''}"><div class="monitor-card-top"><span>${escape(thread.projectName || '프로젝트 미지정')}</span>${isNew ? '<span class="monitor-new">새 알림</span>' : ''}</div><h3><button class="monitor-title" data-monitor-thread="${escape(thread.id)}">${escape(thread.title || thread.id)}</button></h3><span class="badge ${observation?.outcome === 'response-complete' ? 'done' : ['failed', 'interrupted'].includes(observation?.outcome) ? 'blocked' : ''}">${escape(monitorOutcome(observation))}</span><p class="monitor-live">현재 실행 상태 미확인${stale || monitor.error ? ' · 이전 기록 표시 중' : ''}</p><div class="monitor-preview"><span>최근 요청</span><p>${escape(monitorMessageText(observation?.latestRequest) || '저장된 최신 요청을 확인하지 못했습니다.')}</p></div><div class="monitor-preview response"><span>${previous ? '이전 요청의 최종 응답' : response?.phase === 'commentary' ? '최근 진행 메시지' : '최근 응답'}</span><p>${escape(response?.text || (thread.observation === null ? '상세를 열면 대화 기록을 확인합니다.' : '저장된 응답이 아직 없습니다.'))}</p></div>${stale ? `<p class="wait-reason">조회 실패 · ${escape(thread.observation.error || '다시 확인해 주세요.')}</p>` : ''}<div class="monitor-card-footer"><small>${observation?.checkedAt ? `기록 확인 ${escape(date(observation.checkedAt))}` : '대화 기록 확인 전'}</small><div><button class="text-button" data-monitor-thread="${escape(thread.id)}">대화·활동 보기 ↗</button>${isNew ? `<button class="text-button" data-monitor-ack="${escape(thread.id)}">확인</button>` : ''}${url ? `<a class="text-button" href="${escape(url)}" target="_blank" rel="noopener noreferrer">Codex 열기</a>` : ''}</div></div></article>`;
  }).join('') || `<div class="empty monitor-empty">${monitor.busy ? '최근 대화와 활동을 확인하고 있습니다…' : !monitor.loaded ? '기록을 불러오지 못했습니다. 새로고침으로 다시 확인하세요.' : search ? '검색 조건에 맞는 작업이 없습니다.' : '이 프로젝트에는 비보관 Codex 작업이 없습니다.'}<small>관찰할 프로젝트를 바꾸거나 Codex에서 작업을 시작하세요.</small></div>`;
}
async function refreshMonitor(force = false, projectChanged = false) {
  if (intentionalShutdown || document.hidden || activeView !== 'monitor' || monitor.busy && !projectChanged) return;
  const request = ++monitor.request;
  monitor.busy = true;
  renderMonitor();
  const query = new URLSearchParams();
  if (monitor.projectId) query.set('projectId', monitor.projectId);
  if (force) query.set('refresh', '1');
  try {
    const result = await api(`/api/monitor?${query}`);
    if (request !== monitor.request) return;
    if (!result.available) throw new Error(result.error || 'Codex 기록을 확인하지 못했습니다.');
    monitor.projects = result.projects || [];
    monitor.threads = result.threads || [];
    for (const thread of monitor.threads) rememberMonitorThread(thread, thread.observation);
    monitor.loaded = true;
    monitor.checkedAt = result.checkedAt;
    monitor.error = '';
    monitor.warning = result.warning || '';
    if ($('#monitor-dialog').open) await loadMonitorDetail(monitor.detailId, force);
  } catch (error) { if (request === monitor.request) monitor.error = error.message; }
  finally {
    if (request === monitor.request) {
      monitor.busy = false;
      renderMonitor();
      if ($('#monitor-dialog').open) renderMonitorDetail();
    }
  }
}
function renderMonitorDetail() {
  const cached = monitor.cache.get(monitor.detailId);
  const thread = monitor.threads.find(item => item.id === monitor.detailId) || cached?.thread;
  const observation = cached?.observation;
  $('#monitor-detail-title').textContent = thread?.title || '작업 대화';
  $('#monitor-detail-project').textContent = thread?.projectName || 'CODEX / STORED HISTORY';
  $('#monitor-detail-status').textContent = `${monitorOutcome(observation)} · ${observation?.checkedAt ? `마지막 성공 ${date(observation.checkedAt)}` : '기록 확인 중'}`;
  const detailWarnings = [
    monitor.error ? `목록·연결 확인 실패: ${monitor.error} 마지막으로 확인한 기록을 표시합니다. 최신 기록이 아닐 수 있습니다.` : '',
    monitor.detailError ? `이 작업의 대화 조회 실패: ${monitor.detailError}${observation ? ' 이전에 확인한 대화를 표시합니다.' : ''}` : '',
    observation?.warning || '',
  ].filter(Boolean);
  $('#monitor-detail-warning').hidden = detailWarnings.length === 0;
  $('#monitor-detail-warning').textContent = detailWarnings.join(' ');
  $('#monitor-detail-refresh').disabled = monitor.detailBusy;
  $('#monitor-detail-refresh').textContent = monitor.detailBusy ? '확인 중…' : '↻ 새로고침';
  $('#monitor-detail-ack').hidden = !unreadMonitor(monitor.detailId, observation);
  const url = safeUrl(thread?.sessionUrl);
  $('#monitor-open-codex').hidden = !url;
  if (url) $('#monitor-open-codex').href = url;
  const phase = { request: '내 요청', commentary: 'Codex · 진행 메시지', final_answer: 'Codex · 최종 응답' };
  const messages = observation?.messages || [];
  const latestMessage = messages.find(message => message.id === observation?.latestRequest?.id) || messages.findLast(message => message.turnId === observation?.latestTurn?.id && message.role === 'user') || messages.find(message => message.turnId === observation?.latestTurn?.id);
  $('#monitor-latest-request').disabled = !latestMessage;
  const messageHtml = messages.map(message => `<article class="monitor-message ${message.role === 'user' ? 'from-user' : ''}"${message === latestMessage ? ' data-monitor-latest="" tabindex="-1"' : ''}><span>${escape(phase[message.phase] || 'Codex')}${message.turnId !== observation.latestTurn?.id ? ' · 이전 요청' : ''}</span><p>${escape(monitorMessageText(message))}</p></article>`).join('') || `<div class="empty">${monitor.detailBusy ? '최근 대화를 읽고 있습니다…' : '조회 범위에 저장된 대화가 없습니다.'}</div>`;
  // Avoid replacing unchanged messages while the user is reading or selecting text.
  if ($('#monitor-messages').innerHTML !== messageHtml) $('#monitor-messages').innerHTML = messageHtml;
  const activities = observation?.activity || [];
  $('#monitor-activity').innerHTML = activities.map(item => `<article class="monitor-activity-item"><div><strong>${escape(item.label || '기록된 활동')}</strong><span>${escape(({ completed: '완료로 기록됨', failed: '실패로 기록됨', inProgress: '진행 중으로 기록됨', declined: '거부로 기록됨', unknown: '상태 기록 없음', interrupted: '중단으로 기록됨' })[item.status] || item.status || '상태 기록 없음')}${Number.isInteger(item.exitCode) ? ` · 종료 코드 ${item.exitCode}` : ''}</span></div>${item.paths?.length ? `<ul>${item.paths.map(path => `<li>${escape(path)}</li>`).join('')}</ul>` : ''}</article>`).join('') || '<div class="empty">조회 범위에 표시할 활동이 없습니다.</div>';
}
async function loadMonitorDetail(id, force = false) {
  if (!id || monitor.detailBusy) return;
  monitor.detailBusy = true;
  renderMonitorDetail();
  try {
    const result = await api(`/api/monitor/threads/${encodeURIComponent(id)}${force ? '?refresh=1' : ''}`);
    if (monitor.detailId !== id) return;
    if (!result.observation?.available) throw new Error(result.observation?.error || '이 작업의 대화를 확인하지 못했습니다.');
    rememberMonitorThread(result.thread, result.observation);
    const thread = monitor.threads.find(item => item.id === id);
    if (thread) thread.observation = result.observation;
    monitor.detailError = '';
  } catch (error) { if (monitor.detailId === id) monitor.detailError = error.message; }
  finally { monitor.detailBusy = false; if (monitor.detailId === id) { renderMonitorDetail(); renderMonitor(); } }
}
async function openMonitor(id) {
  if (monitor.detailBusy) return;
  monitor.detailId = id;
  monitor.detailError = '';
  renderMonitorDetail();
  if (!$('#monitor-dialog').open) $('#monitor-dialog').showModal();
  await loadMonitorDetail(id);
}
function showOffline(intentional) {
  if (intentional) intentionalShutdown = true;
  if (!offline) {
    suspendedDialogs = $$('dialog[open]').filter(dialog => dialog.id !== 'shutdown-dialog');
    suspendedDialogs.forEach(dialog => dialog.close());
  }
  offline = true;
  clearInterval(pollTimer);
  $('#connection-status').textContent = '연결 끊김';
  $('#offline-title').textContent = intentional ? '관제실을 종료했습니다.' : '관제실 연결이 끊겼습니다.';
  $('#offline-message').textContent = intentional ? '저장한 작업은 그대로 남아 있습니다. 다음 작업을 시작할 때 다시 켜세요.' : '저장한 작업은 로컬에 남아 있습니다. 서버를 시작한 뒤 다시 연결하세요. 열린 입력은 이 탭에 유지됩니다.';
  $('#offline-error').textContent = '';
  $('#offline-panel').hidden = false;
}

// Keep forms outside polling renders so typing is never replaced by another session.
document.addEventListener('click', event => {
  const target = event.target;
  const nav = target.closest('[data-view]');
  if (nav) view(nav.dataset.view);
  const monitorThread = target.closest('[data-monitor-thread]');
  if (monitorThread) openMonitor(monitorThread.dataset.monitorThread);
  const monitorAck = target.closest('[data-monitor-ack]');
  if (monitorAck) acknowledgeMonitor(monitorAck.dataset.monitorAck);
  const work = target.closest('[data-work]');
  if (work) openWork(work.dataset.work, work.dataset.openAction);
  const close = target.closest('.close-dialog');
  if (close) closeDialog(close.closest('dialog'));
  if (target.closest('[data-new-work]')) openCreate();
  const tab = target.closest('[data-detail-tab]');
  if (tab) switchDetailTab(tab.dataset.detailTab);
  const action = target.closest('[data-action]');
  if (action) saveDetail(action.dataset.action);
  const remove = target.closest('[data-remove-check]');
  if (remove && !selected?.archived) {
    checklist = checklist.filter(item => item.id !== remove.dataset.removeCheck);
    renderChecklist(); updateDirtyLabel();
  }
  const thread = target.closest('[data-register-thread]');
  if (thread) {
    const item = threads.find(item => item.id === thread.dataset.registerThread);
    if (item) openCreate({ title: item.title || item.id, project: item.projectName || '기본 프로젝트', sessionUrl: item.sessionUrl || '', description: `원본 Codex 작업 경로: ${item.cwd || '없음'}\n\n연결한 작업의 목표와 완료 조건을 기록하세요.`, files: '' });
  }
  const project = target.closest('[data-codex-project]');
  if (project) { $('#codex-project-filter').value = $('#codex-project-filter').value === project.dataset.codexProject ? '' : project.dataset.codexProject; renderThreads(); }
  if (target.closest('[data-dispatch]')) dispatch();
});
$$('dialog').forEach(dialog => dialog.addEventListener('cancel', event => {
  event.preventDefault();
  closeDialog(dialog);
}));
$('#new-work').onclick = () => openCreate();
$('#search').oninput = renderTasks;
for (const id of ['project-filter', 'status-filter', 'priority-filter', 'archive-filter']) $(`#${id}`).onchange = renderTasks;
for (const mode of ['board', 'list']) $(`#${mode}-mode`).onclick = () => { displayMode = mode; renderTasks(); };
$('#clear-filters').onclick = () => {
  $('#search').value = '';
  for (const id of ['project-filter', 'status-filter', 'priority-filter']) $(`#${id}`).value = '';
  $('#archive-filter').value = 'active';
  renderTasks();
};
$('#create-form').elements.sessionUrl.oninput = duplicateMessage;
$('#create-form').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('[type=submit]');
  button.disabled = true;
  try {
    const work = await api('/api/works', { method: 'POST', body: JSON.stringify(formValues(form)) });
    createBaseline = JSON.stringify(formValues(form));
    $('#create-dialog').close();
    notice('새 작업을 대기열에 추가했습니다. 시작 버튼으로 담당 슬롯을 배정하세요.');
    await refresh();
    await openWork(work.id);
  } catch (error) { form.querySelector('.form-error').textContent = error.message; }
  finally { button.disabled = false; }
};
$('#detail-form').addEventListener('input', event => {
  const id = event.target.dataset.checkText;
  if (id) {
    const item = checklist.find(check => check.id === id);
    if (item) item.text = event.target.value;
  }
  if (event.target.name === 'sessionUrl') setSessionLink(event.target.value);
  updateDirtyLabel();
});
$('#checklist-items').addEventListener('change', event => {
  const id = event.target.dataset.checkId;
  if (!id) return;
  const item = checklist.find(check => check.id === id);
  if (item) item.done = event.target.checked;
  renderChecklist(); updateDirtyLabel();
});
$('#detail-form').onsubmit = event => { event.preventDefault(); saveDetail(); };
$('#add-checklist').onclick = addChecklist;
$('#checklist-input').onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); addChecklist(); } };
let dispatchBusy = false;
async function dispatch() {
  if (dispatchBusy) return;
  dispatchBusy = true;
  $$('[data-dispatch]').forEach(button => { button.disabled = true; });
  try {
    await api('/api/dispatch', { method: 'POST', body: '{}' });
    await refresh();
    notice('대기 작업을 우선순위에 따라 배정했습니다. 경로 충돌·슬롯 부족은 대기 상태로 남습니다. AI 세션은 직접 실행하세요.');
  } catch (error) { notice(error.message, true); }
  finally { dispatchBusy = false; $$('[data-dispatch]').forEach(button => { button.disabled = false; }); }
}
$('#resume').onclick = async () => {
  if (detailDirty()) {
    if (!confirm('최신 입력을 저장한 뒤 재개 프롬프트를 만들까요?')) return;
    if (!await saveDetail()) return;
  }
  const button = $('#resume');
  button.disabled = true;
  try {
    const result = await api(`/api/works/${encodeURIComponent(selected.id)}/resume`);
    $('#resume-text').value = result.text;
    $('#resume-label').hidden = false;
    try {
      await navigator.clipboard.writeText(result.text);
      $('#resume-message').textContent = '클립보드에 복사했습니다. 새 세션에 붙여 넣으세요.';
    } catch {
      $('#resume-text').focus(); $('#resume-text').select();
      $('#resume-message').textContent = '자동 복사를 사용할 수 없습니다. 선택된 내용을 직접 복사하세요.';
    }
  } catch (error) { $('#detail-form .form-error').textContent = error.message; }
  finally { button.disabled = false; }
};
$('#discover').onclick = () => discover(true);
$('#codex-search').oninput = renderThreads;
$('#codex-project-filter').onchange = renderThreads;
$('#monitor-refresh').onclick = () => refreshMonitor(true);
$('#monitor-search').oninput = renderMonitor;
$('#monitor-project').onchange = event => {
  monitor.projectId = event.target.value;
  monitor.threads = [];
  monitor.loaded = false;
  monitor.checkedAt = null;
  monitor.error = '';
  monitor.warning = '';
  persistMonitorPreferences();
  refreshMonitor(false, true);
};
$('#monitor-ack-all').onclick = () => acknowledgeMonitor();
$('#monitor-detail-ack').onclick = () => acknowledgeMonitor(monitor.detailId);
$('#monitor-detail-refresh').onclick = () => loadMonitorDetail(monitor.detailId, true);
$('#monitor-latest-request').onclick = () => {
  const message = $('[data-monitor-latest]');
  if (!message) return;
  message.focus({ preventScroll: true });
  message.scrollIntoView({ block: 'start', behavior: 'auto' });
};
$('#shutdown-open').onclick = () => $('#shutdown-dialog').showModal();
$('#shutdown-confirm').onclick = async () => {
  const button = $('#shutdown-confirm');
  button.disabled = true;
  try {
    const runtime = await api('/api/runtime');
    await api('/api/shutdown', { method: 'POST', body: JSON.stringify({ token: runtime.shutdownToken }) });
    $('#shutdown-dialog').close();
    showOffline(true);
  } catch (error) { $('#shutdown-dialog .form-error').textContent = error.message; }
  finally { button.disabled = false; }
};
$('#reconnect').onclick = async () => {
  $('#reconnect').disabled = true;
  intentionalShutdown = false;
  await refresh({ reconnect: true });
  if (!offline) { discover(true); refreshMonitor(true); }
  $('#reconnect').disabled = false;
};
window.addEventListener('beforeunload', event => {
  const hasDialog = id => $(`#${id}`).open || suspendedDialogs.some(dialog => dialog.id === id);
  if (hasDialog('detail-dialog') && detailDirty() || hasDialog('create-dialog') && createDirty()) {
    event.preventDefault();
    event.returnValue = '';
  }
});
view('monitor');
refresh().then(connected => { if (connected) discover(); });
startPolling();
setInterval(() => discover(), 45000);
setInterval(() => refreshMonitor(), 30000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    refreshMonitor();
    if (!discovery.checkedAt || Date.now() - new Date(discovery.checkedAt).valueOf() > 45000) discover();
  }
});
window.addEventListener('storage', event => {
  if (event.key !== monitorStorageKey) return;
  monitorPreferences.records = readMonitorPreferences().records;
  renderMonitor();
  if ($('#monitor-dialog').open) renderMonitorDetail();
});
