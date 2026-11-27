import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StatusStore, INITIAL_PANE } from '../src/status/store.js';
import { hooksSource, notificationNeedsInput } from '../src/status/sources/hooks.js';
import { ptySource } from '../src/status/sources/pty.js';

const hook = (paneId, hook_event_name, extra = {}) => ({ paneId, kind: 'hook', payload: { hook_event_name, ...extra } });

test('hook events map to statuses', () => {
  const store = new StatusStore([hooksSource]);
  const seen = [];
  store.on('pane', (id, s) => seen.push(s.status));
  for (const e of ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop', 'SessionEnd']) store.apply(hook('p', e));
  assert.deepEqual(seen, ['idle', 'working', 'idle', 'ended'], 'repeated "working" events do not re-emit');
});

test('unknown hook events keep the current status', () => {
  const store = new StatusStore([hooksSource]);
  store.apply(hook('p', 'UserPromptSubmit'));
  store.apply(hook('p', 'PreCompact'));
  assert.equal(store.pane('p').status, 'working');
});

test('notifications: only real prompts mean needs-input', () => {
  assert.equal(notificationNeedsInput({ notification_type: 'permission_prompt' }), true);
  assert.equal(notificationNeedsInput({ notification_type: 'elicitation_dialog' }), true);
  assert.equal(notificationNeedsInput({ notification_type: 'idle_prompt', message: 'needs your permission' }), false, 'type wins over text');
  assert.equal(notificationNeedsInput({ notification_type: 'auth_success' }), false);
  assert.equal(notificationNeedsInput({ message: 'Claude needs your permission to use Bash' }), true);
  assert.equal(notificationNeedsInput({ message: 'Claude is waiting for your input' }), false);
  assert.equal(notificationNeedsInput({}), false);

  const store = new StatusStore([hooksSource]);
  store.apply(hook('p', 'Stop'));
  store.apply(hook('p', 'Notification', { notification_type: 'idle_prompt' }));
  assert.equal(store.pane('p').status, 'idle');
  store.apply(hook('p', 'Notification', { notification_type: 'permission_prompt' }));
  assert.equal(store.pane('p').status, 'needs-input');
  store.apply(hook('p', 'PostToolUse'));
  assert.equal(store.pane('p').status, 'working', 'approving moves on');
});

test('session id and transcript path are captured and updated (e.g. after /clear)', () => {
  const store = new StatusStore([hooksSource]);
  store.apply(hook('p', 'SessionStart', { session_id: 'a', transcript_path: '/t/a.jsonl' }));
  assert.equal(store.pane('p').claudeSessionId, 'a');
  store.apply(hook('p', 'SessionStart', { session_id: 'b', transcript_path: '/t/b.jsonl' }));
  assert.equal(store.pane('p').claudeSessionId, 'b');
  assert.equal(store.pane('p').transcriptPath, '/t/b.jsonl');
});

test('no change → no event; malformed events are not handled', () => {
  const store = new StatusStore([hooksSource, ptySource]);
  let count = 0;
  store.on('pane', () => count++);
  store.apply(hook('p', 'Stop'));
  store.apply(hook('p', 'Stop'));
  assert.equal(count, 1);
  assert.equal(store.apply({ paneId: 'p', kind: 'hook', payload: null }), false);
  assert.equal(store.apply({ paneId: 'p', kind: 'hook', payload: { hook_event_name: 5 } }), false);
  assert.equal(store.apply({ paneId: 'p', kind: 'other', payload: {} }), false);
});

test('pty exit wins and records the code; panes are independent; forget resets', () => {
  const store = new StatusStore([hooksSource, ptySource]);
  store.apply(hook('a', 'UserPromptSubmit'));
  store.apply(hook('b', 'Stop'));
  store.apply({ paneId: 'a', kind: 'pty-exit', payload: { exitCode: 1 } });
  assert.equal(store.pane('a').status, 'exited');
  assert.equal(store.pane('a').exitCode, 1);
  assert.equal(store.pane('b').status, 'idle');
  store.forget('a');
  assert.equal(store.pane('a'), INITIAL_PANE);
});

test('sources compose: a new source can add fields without touching others', () => {
  const extra = { match: (e) => e.kind === 'hook', apply: (pane) => ({ ...pane, seen: (pane.seen ?? 0) + 1 }) };
  const store = new StatusStore([hooksSource, extra]);
  store.apply(hook('p', 'Stop'));
  store.apply(hook('p', 'UserPromptSubmit'));
  assert.equal(store.pane('p').seen, 2);
  assert.equal(store.pane('p').status, 'working');
});

test('account changes emit once per real change', () => {
  const src = { match: (e) => e.kind === 'acct', apply: (pane, e, account) => { Object.assign(account, e.payload); return pane; } };
  const store = new StatusStore([src]);
  const seen = [];
  store.on('account', (a) => seen.push({ ...a }));
  store.apply({ paneId: 'p', kind: 'acct', payload: { x: 1 } });
  store.apply({ paneId: 'p', kind: 'acct', payload: { x: 1 } });
  store.apply({ paneId: 'p', kind: 'acct', payload: { x: 2 } });
  assert.deepEqual(seen, [{ x: 1 }, { x: 2 }]);
});
