import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startServer } from '../server.js';
import { upgradeAllowed } from '../src/ws.js';

let app;
before(async () => { app = await startServer({ port: 0, token: 't', command: '/bin/cat' }); });
after(() => app.close());

const url = () => `ws://127.0.0.1:${app.port}/ws`;
const goodOrigin = () => `http://127.0.0.1:${app.port}`;

function open(origin = goodOrigin(), path = '/ws') {
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}${path}`, { origin });
  const messages = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    messages.push(msg);
    for (const w of [...waiters]) if (w.match(msg)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(msg); }
  });
  ws.next = (match, ms = 3000) => {
    const hit = messages.find(match);
    if (hit) { messages.splice(messages.indexOf(hit), 1); return Promise.resolve(hit); }
    return new Promise((resolve, reject) => {
      waiters.push({ match, resolve });
      setTimeout(() => reject(new Error('timeout waiting for ws message')), ms);
    });
  };
  return ws;
}

test('upgradeAllowed requires both our host and our origin', () => {
  assert.equal(upgradeAllowed({ host: '127.0.0.1:1', origin: 'http://127.0.0.1:1' }, 1), true);
  assert.equal(upgradeAllowed({ host: '127.0.0.1:1' }, 1), false, 'no origin');
  assert.equal(upgradeAllowed({ host: '127.0.0.1:1', origin: 'http://evil.com' }, 1), false);
  assert.equal(upgradeAllowed({ host: 'evil.com:1', origin: 'http://127.0.0.1:1' }, 1), false);
});

test('a foreign origin cannot open the socket', async () => {
  const ws = new WebSocket(url(), { origin: 'http://evil.com' });
  const [err] = await Promise.race([
    new Promise((r) => ws.once('error', (e) => r([e]))),
    new Promise((r) => ws.once('open', () => r([null]))),
  ]);
  assert.ok(err, 'connection must fail');
  assert.match(err.message, /403/);
});

test('a wrong path is refused', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/other`, { origin: goodOrigin() });
  const err = await new Promise((r) => ws.once('error', r));
  assert.match(err.message, /403/);
});

test('input reaches the PTY and output comes back; exit is broadcast', async () => {
  const session = app.manager.create({ command: '/bin/cat', cwd: '/tmp' });
  const ws = open();
  const hello = await ws.next((m) => m.type === 'sessions');
  assert.ok(hello.list.some((s) => s.id === session.id), 'existing sessions listed on connect');

  ws.send(JSON.stringify({ type: 'input', id: session.id, data: 'ping-ws\r' }));
  await ws.next((m) => m.type === 'output' && m.id === session.id && m.data.includes('ping-ws'));

  ws.send(JSON.stringify({ type: 'resize', id: session.id, cols: 70, rows: 20 }));
  ws.send('not json');                                   // ignored
  ws.send(JSON.stringify({ type: 'unknown', id: session.id })); // ignored
  ws.send(JSON.stringify(null));                         // ignored

  app.manager.write(session.id, '\x04'); // Ctrl-D ends cat
  const exit = await ws.next((m) => m.type === 'exit' && m.id === session.id);
  assert.equal(exit.exitCode, 0);
  ws.close();
  app.manager.remove(session.id);
});
