import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { SessionManager, ensureSpawnHelperExecutable } from '../src/sessions.js';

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

test('removeAll kills every running session', async () => {
  manager = new SessionManager();
  const a = manager.create({ command: '/bin/cat', cwd: '/tmp' });
  const b = manager.create({ command: '/bin/cat', cwd: '/tmp' });
  manager.removeAll();
  assert.deepEqual(manager.list(), []);
  assert.equal(manager.info(a.id), null);
  assert.equal(manager.info(b.id), null);
});
