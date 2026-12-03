import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POSES, WRAP_UP_PCT, botMarkup, hueFor, plantStage } from '../public/bot.js';
import { LANES } from '../public/overview.js';

test('every lane has a pose', () => {
  for (const lane of LANES) assert.ok(POSES[lane.id], `pose for ${lane.id}`);
});

test('hueFor is stable per project, in range, and differs between projects', () => {
  assert.equal(hueFor('/Users/me/Code/a'), hueFor('/Users/me/Code/a'));
  for (const p of ['', '/', '/Users/me/Code/knowledge-map', 'ü/emoji/🤖', undefined, null]) {
    const h = hueFor(p);
    assert.ok(Number.isInteger(h) && h >= 0 && h < 360, `${p} → ${h}`);
  }
  const hues = new Set(['api-server', 'claude-team', 'knowledge-map', 'notes', 'blog'].map((n) => hueFor(`/Users/me/Code/${n}`)));
  assert.ok(hues.size >= 4, 'projects mostly get their own colour');
});

test('each pose draws its own giveaway: keyboard, thumbs up, bubble, zzz', () => {
  assert.match(botMarkup('working', 10), /class="keyboard"/);
  assert.match(botMarkup('done', 10), /class="wave"/);
  assert.match(botMarkup('needs', 10), /class="bubble"/);
  assert.match(botMarkup('stopped', 10), /class="zzz"/);
  assert.doesNotMatch(botMarkup('working', 10), /bubble|zzz/);
});

test('lane class and hue are set; odd input is made safe', () => {
  assert.match(botMarkup('needs', 123), /class="bot bot-needs stage-sprout"/);
  assert.match(botMarkup('needs', 123), /--hue:123/);
  assert.match(botMarkup('mystery', 5), /class="bot bot-working /, 'unknown lane → working pose');
  assert.match(botMarkup('done', 725), /--hue:5/, 'hue wraps');
  assert.match(botMarkup('done', 'x"><script>'), /--hue:0/, 'non-numeric hue cannot inject markup');
  assert.doesNotMatch(botMarkup('done', 'x"><script>'), /<script/);
  assert.doesNotMatch(botMarkup('done', 5, 'x"><script>'), /<script/, 'odd context cannot inject markup');
});

test('the plant grows with context used: sprout, leafy, bush, then a tree at the wrap-up mark', () => {
  assert.equal(plantStage(0), 'sprout');
  assert.equal(plantStage(29.9), 'sprout');
  assert.equal(plantStage(30), 'leafy');
  assert.equal(plantStage(45), 'bush');
  assert.equal(plantStage(WRAP_UP_PCT - 0.1), 'bush');
  assert.equal(plantStage(WRAP_UP_PCT), 'tree');
  assert.equal(plantStage(100), 'tree');
  for (const odd of [undefined, null, NaN, 'x', -5]) assert.equal(plantStage(odd), 'sprout', String(odd));
  assert.match(botMarkup('working', 10, 75), /class="plant plant-tree"/);
  assert.match(botMarkup('working', 10), /class="plant plant-sprout"/, 'no context yet: a sprout');
});

test('the plant follows the mood: flowers only when happy, a curl when asking', () => {
  for (const pct of [0, 35, 50, 80]) {
    assert.match(botMarkup('done', 10, pct), /class="flower"/, `done at ${pct}%`);
    for (const lane of ['working', 'needs', 'questions', 'stopped']) assert.doesNotMatch(botMarkup(lane, 10, pct), /class="flower"/, `${lane} at ${pct}%`);
    assert.match(botMarkup('questions', 10, pct), /class="curl"/);
  }
});
