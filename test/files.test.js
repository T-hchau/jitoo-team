import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StatusStore } from '../src/status/store.js';
import { filesSource } from '../src/status/sources/files.js';
import { TOUCHED_MAX } from '../src/status/sources/flow.js';

const hook = (hook_event_name, extra = {}) => ({ paneId: 'p', kind: 'hook', payload: { hook_event_name, ...extra } });
const pre = (tool_name, file_path) => hook('PreToolUse', { tool_name, tool_input: { file_path }, cwd: '/proj' });
const files = (store) => store.pane('p').files;

test('files source counts reads and edits per file', () => {
  const store = new StatusStore([filesSource]);
  store.apply(pre('Read', '/proj/a.js'));
  store.apply(pre('Read', '/proj/a.js'));
  for (let i = 0; i < 5; i++) store.apply(pre('Edit', '/proj/src/store.js'));
  store.apply(pre('Write', '/proj/new.js'));
  store.apply(pre('MultiEdit', '/proj/a.js'));
  assert.deepEqual(files(store)['/proj/a.js'], { reads: 2, edits: 1 });
  assert.deepEqual(files(store)['/proj/src/store.js'], { reads: 0, edits: 5 });
  assert.deepEqual(files(store)['/proj/new.js'], { reads: 0, edits: 1 });
});

test('files source ignores other tools and other events', () => {
  const store = new StatusStore([filesSource]);
  store.apply(hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: '/proj' }));
  store.apply(hook('PostToolUse', { tool_name: 'Edit', tool_input: { file_path: '/proj/a.js' }, cwd: '/proj' }));
  assert.equal(files(store), undefined);
});

test('the newest file moves last and the cap drops the least recently touched', () => {
  const store = new StatusStore([filesSource]);
  for (let i = 0; i < TOUCHED_MAX + 3; i++) store.apply(pre('Read', `/proj/f${i}.js`));
  store.apply(pre('Read', '/proj/f200.js'));
  const paths = Object.keys(files(store));
  assert.equal(paths.length, TOUCHED_MAX);
  assert.equal(paths.at(-1), '/proj/f200.js');
  assert.ok(!paths.includes('/proj/f0.js') && !paths.includes('/proj/f2.js'));
  assert.deepEqual(files(store)['/proj/f200.js'], { reads: 2, edits: 0 });
});

test('files clear on SessionStart', () => {
  const store = new StatusStore([filesSource]);
  store.apply(pre('Read', '/proj/a.js'));
  store.apply(hook('SessionStart'));
  assert.equal(files(store), undefined);
  assert.doesNotThrow(() => store.apply(hook('SessionStart')));
});
