import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StatusStore, INITIAL_PANE } from '../src/status/store.js';
import { hooksSource, notificationNeedsInput } from '../src/status/sources/hooks.js';
import { ptySource } from '../src/status/sources/pty.js';
import { statuslineSource } from '../src/status/sources/statusline.js';
import { ACCOUNT_WIDGETS, PANE_WIDGETS, compact, formatReset, meterLevel } from '../public/widgets.js';
import { tokensSource } from '../src/status/sources/tokens.js';

test('compact number formatting', () => {
  assert.deepEqual([0, 999, 1000, 1500, 9999, 12_345, 999_999, 2_500_000, 3_000_000].map(compact),
    ['0', '999', '1k', '1.5k', '10k', '12k', '1000k', '2.5M', '3M']);
});

test('tokens source stores totals and ignores identical updates', () => {
  const store = new StatusStore([tokensSource]);
  let count = 0;
  store.on('pane', () => count++);
  const t = { input: 1, output: 2, cacheRead: 3, cacheCreation: 4, messages: 1 };
  store.apply({ paneId: 'p', kind: 'tokens', payload: t });
  store.apply({ paneId: 'p', kind: 'tokens', payload: { ...t } });
  assert.equal(count, 1);
  assert.deepEqual(store.pane('p').tokens, t);
  assert.equal(store.apply({ paneId: 'p', kind: 'tokens', payload: null }), false);
});

const sl = (paneId, payload) => ({ paneId, kind: 'statusline', payload });

test('statusline: context and model per pane, limits per account', () => {
  const store = new StatusStore([statuslineSource]);
  store.apply(sl('a', {
    model: { display_name: 'Opus 5.5' },
    context_window: { used_percentage: 34.2 },
    rate_limits: { five_hour: { used_percentage: 42, resets_at: 1764252000 }, seven_day: { used_percentage: 18 } },
  }));
  assert.equal(store.pane('a').contextPct, 34.2);
  assert.equal(store.pane('a').model, 'Opus 5.5');
  assert.deepEqual(store.account, { fiveHour: { usedPct: 42, resetsAt: 1764252000 }, sevenDay: { usedPct: 18 } });
});

test('statusline: missing fields keep last known values; newest report wins for the account', () => {
  const store = new StatusStore([statuslineSource]);
  store.apply(sl('a', { context_window: { used_percentage: 10 }, rate_limits: { five_hour: { used_percentage: 5 } } }));
  store.apply(sl('a', {})); // e.g. before the first API response
  assert.equal(store.pane('a').contextPct, 10);
  assert.equal(store.account.fiveHour.usedPct, 5);
  store.apply(sl('b', { rate_limits: { five_hour: { used_percentage: 7 } } }));
  assert.equal(store.account.fiveHour.usedPct, 7);
  assert.equal(store.pane('b').contextPct, undefined, 'panes are independent');
  store.apply(sl('a', { context_window: { used_percentage: 'NaN' }, rate_limits: { five_hour: { used_percentage: null } } }));
  assert.equal(store.pane('a').contextPct, 10, 'non-numbers ignored');
  assert.equal(store.account.fiveHour.usedPct, 7);
});

test('statusline: non-object payloads are not handled', () => {
  const store = new StatusStore([statuslineSource]);
  assert.equal(store.apply(sl('a', null)), false);
  assert.equal(store.apply(sl('a', 'text')), false);
});

const render = (widgets, state) => Object.fromEntries(widgets.map((w) => [w.id, w.render(state)]));

test('pane widgets render status, context and model', () => {
  assert.deepEqual(render(PANE_WIDGETS, { status: 'working', contextPct: 71.6, model: 'Opus' }), {
    status: '◐ working', context: 'ctx 72%', tokens: null, model: 'Opus',
  });
  assert.deepEqual(render(PANE_WIDGETS, {}), { status: null, context: null, tokens: null, model: null });
  assert.equal(
    render(PANE_WIDGETS, { tokens: { input: 500, cacheRead: 11_000, cacheCreation: 845, output: 950 } }).tokens,
    '12k in · 950 out',
  );
  assert.equal(render(PANE_WIDGETS, { status: 'exited', exitCode: 1 }).status, '■ exited (1)');
});

test('account widgets show — until data arrives', () => {
  assert.deepEqual(render(ACCOUNT_WIDGETS, {}), { 'five-hour': '5h —', 'seven-day': '7d —' });
  assert.deepEqual(render(ACCOUNT_WIDGETS, { fiveHour: { usedPct: 41.6 }, sevenDay: { usedPct: 18 } }), {
    'five-hour': '5h 42%', 'seven-day': '7d 18%',
  });
});

test('gauges: context and limits expose a percentage, status sits in the pane header', () => {
  const byId = (list) => Object.fromEntries(list.map((w) => [w.id, w]));
  assert.equal(byId(PANE_WIDGETS).context.meter({ contextPct: 71.6 }), 71.6);
  assert.equal(byId(PANE_WIDGETS).context.meter({}), undefined);
  assert.equal(byId(ACCOUNT_WIDGETS)['five-hour'].meter({ fiveHour: { usedPct: 42 } }), 42);
  assert.equal(byId(ACCOUNT_WIDGETS)['seven-day'].meter({}), undefined);
  assert.equal(byId(PANE_WIDGETS).status.slot, 'head');
  assert.deepEqual([0, 69.9, 70, 89.9, 90, 100].map(meterLevel), ['ok', 'ok', 'warn', 'warn', 'high', 'high']);
});

test('formatReset handles seconds, ms, ISO, today vs other day, and junk', () => {
  const now = new Date(2026, 10, 27, 9, 0);
  const today = new Date(2026, 10, 27, 14, 30);
  assert.match(formatReset(today.getTime() / 1000, now), /^resets \d{2}:\d{2}/);
  assert.match(formatReset(today.getTime(), now), /^resets \d{2}:\d{2}/);
  assert.match(formatReset(new Date(2026, 10, 30, 9, 0).toISOString(), now), /^resets \w+ \d{2}:\d{2}/);
  assert.equal(formatReset(undefined, now), '');
  assert.equal(formatReset('soon', now), '');
});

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
