import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CELEBRATE_MS, LANES, actionsFor, atPrompt, justFinished, filterByLane, pausedSession, formatDuration, groupByLane, laneOf, sparkPoints, summaryOf, tokensOf } from '../public/overview.js';

const lane = (id) => LANES.find((l) => l.id === id);

test('statuses map to lanes, most urgent first', () => {
  assert.deepEqual(LANES.map((l) => l.id), ['needs', 'questions', 'done', 'working', 'stopped']);
  assert.deepEqual(LANES.map((l) => l.label), ['Needs you', 'Questions', 'Done', 'Working', 'Off duty']);
  assert.equal(laneOf({ status: 'needs-input' }).id, 'needs');
  assert.equal(laneOf({ status: 'idle' }).id, 'done');
  assert.equal(laneOf({ status: 'working' }).id, 'working');
  assert.equal(laneOf({ status: 'starting' }).id, 'working');
  assert.equal(laneOf({ status: 'ended' }).id, 'stopped');
  assert.equal(laneOf({ status: 'exited' }).id, 'stopped');
});

test('unknown or missing status falls back to working; a dead process is always stopped', () => {
  assert.equal(laneOf({}).id, 'working');
  assert.equal(laneOf(undefined).id, 'working');
  assert.equal(laneOf({ status: 'mystery' }).id, 'working');
  assert.equal(laneOf({ status: 'needs-input' }, true).id, 'stopped');
});

test('summary picks the most telling field for the lane', () => {
  const s = { tasks: { current: 'Building cards' }, activity: 'Editing app.js', lastPrompt: 'Build the overview' };
  assert.deepEqual(summaryOf(s, lane('working')), { verb: 'Working on', text: 'Building cards' });
  assert.deepEqual(summaryOf(s, lane('needs')), { verb: 'Blocked on', text: 'Editing app.js' });
  assert.deepEqual(summaryOf(s, lane('done')), { verb: 'Finished', text: '“Build the overview”' });
});

test('summary falls back down the chain and is null when nothing is known', () => {
  assert.equal(summaryOf({ activity: 'Reading x' }, lane('working')).text, 'Reading x');
  assert.equal(summaryOf({ lastPrompt: 'hi' }, lane('working')).text, '“hi”');
  assert.equal(summaryOf({ tasks: { current: null } }, lane('working')), null);
  assert.equal(summaryOf({}, lane('stopped')), null);
  assert.equal(summaryOf(undefined, lane('done')), null);
});

test('formatDuration', () => {
  assert.deepEqual([-5, 0, 42_000, 60_000, 600_000, 3_600_000, 5_400_000, 86_400_000, 90_000_000].map(formatDuration),
    ['0s', '0s', '42s', '1m', '10m', '1h', '1h 30m', '1d', '1d 1h']);
});

test('sparkPoints scales into the box and handles flat or short series', () => {
  assert.equal(sparkPoints([], 100, 20), '');
  assert.equal(sparkPoints([5], 100, 20), '');
  assert.equal(sparkPoints(null, 100, 20), '');
  assert.equal(sparkPoints([0, 10], 100, 20, 0), '0.0,20.0 100.0,0.0');
  const flat = sparkPoints([7, 7, 7], 100, 20, 0).split(' ');
  assert.equal(flat.length, 3);
  assert.ok(flat.every((p) => p.endsWith(',20.0')), 'flat series sits on the baseline, no NaN');
});

test('groupByLane keeps every lane in order, empty ones included', () => {
  const groups = groupByLane([
    { id: 'a', state: { status: 'working' } },
    { id: 'b', state: { status: 'needs-input' } },
    { id: 'c', state: { status: 'working' } },
    { id: 'd', state: { status: 'idle' }, exited: true },
  ]);
  assert.deepEqual(groups.map((g) => [g.lane.id, g.items.map((s) => s.id)]),
    [['needs', ['b']], ['questions', []], ['done', []], ['working', ['a', 'c']], ['stopped', ['d']]]);
});

test('Questions lane: a tool question, or a reply question once the bot is idle', () => {
  const tool = { text: 'Which db?', from: 'tool' };
  const reply = { text: 'Ship it?', from: 'reply' };
  assert.equal(laneOf({ status: 'working', question: tool }).id, 'questions', 'AskUserQuestion runs while "working"');
  assert.equal(laneOf({ status: 'idle', question: tool }).id, 'questions');
  assert.equal(laneOf({ status: 'idle', question: reply }).id, 'questions');
  assert.equal(laneOf({ status: 'working', question: reply }).id, 'working', 'a reply question never moves a working bot');
  assert.equal(laneOf({ status: 'starting', question: reply }).id, 'working');
  assert.equal(laneOf({ status: 'needs-input', question: tool }).id, 'needs', 'a permission prompt wins');
  assert.equal(laneOf({ status: 'idle', question: tool }, true).id, 'stopped', 'a dead process is off duty');
  assert.equal(laneOf({ status: 'ended', question: tool }).id, 'stopped');
  assert.equal(laneOf({ status: 'idle', question: { from: 'other' } }).id, 'done', 'unknown source is ignored');
});

