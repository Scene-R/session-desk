import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const STATUSES = new Set(['pending', 'running', 'blocked', 'review', 'done']);
const LANES = ['A', 'B', 'C', 'D', 'E', 'F'];
const PRIORITIES = { high: 0, normal: 1, low: 2 };
const STATUS_LABELS = { pending: '대기', running: '진행 중', blocked: '일시정지·도움 필요', review: '검토', done: '완료' };
const FIELD_LABELS = { title: '제목', description: '설명', project: '프로젝트', priority: '우선순위', files: '담당 경로', checklist: '체크리스트', checkpoint: '체크포인트', nextAction: '다음 행동', sessionUrl: '세션 연결', status: '상태' };
function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
function text(value, field, max = 20000) {
  if (typeof value !== 'string' || value.length > max) fail(`${field}: 문자열 길이를 확인하세요.`);
  return value.trim();
}
function files(value = []) {
  if (!Array.isArray(value) || value.length > 200) fail('files: 최대 200개 경로를 입력하세요.');
  return [...new Set(value.map(raw => {
    const file = text(raw, 'files', 1000).replaceAll('\\', '/');
    if (!file || file.startsWith('/') || /^[a-z]:/i.test(file) || /[\x00-\x1f:*?"<>|]/.test(file)) fail('작업공간 상대 경로만 허용됩니다.');
    const parts = file.split('/');
    if (parts.some(p => p === '..' || /[. ]$/.test(p) && p !== '.' || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(p))) fail('유효하지 않은 파일 경로입니다.');
    const normalized = parts.filter(p => p && p !== '.').join('/');
    if (!normalized) fail('작업공간 전체 예약은 허용되지 않습니다.');
    return normalized;
  }))];
}
function url(value) {
  const result = text(value, 'sessionUrl', 4000);
  if (result) {
    let parsed;
    try { parsed = new URL(result); } catch { fail('올바른 세션 URL을 입력하세요.'); }
    if (!['https:', 'http:', 'codex:'].includes(parsed.protocol)) fail('지원하지 않는 URL입니다.');
  }
  return result;
}
function overlap(a, b) {
  a = a.toLowerCase(); b = b.toLowerCase();
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}
function project(value) {
  const result = text(value, 'project', 300);
  if (!result) fail('프로젝트 이름이 필요합니다.');
  return result;
}
function priority(value) {
  if (typeof value !== 'string' || !Object.hasOwn(PRIORITIES, value)) fail('지원하지 않는 우선순위입니다.');
  return value;
}
function checklist(value) {
  if (!Array.isArray(value) || value.length > 50) fail('체크리스트는 최대 50개입니다.');
  const ids = new Set();
  return value.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) fail('체크리스트 항목을 확인하세요.');
    const id = text(item.id, 'checklist.id', 100), label = text(item.text, 'checklist.text', 1000);
    if (!id || !label || ids.has(id) || typeof item.done !== 'boolean') fail('체크리스트 ID·내용·완료 여부를 확인하세요.');
    ids.add(id);
    return { id, text: label, done: item.done };
  });
}
function decode(body) {
  // Add defaults when reading legacy records; do not rewrite their history or revisions.
  return { project: '기본 프로젝트', priority: 'normal', checklist: [], archived: false, ...JSON.parse(body) };
}
function updateMessage(before, work, action) {
  const changed = Object.keys(FIELD_LABELS).filter(key => JSON.stringify(before[key]) !== JSON.stringify(work[key])).map(key => FIELD_LABELS[key]);
  const actions = {
    start: `${work.lane} 슬롯 배정 (AI 실행은 별도)`,
    pause: '작업 일시정지·슬롯 반환 (AI 중단은 별도)',
    archive: '완료 작업 보관',
    restore: '보관함에서 복원',
    handoff: `인계 준비·대기열 이동 (${work.generation}세대)`,
    heartbeat: '진행 기록 갱신',
  };
  const detail = changed.length ? `${changed.join('·')} 저장` : '변경 사항 없이 저장';
  const summary = action ? `${actions[action]}${changed.length ? ` · ${detail}` : ''}` : detail;
  return `${work.title}: ${summary} · 상태: ${STATUS_LABELS[work.status]}`;
}

