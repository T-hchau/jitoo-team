// Pure helpers for the sidebar + main layout: which mode the page is in, how the sidebar groups
// bots, how many columns the dashboard grid has, the chart redraw key, the saved view settings.
// No DOM here, so the page and the tests share it.
import { LANES, laneOf } from './overview.js';
import { stepOnGrid } from './zoom.js';

/** 'bot' while the open id is a bot that still has a terminal, else the dashboard. */
export const modeOf = (openId, ids) => (openId && ids.includes(openId) ? 'bot' : 'dashboard');

const laneRank = (s) => LANES.indexOf(laneOf(s.state, s.exited));

/**
 * The sidebar's content: bots with a running or finished-but-open process grouped by folder
 * (most urgent bot first inside a group, most urgent group first), then `off`: every bot in the
 * Off duty lane, in one list. Input order breaks ties.
 * @returns {{ groups: { cwd: string, name: string, items: object[] }[], off: object[] }}
 */
export function groupByFolder(sessions) {
  const stopped = LANES.indexOf(LANES.find((l) => l.id === 'stopped'));
  const ranked = sessions.map((s, i) => ({ s, i, rank: laneRank(s) }));
  const byRank = (a, b) => a.rank - b.rank || a.i - b.i;
  const off = ranked.filter((r) => r.rank === stopped).sort(byRank).map((r) => r.s);
  const groups = [];
  for (const r of ranked.filter((x) => x.rank !== stopped).sort(byRank)) {
    let group = groups.find((g) => g.cwd === r.s.cwd);
    if (!group) groups.push((group = { cwd: r.s.cwd, name: r.s.cwd.split('/').filter(Boolean).pop() ?? '/', items: [] }));
    group.items.push(r.s);
  }
  return { groups, off };
}

/** Columns and rows of the dashboard grid for `n` tiles, and whether it scrolls inside the main area. */
export function gridShape(n) {
  // Wide tiles keep the left-to-right charts readable: one column for 1-2 bots, two for 3-4, three after that.
  const cols = n <= 2 ? 1 : n <= 4 ? 2 : 3;
  return { cols, rows: Math.ceil(n / cols), scroll: n > 6 };
}

/** The newest `n` recent actions ({ text, at }, newest first). */
export const lastActions = (recent, n = 3) => (Array.isArray(recent) ? recent.slice(0, n) : []);

/**
 * What a drawn chart depends on: its kind, the chart itself, the lit step, the visited steps and
 * whether dots run and which way it runs. Same key, same drawing: the page redraws only when it changes, never because
 * the terminal printed something.
 */
export const chartKey = (kind, link, live, vertical = false) => (link ? `${kind}|${live ? 1 : 0}|${vertical ? 'v' : 'h'}|${link.activeId}|${link.visited.join()}|${JSON.stringify(link.flow)}` : '');

/** The chart kinds a bot has, feature first: used to lay out the one-bot dashboard. */
export const kindsOf = (charts) => ['feature', 'project'].filter((k) => charts?.[k]);

/** Which chart the bot view shows: the user's pick ('feature'|'project') if the bot has it, else the automatic one. */
export const pickChart = (charts, pick, auto) => (pick === 'hide' ? null : charts?.[pick] ? pick : charts?.[auto] ? auto : kindsOf(charts)[0] ?? null);

export const VIEW_KEY = 'claude-team:view';
export const VIEW_DEFAULTS = Object.freeze({ sidebar: true, chart: 'auto', split: 0.4, pos: 'bottom', side: 430 });
/** The bot list's width in px, dragged at its right edge. */
export const SIDE_RANGE = { min: 300, max: 720 };
export const clampSide = (px) => Math.round(Math.min(SIDE_RANGE.max, Math.max(SIDE_RANGE.min, px)));
/** Where the chart sits beside the terminal. Left and right are tall and narrow, so the chart runs top to bottom. */
export const CHART_POSITIONS = ['top', 'bottom', 'left', 'right'];
export const isSideways = (pos) => pos === 'left' || pos === 'right';
const CHART_PICKS = ['auto', 'feature', 'project', 'hide'];

/** The saved view settings; anything missing or corrupt falls back to the defaults. */
export function loadView(storage) {
  let saved = null;
  try {
    saved = JSON.parse(storage?.getItem(VIEW_KEY) ?? 'null');
  } catch {
    // a corrupt value: use the defaults
  }
  const s = saved && typeof saved === 'object' ? saved : {};
  return {
    sidebar: typeof s.sidebar === 'boolean' ? s.sidebar : VIEW_DEFAULTS.sidebar,
    chart: CHART_PICKS.includes(s.chart) ? s.chart : VIEW_DEFAULTS.chart,
    split: Number.isFinite(s.split) ? Math.min(0.7, Math.max(0.2, s.split)) : VIEW_DEFAULTS.split,
    pos: CHART_POSITIONS.includes(s.pos) ? s.pos : VIEW_DEFAULTS.pos,
    side: Number.isFinite(s.side) ? clampSide(s.side) : VIEW_DEFAULTS.side,
  };
}

