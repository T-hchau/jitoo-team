import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { normalizePath, parseConnections, readConnections, watchConnections } from '../src/connections.js';
import { startServer } from '../server.js';
import { catLauncher, tempRegistryFile } from './helpers.js';

const HOME = '/Users/me';
const tempDir = () => mkdtempSync(join(tmpdir(), 'claude-team-conn-'));

test('normalizePath expands ~, resolves, drops trailing slashes, rejects relative', () => {
  assert.equal(normalizePath('~/Code/x/', HOME), '/Users/me/Code/x');
  assert.equal(normalizePath('~', HOME), '/Users/me');
  assert.equal(normalizePath('/a/b/../c//', HOME), '/a/c');
  assert.equal(normalizePath('~other/x', HOME), null, '~user is not expanded');
  assert.equal(normalizePath('Code/x', HOME), null);
  assert.equal(normalizePath('  ', HOME), null);
  assert.equal(normalizePath(42, HOME), null);
});

test('parseConnections keeps valid pairs and drops the rest', () => {
  const text = JSON.stringify({
    connections: [
      { from: '~/Code/km', to: '~/Code/team', label: '  records  ' },
      { from: '~/Code/team/', to: '~/Code/km' }, // same pair reversed → duplicate
      { from: '~/Code/a', to: '~/Code/a/' }, // self-loop
      { from: '~/Code/a' }, // missing end
      { from: 'relative', to: '~/Code/b' },
      { from: '~/Code/a', to: '~/Code/b', label: 7 },
      null,
      'junk',
    ],
  });
  assert.deepEqual(parseConnections(text, HOME), [
    { from: '/Users/me/Code/km', to: '/Users/me/Code/team', label: 'records' },
    { from: '/Users/me/Code/a', to: '/Users/me/Code/b' },
  ]);
});

test('parseConnections accepts a bare array and survives bad files', () => {
  assert.equal(parseConnections('[{"from":"/a","to":"/b"}]', HOME).length, 1);
  assert.deepEqual(parseConnections('{ nope', HOME), []);
  assert.deepEqual(parseConnections('null', HOME), []);
  assert.deepEqual(parseConnections('{"connections": {}}', HOME), []);
  assert.deepEqual(parseConnections('', HOME), []);
});

test('long labels are capped', () => {
  const [c] = parseConnections(JSON.stringify([{ from: '/a', to: '/b', label: 'x'.repeat(500) }]), HOME);
  assert.equal(c.label.length, 80);
});

test('readConnections: a missing file means no connections', () => {
  assert.deepEqual(readConnections(join(tempDir(), 'missing.json')), []);
});

test('watchConnections follows create, atomic replace, invalid JSON and delete', async () => {
  const dir = tempDir();
  const file = join(dir, 'connections.json');
  const seen = [];
  let wake;
  const stop = watchConnections(file, (list) => { seen.push(list); wake?.(); }, { intervalMs: 20 });
  let step = 0;
  const nextChange = () => new Promise((resolve, reject) => {
    const n = ++step;
    wake = resolve;
    setTimeout(() => reject(new Error(`no change seen at step ${n}`)), 2000);
  });
  try {
    writeFileSync(file, JSON.stringify([{ from: '/a', to: '/b' }]));
    await nextChange();
    assert.deepEqual(seen.at(-1), [{ from: '/a', to: '/b' }]);

    writeFileSync(join(dir, 'tmp'), JSON.stringify([{ from: '/a', to: '/c' }]));
    renameSync(join(dir, 'tmp'), file); // how editors and atomic writers save
    await nextChange();
    assert.deepEqual(seen.at(-1), [{ from: '/a', to: '/c' }]);

    writeFileSync(file, '{ broken');
    await nextChange();
    assert.deepEqual(seen.at(-1), []);

    writeFileSync(file, JSON.stringify([{ from: '/x', to: '/y' }]));
    await nextChange();
    rmSync(file);
    await nextChange();
    assert.deepEqual(seen.at(-1), []);
  } finally {
    stop();
  }
});

test('the server sends connections on connect and broadcasts edits', async () => {
  const file = join(tempDir(), 'connections.json');
  writeFileSync(file, JSON.stringify([{ from: '/p/one', to: '/p/two', label: 'uses' }]));
  const app = await startServer({ port: 0, launcher: catLauncher, registryFile: tempRegistryFile(), connectionsFile: file, connectionsPollMs: 20 });
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`, { origin: `http://127.0.0.1:${app.port}` });
  const lists = [];
  const waiting = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.type !== 'connections') return;
    lists.push(msg.list);
    waiting.shift()?.();
  });
  const next = () => new Promise((resolve, reject) => {
    waiting.push(resolve);
    setTimeout(() => reject(new Error('timeout')), 2000);
  });
  try {
    await next();
    assert.deepEqual(lists[0], [{ from: '/p/one', to: '/p/two', label: 'uses' }]);
    writeFileSync(file, JSON.stringify([]));
    await next();
    assert.deepEqual(lists[1], []);
  } finally {
    ws.close();
    await app.close();
  }
});
