import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ZOOM_MAX, ZOOM_MIN, parseZoom, setupZoom, stepOnGrid, stepZoom, termFontSize, zoomKey } from '../public/zoom.js';

test('stepZoom moves by 10% without float drift and stays in range', () => {
  assert.equal(stepZoom(1, 1), 1.1);
  assert.equal(stepZoom(1.1, 1), 1.2);
  assert.equal(stepZoom(0.9, -1), ZOOM_MIN);
  assert.equal(stepZoom(ZOOM_MIN, -1), ZOOM_MIN);
  assert.equal(stepZoom(ZOOM_MAX, 1), ZOOM_MAX);
  let z = 1;
  for (let i = 0; i < 7; i++) z = stepZoom(z, 1);
  assert.equal(z, 1.7, 'repeated steps stay on round numbers');
});

test('parseZoom accepts stored numbers, clamps, and defaults to 1', () => {
  assert.equal(parseZoom('1.3'), 1.3);
  assert.equal(parseZoom('9'), ZOOM_MAX);
  assert.equal(parseZoom('0.1'), ZOOM_MIN);
  for (const bad of [null, undefined, '', 'big', 'NaN', 'Infinity']) assert.equal(parseZoom(bad), 1, String(bad));
});

test('terminal font follows zoom', () => {
  assert.equal(termFontSize(1), 13);
  assert.equal(termFontSize(1.5), 20);
  assert.equal(termFontSize(ZOOM_MIN), 10);
});

test('zoomKey recognises Cmd/Ctrl + = + - 0 only', () => {
  assert.equal(zoomKey({ metaKey: true, key: '=' }), 1);
  assert.equal(zoomKey({ ctrlKey: true, key: '+' }), 1);
  assert.equal(zoomKey({ metaKey: true, key: '-' }), -1);
  assert.equal(zoomKey({ metaKey: true, key: '0' }), 0);
  assert.equal(zoomKey({ key: '=' }), null, 'no modifier: typed into the terminal');
  assert.equal(zoomKey({ metaKey: true, altKey: true, key: '=' }), null);
  assert.equal(zoomKey({ ctrlKey: true, key: 'c' }), null, 'Ctrl+C still reaches Claude');
});

test('setupZoom restores, steps, saves, disables at the limits and handles shortcuts', () => {
  const button = () => Object.assign(new EventTarget(), { textContent: '', disabled: false });
  const out = button(); const reset = button(); const inn = button();
  const saved = new Map([['claude-team:zoom', '1.9']]);
  const storage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) };
  const applied = [];
  globalThis.window = new EventTarget();
  try {
    setupZoom({ out, reset, inn, storage, apply: (z) => applied.push(z) });
    assert.deepEqual(applied, [1.9]);
    assert.equal(reset.textContent, '190%');
    inn.dispatchEvent(new Event('click'));
    assert.equal(applied.at(-1), 2);
    assert.equal(inn.disabled, true);
    assert.equal(saved.get('claude-team:zoom'), '2');
    const key = Object.assign(new Event('keydown'), { metaKey: true, key: '-' });
    window.dispatchEvent(key);
    assert.equal(applied.at(-1), 1.9);
    reset.dispatchEvent(new Event('click'));
    assert.equal(applied.at(-1), 1);
    assert.equal(inn.disabled, false);
  } finally {
    delete globalThis.window;
  }
});

test('stepOnGrid: one step to the next multiple, within range', () => {
  const range = { min: 1, max: 2, step: 0.25 };
  assert.equal(stepOnGrid(1, 1, range), 1.25);
  assert.equal(stepOnGrid(1.1, 1, range), 1.25, 'between multiples, up goes to the next one');
  assert.equal(stepOnGrid(1.1, -1, range), 1, 'and down to the one below');
  assert.equal(stepOnGrid(2, 1, range), 2);
  assert.equal(stepOnGrid(1, -1, range), 1);
});
