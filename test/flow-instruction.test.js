import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOTE_MAX, cleanNote, fixRequest, flowInstruction, flowsDir, graphRequest, projectFile } from '../src/flow-instruction.js';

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

const RULES = [
  /"files" lists files, not folders/,
  /An edge means data flowing to the part that uses it/,
  /only because one part imports another's code/,
  /only passes data on .* is not a stop/,
  /A real loop .* stays/,
  /Before saving, check and fix what fails/,
];
const CHECKS = [
  'every edge is data its target uses',
  'no edge exists only because of an import',
  'no edge stops at a part that only passes that data on',
  'every listed file exists',
  'every source file that runs belongs to a part',
  'no tests, docs or config parts',
];
const count = (text, part) => text.split(part).length - 1;

test('both texts carry every stricter graph rule and self-check item exactly once', () => {
  for (const text of [flowInstruction('/p'), graphRequest('/p')]) {
    for (const rule of RULES) assert.equal((text.match(new RegExp(rule.source, 'g')) || []).length, 1, rule.source);
    for (const check of CHECKS) assert.equal(count(text, check), 1, check);
  }
});

test('the project graph format asks for an about line and says what the check flags', () => {
  for (const text of [flowInstruction('/p'), graphRequest('/p')]) {
    assert.ok(text.includes('"about"'));
    assert.match(text, /loops, hubs/);
  }
});

/** Everything after a request's own opening lines: the shared rules. */
const rulesOf = (text) => text.slice(text.indexOf('- Nodes are main parts'));

test('graphRequest keeps its text: its first line, then the shared rules', () => {
  const text = graphRequest('/p');
  assert.ok(text.startsWith("Please draw the project graph for the Jitoo Team dashboard: look around the project, then write /p/.claude-team/project.json (JSON only) with the project's main parts and how they feed each other.\n- Nodes are main parts"));
  assert.ok(text.endsWith("Don't change any other file."));
});

test('fixRequest names the graph and the note, then carries the same rules as graphRequest', () => {
  const text = fixRequest('/Users/x/My Project', 'server is drawn as a stop');
  assert.ok(text.startsWith('Please fix the project graph at /Users/x/My Project/.claude-team/project.json.'));
  assert.ok(text.includes("What's wrong: server is drawn as a stop"));
  assert.ok(!text.includes('Check it again'));
  assert.match(text, /Keep what is right and change only what breaks a rule or what the note names/);
  assert.equal(rulesOf(text), rulesOf(graphRequest('/Users/x/My Project')));
});

test('fixRequest with a blank note asks to check the graph again', () => {
  for (const text of [fixRequest('/p', ''), fixRequest('/p')]) {
    assert.match(text, /Check it again against the rules below/);
    assert.ok(!text.includes("What's wrong"));
  }
});

test('cleanNote trims, turns control characters into spaces, caps the length and blanks non-strings', () => {
  assert.equal(cleanNote('  server is a stop \n'), 'server is a stop');
  assert.equal(cleanNote('a\x1b[201~b\rc\x00d\x7fe\x9bf'), 'a [201~b c d e f', 'no ESC can end the paste early');
  assert.equal(cleanNote('x'.repeat(NOTE_MAX + 50)).length, NOTE_MAX);
  assert.equal(cleanNote(' '.repeat(5) + 'y'.repeat(NOTE_MAX)), 'y'.repeat(NOTE_MAX), 'trimmed before the cap');
  assert.equal(cleanNote('Ünïcode → ok'), 'Ünïcode → ok');
  for (const bad of [undefined, null, 42, {}, ['x'], true]) assert.equal(cleanNote(bad), '', String(bad));
  assert.equal(cleanNote('\x1b\x1b'), '');
});
