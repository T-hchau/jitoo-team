import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POSES, botMarkup, hueFor } from '../public/bot.js';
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

test('each pose draws its own giveaway: laptop, wave, bubble, zzz', () => {
  assert.match(botMarkup('working', 10), /class="laptop"/);
  assert.match(botMarkup('done', 10), /arm-wave/);
  assert.match(botMarkup('needs', 10), /class="bubble"/);
  assert.match(botMarkup('stopped', 10), /class="zzz"/);
  assert.doesNotMatch(botMarkup('working', 10), /bubble|zzz/);
});

test('lane class and hue are set; odd input is made safe', () => {
  assert.match(botMarkup('needs', 123), /class="bot bot-needs"/);
  assert.match(botMarkup('needs', 123), /--hue:123/);
  assert.match(botMarkup('mystery', 5), /class="bot bot-working"/, 'unknown lane → working pose');
  assert.match(botMarkup('done', 725), /--hue:5/, 'hue wraps');
  assert.match(botMarkup('done', 'x"><script>'), /--hue:0/, 'non-numeric hue cannot inject markup');
  assert.doesNotMatch(botMarkup('done', 'x"><script>'), /<script/);
});
