import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flowInstruction, flowsDir, graphRequest, projectFile } from '../src/flow-instruction.js';

test('graphRequest names the file, carries the graph format and keeps other files untouched', () => {
  const text = graphRequest('/Users/x/My Project');
  assert.ok(text.includes('/Users/x/My Project/.claude-team/project.json'));
  assert.ok(text.includes('relative to /Users/x/My Project'));
  assert.match(text, /Don't change any other file/);
  const [example] = text.split('\n').filter((l) => l.trim().startsWith('{')).map((l) => JSON.parse(l));
  assert.equal(example.feature, 'Project', 'the same example as the instruction, valid JSON');
  assert.ok(flowInstruction('/p').includes(text.split('\n').find((l) => l.trim().startsWith('{'))), 'one shared format');
});
import { claudeLauncher } from '../server.js';

const ID = '12345678-90ab-cdef-1234-567890abcdef';
const ctx = { paneId: 'p', cwd: '/Users/x/My Project', serverUrl: 'u', token: 't' };

test('flowsDir is .claude-team/flows inside the folder', () => {
  assert.equal(flowsDir('/a/b'), '/a/b/.claude-team/flows');
  assert.equal(flowsDir('/a/b/'), '/a/b/.claude-team/flows');
});

test('instruction names the absolute flows folder, reuse rule and file format', () => {
  const text = flowInstruction('/Users/x/My Project');
  assert.match(text, /\/Users\/x\/My Project\/\.claude-team\/flows\/<feature-slug>\.json/);
  assert.match(text, /already exists/);
  assert.match(text, /before editing/);
  assert.match(text, /When the feature is committed, delete its chart file/);
  for (const key of ['"feature"', '"nodes"', '"id"', '"label"', '"files"', '"edges"']) assert.ok(text.includes(key), key);
});

const examples = (text) => text.split('\n').filter((l) => l.trim().startsWith('{')).map((l) => JSON.parse(l));

test('both format examples (feature chart, project graph) are valid JSON with edges between their own nodes', () => {
  const found = examples(flowInstruction('/p'));
  assert.equal(found.length, 2);
  for (const flow of found) {
    const ids = new Set(flow.nodes.map((n) => n.id));
    for (const [from, to] of flow.edges) assert.ok(ids.has(from) && ids.has(to));
  }
});

test('projectFile is .claude-team/project.json inside the folder', () => {
  assert.equal(projectFile('/a/b'), '/a/b/.claude-team/project.json');
});

test('instruction names the absolute project.json and asks each feature chart for a part', () => {
  const text = flowInstruction('/Users/x/My Project');
  assert.ok(text.includes('/Users/x/My Project/.claude-team/project.json'));
  assert.match(text, /"part"/);
  assert.match(text, /missing/, 'create the graph when it does not exist yet');
  const [feature, project] = examples(text);
  assert.ok(project.nodes.some((n) => n.id === feature.part), 'the feature example names a part of the project example');
});

test('claudeLauncher gives new and resumed panes their folder for the SessionStart hook', () => {
  const launch = claudeLauncher('/usr/bin/claude');
  for (const { args, env } of [launch(ctx), launch({ ...ctx, resumeId: ID })]) {
    assert.equal(env.CLAUDE_TEAM_CWD, ctx.cwd);
    assert.ok(!args.includes('--append-system-prompt'), 'not used: it does not reach resumed sessions');
  }
  assert.equal(launch({ ...ctx, cwd: '/other' }).env.CLAUDE_TEAM_CWD, '/other');
});

test('the project graph format asks for an about line and says what the check flags', () => {
  for (const text of [flowInstruction('/p'), graphRequest('/p')]) {
    assert.ok(text.includes('"about"'));
    assert.match(text, /loops, hubs/);
  }
});
