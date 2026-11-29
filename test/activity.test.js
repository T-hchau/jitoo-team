import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StatusStore } from '../src/status/store.js';
import { hooksSource } from '../src/status/sources/hooks.js';
import { RECENT_MAX, activitySource, applyTaskTool, describeTool, summarizeTasks } from '../src/status/sources/activity.js';
import { TOKEN_HISTORY_MAX, tokensSource, totalTokens } from '../src/status/sources/tokens.js';

const hook = (hook_event_name, extra = {}) => ({ paneId: 'p', kind: 'hook', payload: { hook_event_name, ...extra } });
const pre = (tool_name, tool_input) => hook('PreToolUse', { tool_name, tool_input });
const post = (tool_name, tool_input, tool_response) => hook('PostToolUse', { tool_name, tool_input, tool_response });

test('describeTool puts common tools in plain words', () => {
  assert.equal(describeTool('Edit', { file_path: '/a/b/app.js' }), 'Editing app.js');
  assert.equal(describeTool('Write', { file_path: '/x/PLAN.md' }), 'Writing PLAN.md');
  assert.equal(describeTool('Read', {}), 'Reading a file');
  assert.equal(describeTool('Bash', { command: 'npm test\necho hi', description: '' }), 'Running npm test');
  assert.equal(describeTool('Bash', { command: 'npm test', description: 'Run the test suite' }), 'Run the test suite');
  assert.equal(describeTool('Bash', {}), 'Running a command');
  assert.equal(describeTool('Grep', { pattern: 'TODO' }), 'Searching for “TODO”');
  assert.equal(describeTool('WebFetch', { url: 'https://example.com/x' }), 'Reading example.com');
  assert.equal(describeTool('WebFetch', { url: 'not a url' }), 'Reading a web page');
  assert.equal(describeTool('TaskUpdate', {}), 'Updating its task list');
  assert.equal(describeTool('mcp__github__create_issue', {}), 'Using github: create_issue');
  assert.equal(describeTool('Frobnicate', null), 'Using Frobnicate');
  assert.equal(describeTool(undefined), null);
});

test('long details are clipped to one short line', () => {
  const text = describeTool('Bash', { command: 'x'.repeat(200) });
  assert.ok(text.length <= 'Running '.length + 60);
  assert.ok(text.endsWith('…'));
});

test('TodoWrite replaces the whole checklist', () => {
  const items = applyTaskTool([], 'TodoWrite', {
    todos: [
      { content: 'Plan', activeForm: 'Planning', status: 'completed' },
      { content: 'Build', activeForm: 'Building the overview', status: 'in_progress' },
      { content: 'Test', status: 'pending' },
      { content: 'junk', status: 'weird' },
      null,
    ],
  });
  assert.deepEqual(summarizeTasks(items), { items, done: 1, total: 3, current: 'Building the overview' });
});

test('TaskCreate + TaskUpdate track tasks by id, whatever the response shape', () => {
  let items = applyTaskTool([], 'TaskCreate', { subject: 'Plan', activeForm: 'Planning' }, { task: { id: 1 } });
  items = applyTaskTool(items, 'TaskCreate', { subject: 'Build' }, 'Task #2 created successfully: Build');
  items = applyTaskTool(items, 'TaskCreate', { subject: 'Ship' }, {}); // no id anywhere → next index
  assert.deepEqual(items.map((t) => t.id), ['1', '2', '3']);
  items = applyTaskTool(items, 'TaskUpdate', { taskId: '1', status: 'completed' });
  items = applyTaskTool(items, 'TaskUpdate', { taskId: 2, status: 'in_progress', activeForm: 'Building it' });
  assert.deepEqual(summarizeTasks(items), { items, done: 1, total: 3, current: 'Building it' });
  items = applyTaskTool(items, 'TaskUpdate', { taskId: '2', status: 'deleted' });
  assert.equal(items.length, 2);
  items = applyTaskTool(items, 'TaskCreate', { subject: 'Docs' }, {}); // fallback id after a deletion
  assert.deepEqual(items.map((t) => t.id), ['1', '3', '4'], 'no id collision');
});

test('task calls that change nothing return null', () => {
  assert.equal(applyTaskTool([], 'TaskUpdate', { taskId: '9', status: 'completed' }), null, 'unknown id');
  assert.equal(applyTaskTool([], 'TaskCreate', {}), null, 'no subject');
  assert.equal(applyTaskTool([], 'TodoWrite', { todos: 'nope' }), null);
  assert.equal(applyTaskTool([], 'TaskList', {}), null);
  assert.equal(applyTaskTool([], 'Edit', { file_path: '/a' }), null);
});

test('a session turn: prompt, tool activity, progress, then Stop clears activity', () => {
  const store = new StatusStore([hooksSource, activitySource]);
  store.apply(hook('UserPromptSubmit', { prompt: `  Add zoom buttons\n${'more '.repeat(100)}` }));
  assert.equal(store.pane('p').lastPrompt, 'Add zoom buttons');
  store.apply(pre('Edit', { file_path: '/r/style.css' }));
  assert.equal(store.pane('p').activity, 'Editing style.css');
  store.apply(post('TodoWrite', { todos: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'pending' }] }));
  assert.equal(store.pane('p').tasks.done, 1);
  store.apply(hook('Notification', { notification_type: 'permission_prompt' }));
  assert.equal(store.pane('p').activity, 'Editing style.css', 'kept while waiting for permission');
  store.apply(hook('Stop'));
  assert.equal(store.pane('p').activity, undefined);
  assert.equal(store.pane('p').tasks.total, 2, 'checklist kept after the turn');
  store.apply(hook('SessionStart'));
  assert.equal(store.pane('p').tasks, undefined, 'reset on /clear or resume');
});

