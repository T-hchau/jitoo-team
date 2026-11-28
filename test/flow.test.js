import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StatusStore } from '../src/status/store.js';
import { flowSource, TOUCHED_MAX, touchedFile } from '../src/status/sources/flow.js';
import { linkFlow } from '../public/flow.js';

const hook = (hook_event_name, extra = {}) => ({ paneId: 'p', kind: 'hook', payload: { hook_event_name, ...extra } });
const pre = (tool_name, tool_input, cwd = '/proj') => hook('PreToolUse', { tool_name, tool_input, cwd });
const touched = (store) => store.pane('p').touchedFiles;

test('touchedFile covers the file tools and resolves relative paths', () => {
  assert.equal(touchedFile('Read', { file_path: '/a/b.js' }), '/a/b.js');
  assert.equal(touchedFile('Edit', { file_path: '/a/./c/../b.js' }), '/a/b.js');
  assert.equal(touchedFile('MultiEdit', { file_path: '/a/b.js' }), '/a/b.js');
  assert.equal(touchedFile('Write', { file_path: 'src/x.js' }, '/proj'), '/proj/src/x.js');
  assert.equal(touchedFile('NotebookEdit', { notebook_path: '/n.ipynb' }), '/n.ipynb');
  assert.equal(touchedFile('Write', { file_path: 'src/x.js' }), null, 'relative without cwd');
  assert.equal(touchedFile('Write', { file_path: 'src/x.js' }, 'rel'), null, 'relative cwd');
  assert.equal(touchedFile('Bash', { command: 'cat /a/b.js' }), null);
  assert.equal(touchedFile('Grep', { path: '/a' }), null);
  assert.equal(touchedFile('Read', {}), null);
  assert.equal(touchedFile('Read', { file_path: '  ' }), null);
  assert.equal(touchedFile('Read', null), null);
});

test('flow source records touched files once each, newest last', () => {
  const store = new StatusStore([flowSource]);
  let emits = 0;
  store.on('pane', () => emits++);
  store.apply(pre('Read', { file_path: '/proj/a.js' }));
  store.apply(pre('Edit', { file_path: 'b.js' }));
  store.apply(pre('Edit', { file_path: '/proj/b.js' })); // same as newest: no change
  assert.equal(emits, 2);
  store.apply(pre('Read', { file_path: '/proj/a.js' })); // moves to the end
  assert.deepEqual(touched(store), ['/proj/b.js', '/proj/a.js']);
  store.apply(pre('Bash', { command: 'ls' }));
  store.apply(hook('PostToolUse', { tool_name: 'Read', tool_input: { file_path: '/proj/c.js' } }));
  assert.deepEqual(touched(store), ['/proj/b.js', '/proj/a.js'], 'other tools and events are ignored');
});

test('flow source caps the list and resets on SessionStart', () => {
  const store = new StatusStore([flowSource]);
  for (let i = 0; i < TOUCHED_MAX + 5; i++) store.apply(pre('Read', { file_path: `/f${i}` }));
  assert.equal(touched(store).length, TOUCHED_MAX);
  assert.equal(touched(store)[0], '/f5', 'the oldest are dropped');
  store.apply(hook('SessionStart'));
  assert.equal(touched(store), undefined);
  let emits = 0;
  store.on('pane', () => emits++);
  store.apply(hook('SessionStart'));
  assert.equal(emits, 0, 'nothing to reset');
});

const node = (id, ...files) => ({ id, label: id, files });
const feat = {
  path: '/proj/.claude-team/flows/feat.json',
  nodes: [node('ui', '/proj/app.js'), node('api', '/proj/http.js', '/proj/shared.js'), node('store', '/proj/store.js', '/proj/shared.js')],
  edges: [['ui', 'api'], ['api', 'store']],
};
const other = { path: '/proj/.claude-team/flows/other.json', nodes: [node('x', '/proj/x.js'), node('y', '/proj/shared.js')], edges: [] };
const flows = [feat, other];

test('linkFlow: no touched files, no charts or no match gives null', () => {
  assert.equal(linkFlow([], flows), null);
  assert.equal(linkFlow(['/proj/app.js'], []), null);
  assert.equal(linkFlow(['/elsewhere.js'], flows), null);
  assert.equal(linkFlow(), null);
});

test('linkFlow: a node file links the chart and makes that node active', () => {
  assert.deepEqual(linkFlow(['/proj/app.js'], flows), { flow: feat, activeId: 'ui', visited: ['ui'] });
});

test('linkFlow: the chart file alone links the chart with no active node', () => {
  assert.deepEqual(linkFlow([feat.path], flows), { flow: feat, activeId: null, visited: [] });
});

test('linkFlow: the newest node file is active, others are visited in chart order', () => {
  const link = linkFlow(['/proj/store.js', '/proj/app.js', feat.path, '/proj/http.js'], flows);
  assert.equal(link.activeId, 'api');
  assert.deepEqual(link.visited, ['ui', 'api', 'store']);
});

test('linkFlow: a file outside every chart keeps the previous active node', () => {
  const link = linkFlow(['/proj/app.js', '/proj/README.md'], flows);
  assert.equal(link.flow, feat);
  assert.equal(link.activeId, 'ui');
});

test('linkFlow: the newest matching file decides between charts', () => {
  assert.equal(linkFlow(['/proj/app.js', '/proj/x.js'], flows).flow, other);
  assert.equal(linkFlow(['/proj/x.js', '/proj/app.js'], flows).flow, feat);
});

test('linkFlow: a file in two charts picks the first chart, and its first node', () => {
  const link = linkFlow(['/proj/shared.js'], flows);
  assert.equal(link.flow, feat);
  assert.equal(link.activeId, 'api', 'first node that lists the file');
  assert.deepEqual(link.visited, ['api'], 'only the first owner counts as visited');
});
