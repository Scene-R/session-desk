import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DeskStore } from '../store.mjs';

test('legacy v1 rows acquire defaults without rewriting revisions or schema', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'desk-v2-'));
  const dbPath = path.join(dir, 'legacy.sqlite');
  let store = new DeskStore(dbPath, dir);
  try {
    const work = store.createWork({ title: 'Legacy', files: ['legacy'] });
    store.updateWork(work.id, { expectedRevision: 0, checkpoint: 'keep this', status: 'running' });
    store.close();
    const db = new DatabaseSync(dbPath);
    const legacy = JSON.parse(db.prepare('SELECT body FROM works WHERE id=?').get(work.id).body);
    for (const key of ['project', 'priority', 'checklist', 'archived']) delete legacy[key];
    const body = JSON.stringify(legacy);
    db.prepare('UPDATE works SET body=? WHERE id=?').run(body, work.id);
    db.close();
    store = new DeskStore(dbPath, dir);
    const restored = store.getWork(work.id);
    assert.equal(restored.work.project, '기본 프로젝트');
    assert.equal(restored.work.priority, 'normal');
    assert.equal(restored.work.archived, false);
    assert.deepEqual(restored.work.checklist, []);
    assert.equal(restored.work.revision, 1);
    assert.equal(restored.work.checkpoint, 'keep this');
    assert.equal(restored.work.reserved, true);
    assert.equal(restored.events.length, 2);
    assert.equal(store.db.prepare('SELECT body FROM works WHERE id=?').get(work.id).body, body);
    assert.equal(store.snapshot().schemaVersion, 1);
    store.updateWork(work.id, { expectedRevision: 1, priority: 'high', action: 'pause' });
    store.close();
    store = new DeskStore(dbPath, dir);
    assert.equal(store.getWork(work.id).work.priority, 'high');
    assert.equal(store.getWork(work.id).work.status, 'blocked');
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('editable fields persist and reserved path conflicts atomically roll back entire patch', () => {
  const store = new DeskStore(':memory:', process.cwd());
  try {
    const first = store.createWork({ title: 'First', files: ['first'] });
    const second = store.createWork({ title: 'Second', files: ['second'] });
    store.dispatch();
    store.updateWork(first.id, { expectedRevision: 1, action: 'pause' });
    const before = store.snapshot();
    assert.throws(() => store.updateWork(first.id, {
      expectedRevision: 2, title: 'must roll back', files: ['SECOND/child'],
      project: 'new project', priority: 'high', checklist: [{ id: 'one', text: 'new', done: true }],
      checkpoint: 'must roll back',
    }), { status: 409 });
    assert.deepEqual(store.snapshot(), before);
    const edited = store.updateWork(first.id, {
      expectedRevision: 2, title: 'Edited', description: 'Details', files: ['renamed/file'],
      project: 'My project', priority: 'low', checklist: [{ id: 'one', text: 'Verified', done: true }],
    });
    assert.equal(edited.title, 'Edited');
    assert.equal(edited.description, 'Details');
    assert.deepEqual(edited.checklist, [{ id: 'one', text: 'Verified', done: true }]);
    assert.equal(store.getWork(first.id).work.reserved, true);
    const reuse = store.createWork({ title: 'Old path now available', files: ['first/sub'] });
    store.updateWork(reuse.id, { expectedRevision: 0, action: 'start' });
    store.updateWork(first.id, { expectedRevision: 3, action: 'start' });
    assert.equal(store.getWork(first.id).work.status, 'running');
    assert.equal(store.getWork(second.id).work.status, 'running');
  } finally { store.close(); }
});

test('priority dispatch preserves FIFO ties and skips conflicts while pause retains reservations', () => {
  const store = new DeskStore(':memory:', process.cwd());
  try {
    const low = store.createWork({ title: 'Low', priority: 'low' });
    const normal = store.createWork({ title: 'Normal' });
    const firstHigh = store.createWork({ title: 'High first', priority: 'high', files: ['shared'] });
    const conflict = store.createWork({ title: 'High conflict', priority: 'high', files: ['shared/child'] });
    const nextHigh = store.createWork({ title: 'High next', priority: 'high' });
    store.dispatch();
    assert.equal(store.getWork(firstHigh.id).work.lane, 'A');
    assert.equal(store.getWork(nextHigh.id).work.lane, 'B');
    assert.equal(store.getWork(normal.id).work.lane, 'C');
    assert.equal(store.getWork(low.id).work.lane, 'D');
    assert.deepEqual(store.getWork(conflict.id).work.blockingIds, [firstHigh.id]);
    store.updateWork(firstHigh.id, { expectedRevision: 1, action: 'pause' });
    assert.equal(store.getWork(firstHigh.id).work.lane, null);
    assert.equal(store.getWork(firstHigh.id).work.reserved, true);
    store.dispatch();
    assert.equal(store.getWork(conflict.id).work.status, 'pending');
  } finally { store.close(); }
});

test('archive protects completed work until explicit restore and history exceeds global window', () => {
  const store = new DeskStore(':memory:', process.cwd());
  try {
    const work = store.createWork({ title: 'History', files: ['owned'] });
    assert.throws(() => store.updateWork(work.id, { expectedRevision: 0, action: 'archive' }), { status: 409 });
    store.updateWork(work.id, { expectedRevision: 0, action: 'start' });
    store.updateWork(work.id, { expectedRevision: 1, status: 'done' });
    store.updateWork(work.id, { expectedRevision: 2, action: 'archive' });
    const before = store.snapshot();
    for (const patch of [
      { title: 'forbidden' }, { action: 'start' }, { action: 'handoff' }, { action: 'heartbeat' },
      { action: 'restore', checkpoint: 'forbidden' }, { status: 'done' },
    ]) {
      assert.throws(() => store.updateWork(work.id, { expectedRevision: 3, ...patch }), { status: 409 });
      assert.deepEqual(store.snapshot(), before);
    }
    store.dispatch();
    assert.equal(store.getWork(work.id).work.archived, true);
    assert.equal(store.getWork(work.id).work.reserved, false);
    assert.equal(store.getWork(work.id).work.lane, null);
    store.updateWork(work.id, { expectedRevision: 3, action: 'archive' });
    store.updateWork(work.id, { expectedRevision: 4, action: 'restore' });
    store.updateWork(work.id, { expectedRevision: 5, action: 'restore' });
    assert.throws(() => store.updateWork(work.id, { expectedRevision: 6, action: 'start' }), /인계/);
    store.updateWork(work.id, { expectedRevision: 6, action: 'handoff' });
    for (let i = 0; i < 510; i++) store.updateWork(work.id, { expectedRevision: i + 7, action: 'heartbeat' });
    const other = store.createWork({ title: 'Other work' });
    assert.equal(store.snapshot().events.length, 500);
    const { events } = store.getWork(work.id);
    assert.equal(events.length, 518);
    assert.ok(events.every(event => event.workId === work.id));
    assert.equal(events.at(-1).type, 'created');
    assert.ok(events.every((event, i) => i === 0 || events[i - 1].id > event.id));
    assert.equal(store.getWork(other.id).events.length, 1);
    assert.throws(() => store.getWork('missing'), { status: 404 });
  } finally { store.close(); }
});

test('invalid additive fields and contradictory actions reject without partial writes', () => {
  const store = new DeskStore(':memory:', process.cwd());
  try {
    const invalidFields = [
      { project: '' }, { project: null }, { priority: 'urgent' }, { priority: '__proto__' },
      { checklist: null }, { checklist: [{ id: 'a', text: 'A', done: 1 }] },
      { checklist: [{ id: 'a', text: 'A', done: false }, { id: ' a ', text: 'B', done: true }] },
      { checklist: [{ id: '', text: 'A', done: false }] },
      { checklist: [{ id: 'a', text: ' ', done: false }] },
      { checklist: Array.from({ length: 51 }, (_, i) => ({ id: String(i), text: 'A', done: false })) },
      { archived: true },
    ];
    for (const fields of invalidFields) assert.throws(() => store.createWork({ title: 'Invalid', ...fields }), { status: 400 });
    assert.equal(store.snapshot().works.length, 0);
    const work = store.createWork({ title: 'Valid' });
    const before = store.snapshot();
    for (const fields of [...invalidFields, { title: '' }, { action: 'pause', status: 'done' }, { action: 'start', status: 'blocked' }, { action: 'restore', status: 'running' }]) {
      assert.throws(() => store.updateWork(work.id, { expectedRevision: 0, checkpoint: 'rollback', ...fields }), { status: 400 });
      assert.deepEqual(store.snapshot(), before);
    }
  } finally { store.close(); }
});
