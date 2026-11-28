import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flowInstruction, flowsDir } from '../src/flow-instruction.js';
import { claudeLauncher } from '../server.js';

const ID = '12345678-90ab-cdef-1234-567890abcdef';
const ctx = { paneId: 'p', cwd: '/Users/x/My Project', serverUrl: 'u', token: 't' };
const promptFlags = (args) => args.filter((a) => a === '--append-system-prompt').length;
const promptOf = (args) => args[args.indexOf('--append-system-prompt') + 1];

test('flowsDir is .claude-team/flows inside the folder', () => {
  assert.equal(flowsDir('/a/b'), '/a/b/.claude-team/flows');
  assert.equal(flowsDir('/a/b/'), '/a/b/.claude-team/flows');
});

test('instruction names the absolute flows folder, reuse rule and file format', () => {
  const text = flowInstruction('/Users/x/My Project');
  assert.match(text, /\/Users\/x\/My Project\/\.claude-team\/flows\/<feature-slug>\.json/);
  assert.match(text, /already exists/);
  assert.match(text, /before editing/);
  for (const key of ['"feature"', '"nodes"', '"id"', '"label"', '"files"', '"edges"']) assert.ok(text.includes(key), key);
});

test('the format example in the instruction is valid JSON with edges between its own nodes', () => {
  const line = flowInstruction('/p').split('\n').find((l) => l.trim().startsWith('{'));
  const flow = JSON.parse(line);
  const ids = new Set(flow.nodes.map((n) => n.id));
  for (const [from, to] of flow.edges) assert.ok(ids.has(from) && ids.has(to));
});

test('claudeLauncher appends the flow instruction once, for new and resumed panes', () => {
  const launch = claudeLauncher('/usr/bin/claude');
  for (const args of [launch(ctx).args, launch({ ...ctx, resumeId: ID }).args]) {
    assert.equal(promptFlags(args), 1);
    assert.equal(promptOf(args), flowInstruction(ctx.cwd));
  }
  assert.deepEqual(launch({ ...ctx, resumeId: ID }).args.slice(0, 2), ['--resume', ID]);
});

test('each pane gets the instruction for its own folder', () => {
  const launch = claudeLauncher('/usr/bin/claude');
  assert.match(promptOf(launch({ ...ctx, cwd: '/other' }).args), /\/other\/\.claude-team\/flows/);
});
