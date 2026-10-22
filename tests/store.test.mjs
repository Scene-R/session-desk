import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DeskStore } from '../store.mjs';
import { DatabaseSync } from 'node:sqlite';

test('durable checkpoints, revision protection, reservations, handoff and FIFO', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'desk-store-'));
  let store = new DeskStore(path.join(dir, 'desk.sqlite'), dir);
  try {
    const first = store.createWork({ title: 'First', files: ['src/Core'] });
    const conflict = store.createWork({ title: 'Conflict', files: ['SRC/core/file.js'] });
    const independent = store.createWork({ title: 'Independent', files: ['src/core-other'] });
    let state = store.dispatch();
    assert.equal(state.works[0].lane, 'A'); assert.equal(state.works[1].status, 'pending'); assert.equal(state.works[2].lane, 'B');
    assert.equal(state.works[0].reserved, true);
    assert.deepEqual(state.works[1].blockingIds, [first.id]);
    assert.equal(state.works[1].waitReason, 'file-conflict');
    let current = store.updateWork(first.id, { expectedRevision: 1, status: 'blocked', checkpoint: 'saved', nextAction: 'continue' });
    assert.equal(current.lane, null);
    assert.throws(() => store.updateWork(first.id, { expectedRevision: 1, status: 'done' }), { status: 409 });
    assert.throws(() => store.updateWork(conflict.id, { expectedRevision: 0, status: 'running' }), { status: 409 });
    assert.equal(store.dispatch().works[1].status, 'pending');
    assert.equal(store.snapshot().works[0].reserved, true);
    store.close(); store = new DeskStore(path.join(dir, 'desk.sqlite'), dir);
    assert.equal(store.snapshot().works[0].checkpoint, 'saved');
    assert.equal(store.dispatch().works[1].status, 'pending');
    current = store.updateWork(first.id, { expectedRevision: 2, status: 'review' });
    assert.equal(store.dispatch().works[1].status, 'pending');
    current = store.updateWork(first.id, { expectedRevision: 3, action: 'handoff' });
    assert.equal(current.generation, 2); assert.equal(current.checkpoint, 'saved');
    assert.equal(store.snapshot().works[0].reserved, false);
    assert.equal(store.resume(first.id).text.includes('continue'), true);
    assert.ok(store.resume(first.id).text.includes(`node cli.mjs update ${first.id} update.json`));
    assert.ok(store.resume(first.id).text.includes('work_list'));
    assert.ok(store.resume(first.id).text.includes('expectedRevision'));
    // Earlier FIFO task reacquires the lane when both are pending.
    state = store.dispatch(); assert.equal(state.works[0].status, 'running');
    store.updateWork(first.id, { expectedRevision: 5, status: 'done' });
    state = store.dispatch(); assert.equal(state.works[1].status, 'running');
    assert.equal(state.works.find(w => w.id === independent.id).lane, 'B');
    assert.equal(store.snapshot().events[0].type, 'assigned');
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('six lanes, invalid paths, validation, and heartbeat', () => {
  const store = new DeskStore(':memory:', process.cwd());
  try {
    for (const file of ['../secret', 'a/../b', '/etc/file', 'C:\\file', 'C:file', '\\\\server\\file', '.', 'a/NUL.txt', 'a./b', 'a\u0000b']) {
      assert.throws(() => store.createWork({ title: 'bad', files: [file] }), { status: 400 }, file);
    }
    assert.throws(() => store.createWork({ title: ' ', files: [] }), { status: 400 });
    assert.throws(() => store.createWork({ title: 'bad', sessionUrl: 'javascript:alert(1)' }), { status: 400 });
    const first = store.createWork({ title: '0', files: ['./src//file.js'] });
    assert.deepEqual(first.files, ['src/file.js']);
    for (let i = 1; i < 8; i++) store.createWork({ title: String(i) });
    let state = store.dispatch();
    assert.deepEqual(state.works.map(w => w.lane), ['A', 'B', 'C', 'D', 'E', 'F', null, null]);
    assert.equal(state.works[6].waitReason, 'no-free-lane');
    assert.throws(() => store.updateWork(first.id, { expectedRevision: 1, status: 'invalid' }), { status: 400 });
    assert.throws(() => store.updateWork(first.id, { status: 'done' }), { status: 400 });
    store.updateWork(first.id, { expectedRevision: 1, action: 'heartbeat' });
    assert.equal(store.snapshot().events[0].type, 'heartbeat');
    store.updateWork(first.id, { expectedRevision: 2, status: 'done' });
    state = store.dispatch(); assert.equal(state.works[6].lane, 'A'); assert.equal(state.works[7].status, 'pending');
    assert.throws(() => store.resume('missing'), { status: 404 });
  } finally { store.close(); }
});

test('schema version and workspace binding survive reopen and reject mismatches', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'desk-schema-'));
  const dbPath = path.join(dir, 'desk.sqlite');
  const store = new DeskStore(dbPath, dir);
  store.createWork({ title: 'Preserved' });
  assert.equal(store.snapshot().schemaVersion, 1);
  store.close();
  try {
    assert.throws(() => new DeskStore(dbPath, path.join(dir, 'other')), { status: 409 });
    const reopened = new DeskStore(dbPath, dir);
    assert.equal(reopened.snapshot().works[0].title, 'Preserved');
    reopened.close();
    const db = new DatabaseSync(dbPath);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1);
    assert.equal(db.prepare("SELECT value FROM metadata WHERE key='workspace'").get().value, path.resolve(dir));
    db.exec('PRAGMA user_version=999'); db.close();
    assert.throws(() => new DeskStore(dbPath, dir), { status: 409 });
    const untouched = new DatabaseSync(dbPath);
    assert.equal(untouched.prepare('PRAGMA user_version').get().user_version, 999);
    untouched.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('invalid patch rolls back checkpoint, revision and event history', () => {
  const store = new DeskStore(':memory:', process.cwd());
  try {
    const first = store.createWork({ title: 'First', files: ['shared'] });
    const second = store.createWork({ title: 'Second', files: ['shared/sub'] });
    store.updateWork(first.id, { expectedRevision: 0, status: 'running' });
    store.updateWork(second.id, { expectedRevision: 0, checkpoint: 'original' });
    const before = store.snapshot();
    assert.throws(() => store.updateWork(second.id, { expectedRevision: 1, checkpoint: 'must rollback', status: 'running' }), { status: 409 });
    assert.deepEqual(store.snapshot(), before);
    assert.throws(() => store.updateWork(second.id, { expectedRevision: 1, checkpoint: 'must rollback', nextAction: 5 }), { status: 400 });
    assert.deepEqual(store.snapshot(), before);
  } finally { store.close(); }
});

test('two connections serialize revisions and competing reservations', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'desk-concurrent-'));
  const a = new DeskStore(path.join(dir, 'desk.sqlite'), dir);
  const b = new DeskStore(path.join(dir, 'desk.sqlite'), dir);
  try {
    const work = a.createWork({ title: 'Shared', files: ['source'] });
    const other = b.createWork({ title: 'Contender', files: ['SOURCE/child'] });
    a.updateWork(work.id, { expectedRevision: 0, status: 'running' });
    assert.throws(() => b.updateWork(work.id, { expectedRevision: 0, checkpoint: 'stale write' }), { status: 409 });
    assert.throws(() => b.updateWork(other.id, { expectedRevision: 0, status: 'running' }), { status: 409 });
    assert.equal(b.snapshot().works[0].checkpoint, '');
    assert.equal(b.snapshot().works[1].revision, 0);
  } finally { a.close(); b.close(); rmSync(dir, { recursive: true, force: true }); }
});
