// Zoom: one number (1 = 100%) that scales the dashboard text and the terminal font.

export const ZOOM_MIN = 0.8;
export const ZOOM_MAX = 2;
export const ZOOM_STEP = 0.1;
export const BASE_TERM_FONT = 13;
const STORAGE_KEY = 'claude-team:zoom';

const clamp = (z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 10) / 10));

/**
 * One `step` up (dir > 0) or down (dir < 0) from `value` to the next multiple of `step`, kept
 * within [min, max] and free of float drift. A value between multiples (after a pinch) goes to
 * the nearest one in that direction. Shared by the text zoom and the chart zoom.
 */
export function stepOnGrid(value, dir, { min, max, step }) {
  const n = value / step;
  const i = dir > 0 ? Math.floor(n + 1e-9) + 1 : Math.ceil(n - 1e-9) - 1;
  return Math.min(max, Math.max(min, Math.round(i * step * 1000) / 1000));
}

/** Next zoom one step up (+1) or down (-1), kept within range and free of float drift. */
export const stepZoom = (zoom, direction) => stepOnGrid(zoom, direction, { min: ZOOM_MIN, max: ZOOM_MAX, step: ZOOM_STEP });

/** Stored value → zoom; anything missing or invalid gives 1. */
export function parseZoom(raw) {
  const z = Number(raw);
  return raw !== null && raw !== undefined && raw !== '' && Number.isFinite(z) ? clamp(z) : 1;
}

/** Terminal font size in px for a zoom level. */
export const termFontSize = (zoom) => Math.round(BASE_TERM_FONT * zoom);

/** Cmd/Ctrl + '=', '+', '-', '0' → +1, -1 or 0 (reset); null for any other key. */
export function zoomKey(e) {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return null;
  if (e.key === '=' || e.key === '+') return 1;
  if (e.key === '-' || e.key === '_') return -1;
  if (e.key === '0') return 0;
  return null;
}

/**
 * Wire the A− / % / A+ controls and shortcuts. `apply(zoom)` is called with the starting zoom
 * and on every change; the value is saved in localStorage.
 */
export function setupZoom({ out, reset, inn, apply, storage = localStorage }) {
  let zoom = parseZoom(storage.getItem(STORAGE_KEY));
  const set = (next) => {
    zoom = next;
    storage.setItem(STORAGE_KEY, String(zoom));
    reset.textContent = `${Math.round(zoom * 100)}%`;
    out.disabled = zoom <= ZOOM_MIN;
    inn.disabled = zoom >= ZOOM_MAX;
    apply(zoom);
  };
  out.addEventListener('click', () => set(stepZoom(zoom, -1)));
  inn.addEventListener('click', () => set(stepZoom(zoom, 1)));
  reset.addEventListener('click', () => set(1));
  // Capture phase, so the shortcut works even while a terminal has focus.
  window.addEventListener('keydown', (e) => {
    const dir = zoomKey(e);
    if (dir === null) return;
    e.preventDefault();
    e.stopPropagation();
    set(dir === 0 ? 1 : stepZoom(zoom, dir));
  }, true);
  set(zoom);
}