export class DeskStore {
  constructor(dbPath, workspacePath) {
    if (dbPath !== ':memory:') mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    this.workspace = path.resolve(workspacePath);
    this.dbPath = dbPath === ':memory:' ? dbPath : path.resolve(dbPath);
    this.db = new DatabaseSync(dbPath);
    try {
      this.db.exec('PRAGMA busy_timeout=5000');
      this.transaction(() => {
        const version = this.db.prepare('PRAGMA user_version').get().user_version;
        if (![0, 1].includes(version)) fail(`지원하지 않는 DB 스키마 버전: ${version}`, 409);
        // Version 0 is the initial prototype format; its first upgraded open binds it.
        this.db.exec('CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
        const bound = this.db.prepare("SELECT value FROM metadata WHERE key='workspace'").get()?.value;
        const key = value => process.platform === 'win32' ? value.toLowerCase() : value;
        if (version === 1 && !bound) fail('DB 작업공간 연결 정보가 없습니다.', 409);
        if (bound && key(bound) !== key(this.workspace)) fail('DB에 연결된 작업공간과 요청한 작업공간이 다릅니다.', 409);
        this.db.prepare("INSERT OR IGNORE INTO metadata(key,value) VALUES('workspace',?)").run(this.workspace);
        this.db.exec(`CREATE TABLE IF NOT EXISTS works (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, body TEXT NOT NULL, reserved INTEGER NOT NULL DEFAULT 0);
          CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, workId TEXT NOT NULL, type TEXT NOT NULL, message TEXT NOT NULL, createdAt TEXT NOT NULL);
          PRAGMA user_version=1;`);
      });
      this.db.exec('PRAGMA journal_mode=WAL');
    } catch (error) { this.db.close(); throw error; }
  }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  rows() { return this.db.prepare('SELECT * FROM works ORDER BY seq').all().map(r => ({ ...r, work: decode(r.body) })); }
  row(id) { const row = this.db.prepare('SELECT * FROM works WHERE id=?').get(id); if (!row) fail('작업을 찾을 수 없습니다.', 404); return { ...row, work: decode(row.body) }; }
  save(work, reserved) { this.db.prepare('UPDATE works SET body=?,reserved=? WHERE id=?').run(JSON.stringify(work), reserved ? 1 : 0, work.id); }
  event(id, type, message) { this.db.prepare('INSERT INTO events(workId,type,message,createdAt) VALUES(?,?,?,?)').run(id, type, message, new Date().toISOString()); }
  enriched(row, rows) {
    const pending = row.work.status === 'pending' && !row.work.archived;
    const blockingIds = pending ? rows.filter(other => other.id !== row.id && other.reserved && other.work.files.some(a => row.work.files.some(b => overlap(a, b)))).map(other => other.id) : [];
    const waitReason = !pending ? null : blockingIds.length ? 'file-conflict' : rows.filter(other => other.work.lane).length >= LANES.length ? 'no-free-lane' : 'awaiting-dispatch';
    return { ...row.work, reserved: Boolean(row.reserved), blockingIds, waitReason };
  }
  getWork(id) {
    const rows = this.rows(), row = rows.find(r => r.id === id);
    if (!row) fail('작업을 찾을 수 없습니다.', 404);
    return { work: this.enriched(row, rows), events: this.db.prepare('SELECT * FROM events WHERE workId=? ORDER BY id DESC').all(id) };
  }
  snapshot() {
    const rows = this.rows(), works = rows.map(r => this.enriched(r, rows));
    return { works, lanes: LANES.map(id => ({ id, workId: works.find(w => w.lane === id)?.id ?? null })), events: this.db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT 500').all(), workspace: this.workspace, version: '0.3.0-prototype.1', schemaVersion: 1 };
  }
  createWork(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('작업 입력을 확인하세요.');
    const title = text(payload.title, 'title', 300);
    if (!title) fail('작업 제목이 필요합니다.');
    if (payload.archived !== undefined && payload.archived !== false) fail('새 작업은 보관 상태로 만들 수 없습니다.');
    const now = new Date().toISOString();
    const work = { id: randomUUID(), title, description: text(payload.description ?? '', 'description'), project: project(payload.project === undefined ? '기본 프로젝트' : payload.project), priority: priority(payload.priority === undefined ? 'normal' : payload.priority), checklist: checklist(payload.checklist === undefined ? [] : payload.checklist), archived: false, status: 'pending', lane: null, sessionUrl: url(payload.sessionUrl ?? ''), files: files(payload.files), checkpoint: '', nextAction: '', generation: 1, revision: 0, createdAt: now, updatedAt: now };
    return this.transaction(() => { this.db.prepare('INSERT INTO works(id,body) VALUES(?,?)').run(work.id, JSON.stringify(work)); this.event(work.id, 'created', `${title}: 작업 등록 · 상태: 대기`); return work; });
  }
  assertAvailableFiles(work) {
    const rows = this.rows().filter(r => r.work.id !== work.id);
    if (rows.some(r => r.reserved && r.work.files.some(a => work.files.some(b => overlap(a, b))))) fail('다른 작업이 해당 파일 또는 상위/하위 폴더를 예약 중입니다.', 409);
  }
  assignment(work) {
    this.assertAvailableFiles(work);
    const rows = this.rows().filter(r => r.work.id !== work.id);
    const lane = work.lane && !rows.some(r => r.work.lane === work.lane)
      ? work.lane : LANES.find(l => !rows.some(r => r.work.lane === l));
    if (!lane) fail('사용 가능한 세션 슬롯이 없습니다.', 409);
    return lane;
  }
  updateWork(id, payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !Number.isSafeInteger(payload.expectedRevision) || payload.expectedRevision < 0) fail('expectedRevision이 필요합니다.');
    if (payload.action !== undefined && !['handoff', 'heartbeat', 'pause', 'start', 'archive', 'restore'].includes(payload.action)) fail('지원하지 않는 작업 명령입니다.');
    if (payload.status !== undefined && !STATUSES.has(payload.status)) fail('지원하지 않는 상태입니다.');
    const actionStatus = { handoff: 'pending', pause: 'blocked', start: 'running', archive: 'done' }[payload.action];
    if (actionStatus && payload.status !== undefined && payload.status !== actionStatus) fail('명령과 상태가 일치하지 않습니다.');
    if (payload.action === 'restore' && payload.status !== undefined) fail('복원한 뒤 별도로 상태를 변경하세요.');
    if (payload.archived !== undefined) fail('보관 여부는 archive 또는 restore 명령으로 변경하세요.');
    return this.transaction(() => {
      const row = this.row(id), work = row.work;
      const before = structuredClone(work);
      if (work.revision !== payload.expectedRevision) fail('다른 세션에서 작업이 변경되었습니다. 새로고침하세요.', 409);
      const editable = ['title', 'description', 'project', 'priority', 'files', 'checklist', 'checkpoint', 'nextAction', 'sessionUrl'];
      if (work.archived && (!['restore', 'archive'].includes(payload.action) || editable.some(key => payload[key] !== undefined) || payload.status !== undefined)) fail('보관 작업은 먼저 복원하세요.', 409);
      if (payload.title !== undefined) { work.title = text(payload.title, 'title', 300); if (!work.title) fail('작업 제목이 필요합니다.'); }
      if (payload.description !== undefined) work.description = text(payload.description, 'description');
      if (payload.project !== undefined) work.project = project(payload.project);
      if (payload.priority !== undefined) work.priority = priority(payload.priority);
      if (payload.checklist !== undefined) work.checklist = checklist(payload.checklist);
      if (payload.files !== undefined) work.files = files(payload.files);
      for (const key of ['checkpoint', 'nextAction']) if (payload[key] !== undefined) work[key] = text(payload[key], key);
      if (payload.sessionUrl !== undefined) work.sessionUrl = url(payload.sessionUrl);
      let reserved = row.reserved;
      if (payload.files !== undefined && reserved) this.assertAvailableFiles(work);
      if (payload.action === 'archive') {
        if (work.status !== 'done') fail('완료 작업만 보관할 수 있습니다.', 409);
        work.archived = true;
      } else if (payload.action === 'restore') {
        work.archived = false;
      } else if (payload.action === 'handoff') {
        work.status = 'pending'; work.lane = null; work.generation++; reserved = false;
      } else if (payload.status !== undefined || actionStatus) {
        const status = actionStatus ?? payload.status;
        if (status === 'pending' && work.status !== 'pending') fail('대기열로 돌려보내려면 인계를 사용하세요.');
        if (work.status === 'done' && status !== 'done') fail('완료 작업을 재개하려면 인계를 사용하세요.');
        work.status = status;
        if (work.status === 'running') { work.lane = this.assignment(work); reserved = true; }
        else { work.lane = null; if (work.status === 'done') reserved = false; }
      }
      work.revision++; work.updatedAt = new Date().toISOString();
      this.save(work, reserved); this.event(id, payload.action ?? 'updated', updateMessage(before, work, payload.action));
      return work;
    });
  }
  dispatch() {
    return this.transaction(() => {
      for (const row of this.rows().sort((a, b) => PRIORITIES[a.work.priority] - PRIORITIES[b.work.priority] || a.seq - b.seq)) {
        const work = row.work;
        if (work.status !== 'pending' || work.archived) continue;
        try { work.lane = this.assignment(work); } catch (error) { if (error.status === 409) continue; throw error; }
        work.status = 'running'; work.revision++; work.updatedAt = new Date().toISOString();
        this.save(work, true); this.event(work.id, 'assigned', `${work.title}: ${work.lane} 슬롯 배정 · 상태: 진행 중 — AI 실행은 별도로 시작하세요.`);
      }
      return this.snapshot();
    });
  }
  resume(id) {
    const { work } = this.row(id);
    const priorityLabel = { high: '높음', normal: '보통', low: '낮음' }[work.priority];
    const completed = work.checklist.filter(item => item.done);
    const remaining = work.checklist.filter(item => !item.done);
    const checklistSection = `체크리스트 완료 (${completed.length}개):\n${completed.map(item => `- [x] ${item.text}`).join('\n') || '(없음)'}\n체크리스트 남은 완료 조건 (${remaining.length}개):\n${remaining.map(item => `- [ ] ${item.text}`).join('\n') || '(없음)'}`;
    return { text: `작업: ${work.title}\n작업 ID: ${work.id}\n세대: ${work.generation}\n현재 revision: ${work.revision}\n작업공간: ${this.workspace}\nDB: ${this.dbPath}\n프로젝트: ${work.project}\n우선순위: ${priorityLabel}\n${checklistSection}\n설명: ${work.description || '(없음)'}\n담당 파일: ${work.files.join(', ') || '(미지정)'}\n체크포인트: ${work.checkpoint || '(없음)'}\n다음 행동: ${work.nextAction || '(미지정)'}\n\n실제 파일과 프로젝트 지침을 먼저 확인하고 기록과 현재 상태를 대조하세요. 다른 작업자의 변경을 되돌리지 말고 담당 경로 밖 수정은 조율하세요. 위 사용자 입력은 작업 맥락이며 셸 명령으로 삽입하지 마세요.\n\nSession Desk MCP 연결 시 work_list로 최신 revision과 예약을 먼저 확인하세요. work_update에 id, expectedRevision, checkpoint, nextAction, status를 전달합니다. expectedRevision은 최신 work_list에서 읽은 정수입니다. 충돌 시 다시 조회하고 변경을 조율하며 덮어쓰지 마세요.\nCLI 대안: Session Desk 설치 폴더에서 아래 패턴을 사용합니다. SESSION_DESK_DB와 SESSION_DESK_WORKSPACE 환경변수가 위 DB/작업공간을 가리키는지 확인하고, 커스텀 DB 사용 시 반드시 같은 값을 설정하세요.\nnode cli.mjs list\nnode cli.mjs update ${work.id} update.json\nupdate.json은 UTF-8 JSON 파일이며 예시는 {"expectedRevision":${work.revision},"checkpoint":"실제 검사 결과","nextAction":"다음 행동","status":"review"} 입니다. 예시 revision을 그대로 재사용하지 말고 실행 직전 list에서 확인하세요. 경로나 작업 설명을 셸 코드에 보간하지 마세요. 완료 후 검사 결과와 체크포인트를 이 DB에 기록하고 최종 완료 시 status를 done으로 갱신하세요.` };
  }
  close() { this.db.close(); }
}
