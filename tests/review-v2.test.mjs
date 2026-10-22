import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createDeskServer } from '../server.mjs';
import net from 'node:net';

const exec = promisify(execFile);
const manager = fileURLToPath(new URL('../manager.mjs', import.meta.url));

test('launcher rejects same installation bound to a different requested database or workspace', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-review-'));
  const { server } = createDeskServer({ dbPath: join(dir, 'first.sqlite'), workspace: dir });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    for (const binding of [
      { SESSION_DESK_DB: join(dir, 'second.sqlite'), SESSION_DESK_WORKSPACE: dir },
      { SESSION_DESK_DB: join(dir, 'first.sqlite'), SESSION_DESK_WORKSPACE: join(dir, 'second-workspace') },
    ]) {
      const env = { ...process.env, SESSION_DESK_PORT: String(server.address().port), ...binding };
      await assert.rejects(exec(process.execPath, [manager, 'start'], { env, windowsHide: true, timeout: 5000 }));
      await assert.rejects(exec(process.execPath, [manager, 'stop'], { env, windowsHide: true, timeout: 5000 }));
      assert.equal(server.listening, true);
    }
  } finally {
    if (server.listening) await new Promise(resolve => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('simultaneous launcher starts converge on one server and retain one shared record', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-review-race-'));
  const socket = net.createServer();
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const env = { ...process.env, SESSION_DESK_PORT: String(port), SESSION_DESK_DB: join(dir, 'desk.sqlite'), SESSION_DESK_WORKSPACE: dir };
  const run = command => exec(process.execPath, [manager, command], { env, windowsHide: true, timeout: 15000 });
  const address = `http://127.0.0.1:${port}`;
  try {
    const results = await Promise.all([run('start'), run('start'), run('start')]);
    const pids = results.map(result => result.stdout.match(/PID (\d+)/)?.[1]);
    assert.ok(pids.every(pid => pid && pid === pids[0]));
    const created = await fetch(address + '/api/works', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Concurrent startup proof' }) });
    assert.equal(created.status, 201);
    const before = await (await fetch(address + '/api/state')).json();
    await run('start');
    const after = await (await fetch(address + '/api/state')).json();
    assert.equal(after.runtime.instanceId, before.runtime.instanceId);
    assert.deepEqual(after.works, before.works);
  } finally {
    await run('stop');
    rmSync(dir, { recursive: true, force: true });
  }
});