test('identical events do not re-emit', () => {
  const store = new StatusStore([hooksSource, activitySource]);
  let emits = 0;
  store.on('pane', () => emits++);
  store.apply(pre('Read', { file_path: '/a/x.js' }));
  store.apply(pre('Read', { file_path: '/a/x.js' }));
  assert.equal(emits, 1);
});

test('statusSince changes only when the status does', () => {
  let t = 1000;
  const store = new StatusStore([hooksSource, activitySource], { now: () => t });
  store.apply(hook('UserPromptSubmit', { prompt: 'go' }));
  assert.equal(store.pane('p').statusSince, 1000);
  t = 2000;
  store.apply(pre('Read', { file_path: '/a' }));
  assert.equal(store.pane('p').statusSince, 1000, 'still working');
  t = 3000;
  store.apply(hook('Stop'));
  assert.equal(store.pane('p').statusSince, 3000);
});

test('token history records each new total, capped', () => {
  const store = new StatusStore([tokensSource]);
  const tokens = (input) => ({ paneId: 'p', kind: 'tokens', payload: { input, output: 1 } });
  store.apply(tokens(10));
  store.apply(tokens(10)); // unchanged → no new point
  store.apply(tokens(20));
  assert.deepEqual(store.pane('p').tokenHistory, [11, 21]);
  for (let i = 0; i < 100; i++) store.apply(tokens(100 + i));
  assert.equal(store.pane('p').tokenHistory.length, TOKEN_HISTORY_MAX);
  assert.equal(store.pane('p').tokenHistory.at(-1), 200);
  assert.equal(totalTokens({ input: 1, cacheRead: 2, cacheCreation: 3, output: 4 }), 10);
  assert.equal(totalTokens(undefined), 0);
});

/** A store whose clock reads `clock.t`, so tests set each event's time. */
const timedStore = (sources) => {
  const clock = { t: 1000 };
  return { clock, store: new StatusStore(sources, { now: () => clock.t }) };
};

test('the store stamps each event with its own clock before the sources see it', () => {
  const seen = [];
  const { clock, store } = timedStore([{ match: () => true, apply: (pane, evt) => (seen.push(evt.at), pane) }]);
  clock.t = 42;
  store.apply({ ...hook('Stop'), at: 7 });
  assert.deepEqual(seen, [42], 'an incoming at is replaced by the clock');
  clock.t = 50;
  store.apply(hook('Stop'));
  assert.deepEqual(seen, [42, 50]);
});

test('recent: the last tool calls, newest first, each with its time', () => {
  const { clock, store } = timedStore([hooksSource, activitySource]);
  store.apply(pre('Read', { file_path: '/a/one.js' }));
  clock.t = 2000;
  store.apply(pre('Edit', { file_path: '/a/two.js' }));
  assert.deepEqual(store.pane('p').recent, [{ text: 'Editing two.js', at: 2000 }, { text: 'Reading one.js', at: 1000 }]);
});

test('recent caps at RECENT_MAX, dropping the oldest', () => {
  const { clock, store } = timedStore([hooksSource, activitySource]);
  for (let i = 1; i <= RECENT_MAX + 2; i++) {
    clock.t = i;
    store.apply(pre('Read', { file_path: `/a/f${i}.js` }));
  }
  const recent = store.pane('p').recent;
  assert.equal(recent.length, RECENT_MAX);
  assert.equal(recent[0].text, `Reading f${RECENT_MAX + 2}.js`);
  assert.equal(recent.at(-1).text, 'Reading f3.js');
});

test('recent: a repeat of the newest line only moves its time; an older repeat comes back to the top', () => {
  const { clock, store } = timedStore([hooksSource, activitySource]);
  store.apply(pre('Bash', { description: 'Run the tests' }));
  clock.t = 1500;
  store.apply(pre('Bash', { description: 'Run the tests' }));
  assert.deepEqual(store.pane('p').recent, [{ text: 'Run the tests', at: 1500 }]);
  clock.t = 1600;
  store.apply(pre('Read', { file_path: '/a/x.js' }));
  clock.t = 1700;
  store.apply(pre('Bash', { description: 'Run the tests' }));
  assert.deepEqual(store.pane('p').recent.map((r) => r.text), ['Run the tests', 'Reading x.js', 'Run the tests']);
});

test('recent ignores events that are not tool calls, and survives SessionStart', () => {
  const { store } = timedStore([hooksSource, activitySource]);
  store.apply(pre('Read', { file_path: '/a/x.js' }));
  for (const evt of [hook('UserPromptSubmit', { prompt: 'hi' }), post('Read', {}), hook('Stop'), hook('PreToolUse', {}), hook('SessionStart')]) store.apply(evt);
  assert.deepEqual(store.pane('p').recent, [{ text: 'Reading x.js', at: 1000 }]);
  assert.equal(store.pane('p').activity, undefined, 'SessionStart still clears the current activity');
});