test('every state lands in exactly one lane', () => {
  const statuses = ['starting', 'working', 'idle', 'needs-input', 'ended', 'exited', 'mystery', undefined];
  const questions = [undefined, { text: 'q', from: 'tool' }, { text: 'q', from: 'reply' }];
  for (const status of statuses) for (const question of questions) for (const exited of [false, true]) {
    const n = LANES.filter((l) => l.match({ status, question }, exited)).length;
    assert.ok(n <= 1, `${status}/${question?.from}/${exited} matched ${n} lanes`);
  }
});

test('a Questions card reads "Asks: <question>"', () => {
  assert.deepEqual(summaryOf({ question: { text: 'Which db?', from: 'tool' }, lastPrompt: 'set up db' }, lane('questions')),
    { verb: 'Asks:', text: 'Which db?' });
});

test('tokensOf reads the latest total', () => {
  assert.equal(tokensOf({ tokenHistory: [1, 5, 9] }), 9);
  assert.equal(tokensOf({}), 0);
  assert.equal(tokensOf(undefined), 0);
});

const crew = [
  { id: 'w1', state: { status: 'working' } },
  { id: 'off', state: { status: 'idle' }, exited: true },
  { id: 'd1', state: { status: 'idle' } },
  { id: 'w2', state: { status: 'working' } },
  { id: 'q1', state: { status: 'idle', question: { text: 'Ship?', from: 'reply' } } },
  { id: 'n1', state: { status: 'needs-input' } },
  { id: 'w3', state: { status: 'starting' } },
];
const ids = (list) => list.map((s) => s.id);

const SORTED = ['n1', 'q1', 'd1', 'w1', 'w2', 'w3', 'off'];

test('filterByLane off: everyone, most urgent first, original order kept within a lane', () => {
  const all = filterByLane(crew, null);
  assert.equal(all.filter, null);
  assert.deepEqual(ids(all.items), SORTED);
  assert.equal(crew[0].id, 'w1', 'input is not reordered');
});

test('filterByLane on: only that lane', () => {
  const working = filterByLane(crew, 'working');
  assert.equal(working.filter, 'working');
  assert.deepEqual(ids(working.items), ['w1', 'w2', 'w3']);
  assert.deepEqual(ids(filterByLane(crew, 'stopped').items), ['off']);
});

test('filterByLane: a filter clears itself when its lane empties or is unknown', () => {
  const noneDone = crew.filter((s) => s.id !== 'd1');
  const cleared = filterByLane(noneDone, 'done');
  assert.equal(cleared.filter, null);
  assert.deepEqual(ids(cleared.items), SORTED.filter((id) => id !== 'd1'));
  assert.equal(filterByLane(crew, 'nope').filter, null);
  assert.deepEqual(filterByLane([], 'working'), { filter: null, items: [] });
});

const entry = { paneId: 'p9', cwd: '/Users/me/code/shop', claudeSessionId: 'abc', label: 'shop', updatedAt: '2026-11-27T10:00:00.000Z' };

test('pausedSession: a saved session becomes an off-duty, resumable card', () => {
  const s = pausedSession(entry);
  assert.deepEqual(s, {
    id: 'p9', name: 'shop', cwd: '/Users/me/code/shop',
    state: { claudeSessionId: 'abc', statusSince: Date.parse(entry.updatedAt) },
    exited: true, paused: true, resumable: true,
  });
  assert.equal(laneOf(s.state, s.exited).id, 'stopped');
  assert.equal(pausedSession({ ...entry, label: '' }).name, 'shop', 'falls back to the folder name');
  assert.equal(pausedSession({ ...entry, label: undefined, cwd: '/' }).name, '/');
  assert.equal(pausedSession({ ...entry, updatedAt: 'garbage' }).state.statusSince, undefined, 'bad date: no duration shown');
});

test('paused bots count as Off duty and the Off duty filter shows them with ended ones', () => {
  const list = [...crew, pausedSession(entry)];
  assert.deepEqual(ids(filterByLane(list, 'stopped').items), ['off', 'p9']);
  assert.deepEqual(ids(filterByLane(list, null).items).at(-1), 'p9', 'last in the grid');
});

test('actionsFor: each card offers only what fits its case', () => {
  const offered = (s) => actionsFor(s).map((a) => a.id);
  assert.deepEqual(offered(pausedSession(entry)), ['resume', 'forget'], 'paused: resume or forget');
  assert.deepEqual(offered({ exited: true, resumable: true }), ['resume'], 'ended with a known conversation');
  assert.deepEqual(offered({ exited: true, resumable: false }), [], 'ended, conversation unknown');
  assert.deepEqual(offered({ state: { status: 'working' } }), [], 'running bots get no buttons');
  assert.deepEqual(offered(undefined), []);
});

