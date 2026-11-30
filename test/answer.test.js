import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StatusStore } from '../src/status/store.js';
import { hooksSource } from '../src/status/sources/hooks.js';
import { answerSource } from '../src/status/sources/answer.js';

const typed = (data) => ({ paneId: 'p', kind: 'terminal-input', payload: { data } });
const blocked = () => {
  const store = new StatusStore([hooksSource, answerSource]);
  store.apply({ paneId: 'p', kind: 'hook', payload: { hook_event_name: 'Notification', notification_type: 'permission_prompt' } });
  assert.equal(store.pane('p').status, 'needs-input');
  return store;
};

test('Enter or a choice number answers the prompt: back to working', () => {
  for (const data of ['\r', '1', '2']) {
    const store = blocked();
    store.apply(typed(data));
    assert.equal(store.pane('p').status, 'working', JSON.stringify(data));
  }
});

test('other keys (arrows, letters, Esc) leave needs-input alone', () => {
  for (const data of ['\x1b[B', 'a', '\x1b', '0']) {
    const store = blocked();
    store.apply(typed(data));
    assert.equal(store.pane('p').status, 'needs-input', JSON.stringify(data));
  }
});

test('typing while idle or working changes nothing', () => {
  const store = new StatusStore([hooksSource, answerSource]);
  store.apply({ paneId: 'p', kind: 'hook', payload: { hook_event_name: 'Stop' } });
  store.apply(typed('\r'));
  assert.equal(store.pane('p').status, 'idle');
});
