import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { SessionManager, RingBuffer, ensureSpawnHelperExecutable } from '../src/sessions.js';

ensureSpawnHelperExecutable();
let manager;
afterEach(() => manager?.removeAll());

/** Collect output for a session until `pattern` appears. */
function waitForOutput(mgr, id, pattern, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => {
      mgr.off('output', onOut);
      reject(new Error(`timed out waiting for ${pattern}; got ${JSON.stringify(buf)}`));
    }, timeoutMs);
    function onOut(sid, data) {
      if (sid !== id) return;
      buf += data;
      if (pattern.test(buf)) {
        clearTimeout(timer);
        mgr.off('output', onOut);
        resolve(buf);
      }
    }
    mgr.on('output', onOut);
  });
}

test('real PTY: input is echoed back by cat', async () => {
  manager = new SessionManager();
  const { id } = manager.create({ command: '/bin/cat', cwd: '/tmp' });
  const out = waitForOutput(manager, id, /hello-pty/);
  assert.equal(manager.write(id, 'hello-pty\r'), true);
  await out;
});

test('real PTY: runs in the requested folder with TERM set', async () => {
  manager = new SessionManager();
  const { id } = manager.create({ command: '/bin/sh', args: ['-c', 'echo "$PWD|$TERM"'], cwd: '/private/tmp' });
  const out = await waitForOutput(manager, id, /\|xterm-256color/);
  assert.match(out, /\/private\/tmp\|xterm-256color/);
});

test('real PTY: resize is applied', async () => {
  manager = new SessionManager();
  const { id } = manager.create({ command: '/bin/sh', cwd: '/tmp', cols: 80, rows: 24 });
  assert.equal(manager.resize(id, 101, 33), true);
  const out = waitForOutput(manager, id, /33 101/);
  manager.write(id, 'stty size\r');
  await out;
});

test('exit is reported and the session is kept until removed', async () => {
  manager = new SessionManager();
  const { id } = manager.create({ command: '/bin/sh', args: ['-c', 'exit 3'], cwd: '/tmp' });
  const [exitId, code] = await once(manager, 'exit');
  assert.equal(exitId, id);
  assert.equal(code, 3);
  assert.deepEqual(manager.info(id), { id, cwd: '/tmp', command: '/bin/sh', exited: true, exitCode: 3 });
  assert.equal(manager.write(id, 'x'), false, 'cannot write to an exited session');
  assert.equal(manager.resize(id, 10, 10), false);
  assert.equal(manager.remove(id), true);
  assert.equal(manager.info(id), null);
});

test('unknown ids and invalid input are rejected without throwing', () => {
  manager = new SessionManager();
  assert.equal(manager.write('nope', 'x'), false);
  assert.equal(manager.resize('nope', 10, 10), false);
  assert.equal(manager.remove('nope'), false);
  const { id } = manager.create({ command: '/bin/cat', cwd: '/tmp' });
  assert.equal(manager.write(id, 42), false, 'non-string input');
  for (const [c, r] of [[0, 10], [10, -1], [1.5, 10], [10, 5000], ['80', 24]]) {
    assert.equal(manager.resize(id, c, r), false, `${c}x${r}`);
  }
});

test('spawn is injectable and env is passed through', () => {
  const calls = [];
  const fake = { onData() {}, onExit() {}, write() {}, resize() {}, kill() {} };
  manager = new SessionManager({ spawn: (...args) => { calls.push(args); return fake; } });
  manager.create({ command: 'claude', args: ['--x'], cwd: '/w', env: { A: '1' }, cols: 90, rows: 20 });
  const [command, args, opts] = calls[0];
  assert.equal(command, 'claude');
  assert.deepEqual(args, ['--x']);
  assert.equal(opts.cwd, '/w');
  assert.equal(opts.env.A, '1');
  assert.equal(opts.env.TERM, 'xterm-256color');
  assert.equal(opts.cols, 90);
});

test('RingBuffer keeps only the newest characters', () => {
  const rb = new RingBuffer(10);
  assert.equal(rb.toString(), '');
  rb.push('abc');
  rb.push('defg');
  assert.equal(rb.toString(), 'abcdefg');
  rb.push('hijkl'); // 12 chars total → drop whole oldest chunk(s)
  assert.equal(rb.toString(), 'defghijkl');
  rb.push('0123456789XYZ'); // one chunk bigger than the limit → keep its tail
  assert.equal(rb.toString(), '3456789XYZ');
  rb.push('');
  assert.equal(rb.toString().length, 10);
});

test('scrollback records PTY output and is empty for unknown ids', async () => {
  manager = new SessionManager();
  const { id } = manager.create({ command: '/bin/cat', cwd: '/tmp' });
  const out = waitForOutput(manager, id, /remember-me/);
  manager.write(id, 'remember-me\r');
  await out;
  assert.match(manager.scrollback(id), /remember-me/);
  assert.equal(manager.scrollback('nope'), '');
});

/** Fake PTY that records calls; lets tests drive data/exit. */
function fakeSpawn() {
  const procs = [];
  const spawn = () => {
    const p = { resizes: [], killed: false, write() {}, resize(c, r) { this.resizes.push([c, r]); }, kill() { this.killed = true; } };
    p.onData = (fn) => { p.emitData = fn; };
    p.onExit = (fn) => { p.emitExit = fn; };
    procs.push(p);
    return p;
  };
  return { spawn, procs };
}

test('created and removed events fire; removing one leaves the others', () => {
  const { spawn, procs } = fakeSpawn();
  manager = new SessionManager({ spawn });
  const created = [];
  const removed = [];
  manager.on('created', (s) => created.push(s.id));
  manager.on('removed', (id) => removed.push(id));
  const a = manager.create({ command: 'x', cwd: '/a' });
  const b = manager.create({ command: 'x', cwd: '/b' });
  assert.deepEqual(created, [a.id, b.id]);
  manager.remove(a.id);
  assert.deepEqual(removed, [a.id]);
  assert.equal(procs[0].killed, true);
  assert.equal(procs[1].killed, false);
  assert.deepEqual(manager.list().map((s) => s.id), [b.id]);
});

test('removing an exited session does not kill again', () => {
  const { spawn, procs } = fakeSpawn();
  manager = new SessionManager({ spawn });
  const { id } = manager.create({ command: 'x', cwd: '/a' });
  procs[0].emitExit({ exitCode: 0 });
  manager.remove(id);
  assert.equal(procs[0].killed, false);
});

test('redraw shrinks by one column then restores the current size', async () => {
  const { spawn, procs } = fakeSpawn();
  manager = new SessionManager({ spawn });
  const { id } = manager.create({ command: 'x', cwd: '/a', cols: 80, rows: 24 });
  manager.resize(id, 100, 30);
  assert.equal(manager.redraw(id, 5), true);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(procs[0].resizes, [[100, 30], [99, 30], [100, 30]]);
  assert.equal(manager.redraw('nope'), false);
  procs[0].emitExit({ exitCode: 0 });
  assert.equal(manager.redraw(id), false, 'no redraw for exited sessions');
});

test('removeAll kills every running session', async () => {
  manager = new SessionManager();
  const a = manager.create({ command: '/bin/cat', cwd: '/tmp' });
  const b = manager.create({ command: '/bin/cat', cwd: '/tmp' });
  manager.removeAll();
  assert.deepEqual(manager.list(), []);
  assert.equal(manager.info(a.id), null);
  assert.equal(manager.info(b.id), null);
});