test('atPrompt: idle, alive and no dialog open', () => {
  assert.equal(atPrompt({ status: 'idle' }), true);
  assert.equal(atPrompt({ status: 'idle', question: { from: 'reply' } }), true, 'a question in its reply: the prompt is free');
  assert.equal(atPrompt({ status: 'idle', question: { from: 'tool' } }), false, 'keys would answer the dialog');
  for (const status of ['starting', 'working', 'needs-input', 'ended', 'exited', undefined]) assert.equal(atPrompt({ status }), false, String(status));
  assert.equal(atPrompt({ status: 'idle' }, true), false, 'process gone');
  assert.equal(atPrompt(undefined), false);
});

test('Draw project graph: offered to an idle bot whose project has no graph yet', () => {
  const offered = (s) => actionsFor(s).map((a) => a.id);
  const idle = { state: { status: 'idle' }, charts: { feature: null, project: null } };
  assert.deepEqual(offered(idle), ['graph']);
  assert.deepEqual(offered({ ...idle, charts: undefined }), ['graph'], 'no charts known at all');
  assert.deepEqual(offered({ ...idle, charts: { project: { nodes: [] } } }), ['fix-graph'], 'the graph exists: fix it instead');
  assert.deepEqual(offered({ ...idle, state: { status: 'working' } }), [], 'busy: ask once it is done');
  assert.deepEqual(offered({ ...idle, state: { status: 'needs-input' } }), []);
  assert.deepEqual(offered(pausedSession(entry)), ['resume', 'forget'], 'paused: resume it first');
  const calls = [];
  actionsFor(idle)[0].run({ drawGraph: (s) => calls.push(s) }, idle);
  assert.deepEqual(calls, [idle]);
});

test('Fix graph: offered to an idle bot that has a graph, never together with Draw project graph', () => {
  const offered = (s) => actionsFor(s).map((a) => a.id);
  const idle = { state: { status: 'idle' }, charts: { feature: null, project: { nodes: [] } } };
  assert.deepEqual(offered(idle), ['fix-graph']);
  assert.deepEqual(offered({ ...idle, charts: { project: null } }), ['graph'], 'no graph: draw it instead');
  assert.deepEqual(offered({ ...idle, state: { status: 'working' } }), [], 'busy');
  assert.deepEqual(offered({ ...idle, state: { status: 'needs-input' } }), [], 'a prompt would take the keys');
  assert.deepEqual(offered({ ...idle, exited: true }), [], 'ended');
  for (const status of ['idle', 'working', 'needs-input']) {
    for (const project of [null, { nodes: [] }]) {
      const ids = offered({ state: { status }, charts: { project } });
      assert.ok(!(ids.includes('graph') && ids.includes('fix-graph')), `${status} ${!!project}`);
    }
  }
  const calls = [];
  actionsFor(idle)[0].run({ fixGraph: (s) => calls.push(s) }, idle);
  assert.deepEqual(calls, [idle]);
});

test('card actions call the matching handler with the session, and tolerate a missing one', () => {
  const s = pausedSession(entry);
  const calls = [];
  const handlers = { resume: (x) => calls.push(['resume', x.id]), forget: (x) => calls.push(['forget', x.id]) };
  for (const a of actionsFor(s)) a.run(handlers, s);
  assert.deepEqual(calls, [['resume', 'p9'], ['forget', 'p9']]);
  for (const a of actionsFor(s)) assert.doesNotThrow(() => a.run({}, s));
});

test('justFinished: a bot celebrates for a few seconds after it lands in Done', () => {
  const done = { status: 'idle', statusSince: 10_000 };
  assert.equal(justFinished(done, 10_000), true, 'the moment it finishes');
  assert.equal(justFinished(done, 10_000 + CELEBRATE_MS - 1), true, 'just inside the window');
  assert.equal(justFinished(done, 10_000 + CELEBRATE_MS), false, 'the window has passed');
  assert.equal(justFinished(done, 9_000), false, 'a clock behind statusSince is not a finish');
});

test('justFinished: only the Done lane, and only with a known statusSince', () => {
  const now = 10_500;
  assert.equal(justFinished({ status: 'working', statusSince: 10_000 }, now), false);
  assert.equal(justFinished({ status: 'needs-input', statusSince: 10_000 }, now), false);
  assert.equal(justFinished({ status: 'idle', statusSince: 10_000, question: { text: 'OK?', from: 'reply' } }, now), false, 'a question is not done');
  assert.equal(justFinished({ status: 'idle', statusSince: 10_000 }, now, true), false, 'a dead process is off duty');
  assert.equal(justFinished({ status: 'idle' }, now), false, 'no statusSince');
  assert.equal(justFinished(undefined, now), false);
});