/** Save the view settings; a full or blocked storage is ignored. */
export function saveView(storage, view) {
  try {
    storage?.setItem(VIEW_KEY, JSON.stringify(view));
  } catch {
    // not saved: the view still works
  }
}

/** The project part whose files include `file` (an absolute path; part files are relative to `cwd` or absolute), or null. */
export function partOf(file, project, cwd = '') {
  const rel = cwd && file.startsWith(`${cwd}/`) ? file.slice(cwd.length + 1) : file;
  const part = project?.nodes?.find((n) => n.files.some((f) => f === file || f === rel));
  return part ? { id: part.id, label: part.label } : null;
}

/**
 * Files touched, most edited first (then most read, then most recent): [{ path, rel, part, reads, edits }].
 * `files` is the server's { [absolute path]: { reads, edits } }, oldest first.
 */
export function filesList(files, project, cwd = '') {
  return Object.entries(files ?? {})
    .map(([path, c], i) => ({ path, rel: cwd && path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path, part: partOf(path, project, cwd)?.label ?? null, reads: c.reads ?? 0, edits: c.edits ?? 0, i }))
    .sort((a, b) => b.edits - a.edits || b.reads - a.reads || b.i - a.i)
    .map(({ i, ...row }) => row);
}

/** "5 edits", "1 read", "2 edits · 3 reads". */
export function countsText({ reads, edits }) {
  const part = (n, word) => (n ? `${n} ${word}${n === 1 ? '' : 's'}` : null);
  return [part(edits, 'edit'), part(reads, 'read')].filter(Boolean).join(' · ');
}

/** The most recently used folders not already running a bot, newest first (the "Start another bot" list). */
export const startableFolders = (recent, running, limit = 6) => (recent ?? []).filter((p) => !running.includes(p.cwd)).slice(0, limit);

/** State fields the sidebar never draws: they change on most tool calls, so they stay out of its signature. */
const QUIET = { touchedFiles: undefined, files: undefined, recent: undefined };

/**
 * What the sidebar draws, as a string. Same string, same sidebar: the page skips the rebuild, so a
 * click is never lost to a redraw that replaced the card under the pointer.
 */
export const listSignature = (sessions, selectedId, filter) =>
  JSON.stringify([selectedId, filter, sessions.map((s) => [s.id, s.name, s.cwd, s.exited, s.paused, s.resumable, Boolean(s.charts?.project), { ...s.state, ...QUIET }])]);

/** Where the lit step sits in its chart: { n, total }, or null when no step is lit. */
export function stepOf(link) {
  const i = link ? link.flow.nodes.findIndex((n) => n.id === link.activeId) : -1;
  return i < 0 ? null : { n: i + 1, total: link.flow.nodes.length };
}

export const SPLIT_RANGE = { min: 0.2, max: 0.7 };
const clampSplit = (f) => Math.min(SPLIT_RANGE.max, Math.max(SPLIT_RANGE.min, f));
const SPLIT_PAD = 12; // the split's own padding, each side

/** The share of the split the chart takes when the divider is at point `p` ({ x, y }), for the chart on side `pos`. Kept in range. */
export function chartFraction(pos, p, rect) {
  const w = rect.width - 2 * SPLIT_PAD;
  const h = rect.height - 2 * SPLIT_PAD;
  const f = { bottom: (rect.bottom - SPLIT_PAD - p.y) / h, top: (p.y - rect.top - SPLIT_PAD) / h, right: (rect.right - SPLIT_PAD - p.x) / w }[pos] ?? (p.x - rect.left - SPLIT_PAD) / w;
  return clampSplit(f);
}

/** How far (px, along the divider's axis) the divider moves when the chart's share goes from `from` to `to`. */
export function dividerShift(pos, from, to, rect) {
  const span = (isSideways(pos) ? rect.width : rect.height) - 2 * SPLIT_PAD;
  const grows = pos === 'bottom' || pos === 'right' ? -1 : 1; // a bottom/right chart grows towards the origin
  return (to - from) * span * grows;
}

/** The arrow keys that grow (+1) or shrink (-1) a chart on side `pos`: the keys point the way the divider moves. */
export const SPLIT_KEYS = {
  bottom: { ArrowUp: 1, ArrowDown: -1 },
  top: { ArrowDown: 1, ArrowUp: -1 },
  right: { ArrowLeft: 1, ArrowRight: -1 },
  left: { ArrowRight: 1, ArrowLeft: -1 },
};

/** Zoom of the full view chart, as a multiple of the size that fits the whole area: 100% (fit) to 400%, 10% a click. */
export const CHART_ZOOM = Object.freeze({ min: 1, max: 4, step: 0.1 });

/** One click in (`dir` > 0) or out (`dir` < 0) from `zoom`. */
export const stepChartZoom = (zoom, dir) => stepOnGrid(zoom, dir, CHART_ZOOM);
