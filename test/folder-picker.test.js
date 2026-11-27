import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickFolder } from '../public/folder-picker.js';

/** A fake app window whose native bridge answers (answer, error) as the app would. */
function appWindow(answer, error = null) {
  const win = { posted: [] };
  win.webkit = { messageHandlers: { pickFolder: { postMessage: (dir) => {
    win.posted.push(dir);
    queueMicrotask(() => win.claudeTeamFolderPicked(answer, error));
  } } } };
  return win;
}
const noFetch = () => { throw new Error('server must not be used inside the app'); };

test('inside the app: uses the native panel, never the server', async () => {
  const win = appWindow('/Users/me/Code/x');
  assert.deepEqual(await pickFolder('/Users/me', { win, fetchFn: noFetch }), { path: '/Users/me/Code/x' });
  assert.deepEqual(win.posted, ['/Users/me']);
  assert.equal(win.claudeTeamFolderPicked, undefined, 'callback cleaned up');
});

test('inside the app: cancel (null or empty) resolves cancelled; empty default is sent as ""', async () => {
  assert.deepEqual(await pickFolder('', { win: appWindow(null), fetchFn: noFetch }), { cancelled: true });
  const win = appWindow('');
  assert.deepEqual(await pickFolder(undefined, { win, fetchFn: noFetch }), { cancelled: true });
  assert.deepEqual(win.posted, ['']);
});

test('inside the app: a failed native panel falls back to the server, then stays on it', async () => {
  const win = appWindow(null, 'The folder panel did not appear.');
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push(JSON.parse(init.body));
    return { ok: true, json: async () => ({ path: '/from-server' }) };
  };
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.deepEqual(await pickFolder('/start', { win, fetchFn }), { path: '/from-server' });
    assert.deepEqual(await pickFolder('/again', { win, fetchFn }), { path: '/from-server' });
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(win.posted, ['/start'], 'native panel not tried again after it failed');
  assert.deepEqual(calls, [{ defaultDir: '/start' }, { defaultDir: '/again' }]);
});

test('in a browser: asks the server and passes its answer through', async () => {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push([url, JSON.parse(init.body)]);
    return { ok: true, json: async () => ({ path: '/picked' }) };
  };
  assert.deepEqual(await pickFolder('/start', { win: {}, fetchFn }), { path: '/picked' });
  assert.deepEqual(await pickFolder('', { win: {}, fetchFn }), { path: '/picked' });
  assert.deepEqual(calls, [['/api/pick-folder', { defaultDir: '/start' }], ['/api/pick-folder', {}]]);
});

test('in a browser: server errors and network failures become { error }', async () => {
  const busy = async () => ({ ok: false, status: 409, json: async () => ({ error: 'a folder picker is already open' }) });
  assert.deepEqual(await pickFolder('', { win: {}, fetchFn: busy }), { error: 'a folder picker is already open' });
  const noBody = async () => ({ ok: false, status: 500, json: async () => { throw new Error('not json'); } });
  assert.deepEqual(await pickFolder('', { win: {}, fetchFn: noBody }), { error: 'error 500' });
  const down = async () => { throw new TypeError('Failed to fetch'); };
  assert.deepEqual(await pickFolder('', { win: {}, fetchFn: down }), { error: 'could not reach the server' });
});
