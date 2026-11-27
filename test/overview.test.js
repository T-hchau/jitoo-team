import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LANES, formatDuration, groupByLane, laneOf, sparkPoints, summaryOf, tokensOf } from '../public/overview.js';

const lane = (id) => LANES.find((l) => l.id === id);

test('statuses map to lanes, most urgent first', () => {
  assert.deepEqual(LANES.map((l) => l.id), ['needs', 'done', 'working', 'stopped']);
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
    [['needs', ['b']], ['done', []], ['working', ['a', 'c']], ['stopped', ['d']]]);
});

test('tokensOf reads the latest total', () => {
  assert.equal(tokensOf({ tokenHistory: [1, 5, 9] }), 9);
  assert.equal(tokensOf({}), 0);
  assert.equal(tokensOf(undefined), 0);
});
