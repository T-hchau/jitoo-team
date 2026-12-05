// Page entry: one WebSocket for all sessions, a form to start them, a sidebar of bot cards, and a
// main area that shows either the dashboard (every bot's chart) or one bot's terminal with its chart.
import { Pane } from './pane.js';
import { ACCOUNT_WIDGETS, renderWidgets } from './widgets.js';
import { filterByLane, pausedSession } from './overview.js';
import { renderCards, renderFilters, renderStart } from './sidebar.js';
import { createInspector, cardBeside } from './inspector.js';
import { renderChartPane, renderOne, renderTiles } from './dashboard.js';
import { tickDurations } from './dom.js';
import { CHART_ZOOM, SPLIT_KEYS, SPLIT_RANGE, chartFraction, clampSide, dividerShift, isSideways, kindsOf, loadView, modeOf, pickChart, saveView, stepChartZoom } from './layout.js';
import { setupZoom, termFontSize } from './zoom.js';
import { pickFolder } from './folder-picker.js';
import { botMarkup } from './bot.js';
import { chartFor, designNotes, linkFlow, linkProject } from './flow.js';

const appEl = document.getElementById('app');
const dashboardEl = document.getElementById('dashboard');
const tilesEl = document.getElementById('tiles');
const oneEl = document.getElementById('one');
const focusEl = document.getElementById('focus');
const cardsEl = document.getElementById('cards');
const filtersEl = document.getElementById('filters');
const startEl = document.getElementById('start');
const newBotDialog = document.getElementById('new-bot');
const splitEl = document.getElementById('split');
const dividerEl = document.getElementById('divider');
const sideToggle = document.getElementById('side-toggle');
const sideHandle = document.getElementById('side-handle');
const chartSwitch = document.getElementById('chart-switch');
const chartPane = { caption: document.getElementById('chart-caption'), holder: document.getElementById('chart-holder') };
const chartAside = document.getElementById('chart-pane');
const chartPos = document.getElementById('chart-pos');
const chartFitBtn = document.getElementById('chart-fit');
const chartFullBtn = document.getElementById('chart-full');
const chartDirEl = document.getElementById('chart-dir');
const chartZoomEl = document.getElementById('chart-zoom');
const chartZoomLevel = document.getElementById('chart-zoom-level');
const notesHandle = document.getElementById('notes-handle');
const chartNotes = document.getElementById('chart-notes');
let chartDir = 'auto'; // the full view's steps: 'across', 'down', or whichever fits better
let chartZoom = 1; // the full view's zoom, a multiple of the fitted size
let chartFull = false; // the chart has the whole area and the terminal is covered (the terminal keeps its size)
let chartFit = false; // the pane's chart shrunk to show everything, not kept readable
const termsEl = document.getElementById('terms');
const backBtn = document.getElementById('back');
const statusEl = document.getElementById('server-status');
const form = document.getElementById('new-session');
const cwdInput = document.getElementById('cwd');
const formError = document.getElementById('form-error');
const accountEl = document.getElementById('account');
const resumeInput = document.getElementById('resume-id');
const historyEl = document.getElementById('history');
const historyToggle = document.getElementById('history-toggle');
const browseBtn = document.getElementById('browse');
const recentList = document.getElementById('recent-projects');
const attentionBtn = document.getElementById('attention');

const panes = new Map();

/** Pointing at a box shows its card and role chips (inspector.js). They go outside the chart, so they cover nothing they explain: over the terminal, or in the full view's right-hand column. */
const TERMINAL_SIDE = { right: 'left', left: 'right', top: 'below', bottom: 'above' };
const paneInspector = createInspector({
  chart: chartPane.holder,
  body: splitEl,
  card: document.getElementById('pane-card'),
  roles: document.getElementById('pane-roles'),
  context() {
    const session = sessions().find((s) => s.id === openId);
    const kind = chartPane.holder.dataset.kind;
    const link = kind ? session?.charts?.[kind] : null;
    return link ? { link, cwd: session.cwd, project: kind === 'project' } : null;
  },
  // Full view: the notes go to the left of the chart, over the bot list (or its empty column when the list is hidden), so they cover none of the graph.
  cardRule: (box, body) => (chartFull
    ? cardBeside(box, wholeWindow(body), visibleGraph(), notesSide()) // from the graph's own edge, not the empty margin around it
    : cardBeside(box, body, chartAside.getBoundingClientRect(), TERMINAL_SIDE[view.pos])),
  bounds: (body) => (chartFull ? wholeWindow(body) : body), // chips may sit over the terminal, or the bot list, too
});
/** The part of the graph that shows in the full view: its own edges, cut to the scrolled area. */
function visibleGraph() {
  const holder = chartPane.holder.getBoundingClientRect();
  const graph = (chartPane.holder.querySelector('svg') ?? chartPane.holder).getBoundingClientRect();
  return { left: Math.max(graph.left, holder.left), right: Math.min(graph.right, holder.right), top: Math.max(graph.top, holder.top), bottom: Math.min(graph.bottom, holder.bottom) };
}
/** `body` widened left to the window's edge, so notes may lie over the bot list. */
const wholeWindow = (body) => ({ left: 0, right: body.right, top: 0, bottom: body.bottom, width: body.right, height: body.bottom });
/** Where the full view's notes go: left of a tall chart (over the bot list when it shows), above a wide one. */
const notesSide = () => (chartPane.holder.dataset.tall === 'true' ? 'left' : 'above');
/** Show the handle on the edge of the notes room (left of a chart running down, above one running across), or hide it. */
function placeNotesHandle(on) {
  notesHandle.hidden = !on;
  if (!on) return;
  const down = chartPane.holder.dataset.tall === 'true';
  const [pane, holder] = [chartAside.getBoundingClientRect(), chartPane.holder.getBoundingClientRect()];
  notesHandle.dataset.way = down ? 'left' : 'top';
  Object.assign(notesHandle.style, down
    ? { left: `${holder.left - pane.left - 12}px`, top: `${holder.top - pane.top}px`, width: '12px', height: `${holder.height}px` }
    : { left: `${holder.left - pane.left}px`, top: `${holder.top - pane.top - 12}px`, width: `${holder.width}px`, height: '12px' });
}
notesHandle.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  notesHandle.setPointerCapture(e.pointerId);
  const way = notesHandle.dataset.way;
  const holder = chartPane.holder.getBoundingClientRect();
  const base = way === 'left' ? holder.left - notesRoom.left : holder.top - notesRoom.top; // where the room starts
  const most = way === 'left' ? innerWidth * 0.6 : innerHeight * 0.7;
  let queued = false;
  const move = (ev) => {
    notesRoom[way] = Math.round(Math.min(most, Math.max(240, (way === 'left' ? ev.clientX : ev.clientY) - base)));
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; render(); });
  };
  const done = () => {
    notesHandle.removeEventListener('pointermove', move);
    notesHandle.removeEventListener('pointerup', done);
  };
  notesHandle.addEventListener('pointermove', move);
  notesHandle.addEventListener('pointerup', done);
});
/** Room kept for the notes when the bot list is hidden (nothing else to put them over). */
const NOTES_ROOM = { left: 420, top: 260 };
const notesRoom = { ...NOTES_ROOM }; // dragged by hand at the handle between the notes room and the chart

let socket;
let termFont = termFontSize(1);
/** Charts per session folder, as sent by the server: { list: feature charts, project: graph|null }. */
const flowsByCwd = new Map();

const conn = {
  send(msg) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
  },
};

/** Id of the session shown 1:1, or null while the overview is shown. */
let openId = null;

/** A session's charts: `charts` has each kind it has, `chart` is the one its card shows. */
function chartsOf(p) {
  const touched = p.state?.touchedFiles;
  const { list, project } = flowsByCwd.get(p.cwd) ?? {};
  const feature = linkFlow(touched, list);
  const charts = { feature, project: linkProject(touched, project, feature) };
  return { project, charts, chart: chartFor(p.exited ? 'stopped' : p.state?.status, charts.feature, charts.project) };
}

/** Saved sessions with no terminal (from an earlier run), as the server last sent them. */
let pausedList = [];

/** Every bot for the overview: running and ended panes, then paused ones. */
const sessions = () => [
  ...[...panes.values()].map((p) => ({
    id: p.id, name: p.name, cwd: p.cwd, state: p.state, exited: !!p.exited,
    resumable: !!p.exited && !!p.state?.claudeSessionId, ...chartsOf(p),
  })),
  ...pausedList.map(pausedSession).map((s) => ({ ...s, ...chartsOf(s) })),
];

/** What a card's buttons do. */
const cardActions = {
  open: (id) => openSession(id),
  flow: (id, kind) => openChartFull(id, kind),
  resume: (s) => resumePane(s),
  drawGraph: (s) => conn.send({ type: 'draw-graph', id: s.id }),
  fixGraph: (s) => openFixGraph(s.id),
  forget: (s) => fetch(`/api/dormant?id=${encodeURIComponent(s.id)}`, { method: 'DELETE' }),
};

/** Lane id the grid is filtered to (a summary tile is pressed), or null to show every bot. */
let laneFilter = null;
function setLaneFilter(id) {
  laneFilter = id;
  render();
}

/** Saved view: sidebar open or hidden, the chart beside the terminal, the divider position. */
let view = loadView(localStorage);
function setView(changes) {
  view = { ...view, ...changes };
  view.split = Math.min(SPLIT_RANGE.max, Math.max(SPLIT_RANGE.min, view.split));
  view.side = clampSide(view.side);
  saveView(localStorage, view);
  applyView();
  render();
}

/** Recent folders from the server, for "Start another bot". */
let recentFolders = [];

/** Redraw everything derived from session state: sidebar, the main area, attention. */
function render() {
  const list = sessions();
  const shown = filterByLane(list, laneFilter);
  laneFilter = shown.filter; // clears itself once that lane empties
  renderFilters(filtersEl, list, laneFilter, setLaneFilter);
  renderCards(cardsEl, shown.items, cardActions, openId, laneFilter);
  renderStart(startEl, recentFolders, list.map((s) => s.cwd), { onStart: startFolder, onBrowse: openNewBot });
  startEl.hidden = list.length > 1;
  // Only the visible half is redrawn. The terminal's half does no chart work on terminal output.
  if (openId) renderBotView(list);
  else renderDashboard(list, shown.items);
  syncAttention();
}

function renderDashboard(list, items) {
  dashboardEl.classList.toggle('empty', list.length === 0);
  const one = list.length === 1;
  tilesEl.hidden = one || list.length === 0;
  oneEl.hidden = !one;
  if (one) renderOne(oneEl, list[0], cardActions);
  else renderTiles(tilesEl, items, cardActions);
}

const hadChart = new Set();

/** The bot view's chart: the one picked (or the automatic one), its caption, and its last actions. */
function renderBotView(list) {
  const session = list.find((s) => s.id === openId);
  if (!session) return;
  const kind = pickChart(session.charts, view.chart, session.chart?.kind);
  // The chart area stays once a bot has had a chart. A bot rewriting its chart file makes the chart vanish for an instant,
  // and collapsing the area would resize the terminal back and forth under its streaming output.
  if (kind) hadChart.add(session.id);
  const hidden = view.chart === 'hide' || (!kind && !hadChart.has(session.id));
  splitEl.classList.toggle('no-chart', hidden);
  const full = chartFull && !hidden;
  splitEl.classList.toggle('full', full); // before the chart is measured
  chartFullBtn.setAttribute('aria-pressed', String(full));
  chartFullBtn.textContent = full ? 'Back to terminal' : 'Full view';
  chartFitBtn.hidden = full; // the full view always fits everything, then zooms
  chartZoomEl.hidden = chartDirEl.hidden = !full;
  for (const b of chartDirEl.querySelectorAll('[data-dir]')) b.setAttribute('aria-pressed', String(b.dataset.dir === chartDir));
  chartZoomLevel.textContent = `${Math.round(chartZoom * 100)}%`;
  // No feature flow and no project graph: the chart tools have nothing to act on. "Back to terminal" stays usable.
  const noChart = kindsOf(session.charts).length === 0;
  for (const b of chartPos.querySelectorAll('[data-pos]')) b.disabled = noChart;
  for (const b of chartDirEl.querySelectorAll('[data-dir]')) b.disabled = noChart;
  chartFitBtn.disabled = noChart;
  chartFullBtn.disabled = noChart && !full;
  for (const b of chartZoomEl.querySelectorAll('[data-zoom]')) b.disabled = noChart || (b.dataset.zoom === 'in' ? chartZoom >= CHART_ZOOM.max : chartZoom <= CHART_ZOOM.min);
  // Loops, hubs and crossings of the project graph: shown with the big chart.
  const notes = full && kind === 'project' ? designNotes(session.charts.project.flow) : null;
  chartNotes.hidden = !notes;
  if (notes) {
    chartNotes.textContent = notes.text;
    chartNotes.classList.toggle('clean', notes.clean);
  }
  if (hidden) paneInspector.hide();
  else if (renderChartPane(chartPane, session, kind, { fitAll: chartFit, full, zoom: chartZoom, reserve: full ? { left: view.sidebar ? 0 : notesRoom.left, top: notesRoom.top } : null, // the bot list is the left room, when it shows
    // Beside the terminal the position decides: left and right run down, top and bottom run across. The full view lets you choose.
    direction: full ? chartDir : isSideways(view.pos) ? 'down' : 'across' })) paneInspector.refresh();
  const side = notesSide();
  splitEl.dataset.notes = side;
  placeNotesHandle(full && !hidden && (side === 'above' || !view.sidebar)); // after the chart is laid out
  paneInspector.place(); // the chart may have moved (its room was dragged, a zoom) without a redraw: a showing card and its chips follow it
  for (const b of chartSwitch.querySelectorAll('[data-pick]')) {
    const pick = b.dataset.pick;
    b.disabled = pick !== 'hide' && !session.charts[pick];
    b.setAttribute('aria-pressed', String(pick === 'hide' ? hidden : !hidden && pick === kind));
  }
}

/** Apply the saved view to the page (the sidebar only hides while a bot is open). */
function applyView() {
  appEl.dataset.sidebar = openId && !view.sidebar ? 'closed' : 'open';
  appEl.style.setProperty('--side-w', `${view.side}px`);
  appEl.dataset.mode = modeOf(openId, [...panes.keys()]);
  sideToggle.textContent = view.sidebar ? '⟨ Hide bots' : 'Show bots ⟩';
  sideToggle.setAttribute('aria-pressed', String(!view.sidebar));
  splitEl.style.setProperty('--split', String(view.split));
  splitEl.dataset.pos = view.pos;
  dividerEl.setAttribute('aria-orientation', isSideways(view.pos) ? 'vertical' : 'horizontal');
  for (const b of chartPos.querySelectorAll('[data-pos]')) b.setAttribute('aria-pressed', String(b.dataset.pos === view.pos));
}

/** Show one session's terminal with its chart. Every terminal stays mounted so output keeps streaming. */
function openSession(id) {
  const pane = panes.get(id);
  if (!pane) return;
  openId = id;
  history.replaceState(null, '', `#session=${encodeURIComponent(id)}`);
  for (const p of panes.values()) p.setActive(p === pane);
  dashboardEl.hidden = true;
  focusEl.hidden = false;
  applyView();
  render();
  pane.reveal();
}

function showDashboard() {
  const was = openId;
  openId = null;
  chartFull = false;
  for (const p of panes.values()) p.setActive(false); // the dashboard sets no terminal sizes
  history.replaceState(null, '', location.pathname);
  focusEl.hidden = true;
  dashboardEl.hidden = false;
  applyView();
  render();
  if (was) cardsEl.querySelector(`[data-id="${CSS.escape(was)}"]`)?.focus();
}

/** Open a bot with its chart filling the area (terminal covered), on chart `kind` if it has one. */
function openChartFull(id, kind = null) {
  chartFull = true;
  chartZoom = 1;
  if (kind) view = { ...view, chart: kind };
  openSession(id);
}

/** Start (or resume) a session. Returns an error message, or null on success. */
async function startSession(body) {
  let res;
  try {
    res = await fetch('/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return 'could not reach the server';
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) return json.error ?? `error ${res.status}`;
  try {
    addPane(json); // 'created' may also arrive; addPane ignores duplicates
    newBotDialog.close();
    openSession(json.id);
  } catch (err) {
    console.error(err);
    return `session started but could not be shown: ${err.message}`;
  }
  return null;
}

/** Resume an ended pane or a paused session (anything with id, cwd and state.claudeSessionId). */
async function resumePane(pane) {
  const error = await startSession({ cwd: pane.cwd, resumeId: pane.state.claudeSessionId, replacePaneId: pane.id });
  if (error) {
    formError.textContent = `Could not resume: ${error}`;
    openNewBot(); // the error shows in the new-bot form
  }
}

/** "today 14:05", "yesterday 09:12", or "Nov 20 16:40". */
function when(iso) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return `today ${time}`;
  if (days === 1) return `yesterday ${time}`;
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
}

async function showHistory() {
  const cwd = cwdInput.value.trim();
  historyEl.hidden = false;
  historyEl.textContent = 'Loading…';
  const res = await fetch(`/api/history?cwd=${encodeURIComponent(cwd)}`);
  const list = await res.json().catch(() => ({}));
  if (!res.ok) {
    historyEl.textContent = list.error ?? `error ${res.status}`;
    return;
  }
  if (list.length === 0) {
    historyEl.textContent = `No past sessions for ${cwd}.`;
    return;
  }
  historyEl.replaceChildren(...list.map((s) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'history-row';
    row.disabled = s.running;
    row.title = s.running ? 'Already open in a pane' : `Resume session ${s.sessionId}`;
    const t = document.createElement('span');
    t.className = 'history-when';
    t.textContent = when(s.mtime);
    const title = document.createElement('span');
    title.className = 'history-title';
    title.textContent = s.running ? `${s.title} (open)` : s.title;
    row.append(t, title);
    row.addEventListener('click', async () => {
      const error = await startSession({ cwd, resumeId: s.sessionId });
      if (error) formError.textContent = error;
      else setHistoryOpen(false);
    });
    return row;
  }));
}

async function closePane(pane) {
  const res = await fetch(`/api/sessions?id=${encodeURIComponent(pane.id)}`, { method: 'DELETE' });
  if (res.status === 404) removePane(pane.id); // already gone on the server
}

function addPane(session) {
  if (panes.has(session.id)) return panes.get(session.id);
  const pane = new Pane(session, conn, { onClose: closePane, onResume: resumePane });
  panes.set(session.id, pane);
  termsEl.append(pane.el);
  pane.setFontSize(termFont);
  pane.mount();
  render();
  return pane;
}

function removePane(id) {
  panes.get(id)?.destroy();
  panes.delete(id);
  if (openId === id) showDashboard();
  render();
}

/** Show "N need you" in the top bar and the window title while any pane waits on the user. */
function syncAttention() {
  const waiting = [...panes.values()].filter((p) => p.needsInput).length;
  attentionBtn.hidden = waiting === 0;
  attentionBtn.textContent = waiting === 1 ? '1 needs you' : `${waiting} need you`;
  document.title = waiting ? `(${waiting}) Jitoo Team` : 'Jitoo Team';
}

// Each click opens the next waiting session 1:1, cycling through them.
let attentionCursor = -1;
attentionBtn.addEventListener('click', () => {
  const waiting = [...panes.values()].filter((p) => p.needsInput);
  if (waiting.length === 0) return;
  attentionCursor = (attentionCursor + 1) % waiting.length;
  openSession(waiting[attentionCursor].id);
});

function setConn(state, text) {
  statusEl.dataset.state = state;
  statusEl.textContent = text;
}

const onMessage = {
  // Sent on every (re)connect: rebuild from the server's truth, then replay output.
  sessions: ({ list }) => {
    // A reload or reconnect keeps you in the session you had open.
    const wanted = openId ?? new URLSearchParams(location.hash.slice(1)).get('session');
    for (const id of [...panes.keys()]) removePane(id);
    list.forEach(addPane);
    if (wanted && panes.has(wanted)) openSession(wanted);
  },
  replay: ({ id, data }) => panes.get(id)?.write(data),
  created: ({ session }) => addPane(session),
  output: ({ id, data }) => panes.get(id)?.write(data),
  exit: ({ id }) => {
    panes.get(id)?.markExited();
    render();
  },
  removed: ({ id }) => removePane(id),
  status: ({ id, state }) => {
    panes.get(id)?.update(state);
    render();
  },
  account: ({ state }) => renderWidgets(accountEl, ACCOUNT_WIDGETS, state),
  dormant: ({ list }) => {
    pausedList = Array.isArray(list) ? list : [];
    render();
  },
  flows: ({ cwd, list, project }) => {
    flowsByCwd.set(cwd, { list, project });
    render();
  },
};

function connect() {
  socket = new WebSocket(`ws://${location.host}/ws`);
  socket.onopen = () => setConn('live', 'live');
  socket.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    onMessage[msg.type]?.(msg);
  };
  socket.onclose = () => {
    setConn('down', 'offline, reconnecting');
    setTimeout(connect, 1500);
  };
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  formError.textContent = '';
  const cwd = cwdInput.value.trim();
  const resumeId = resumeInput.value.trim();
  const error = await startSession(resumeId ? { cwd, resumeId } : { cwd });
  if (error) {
    formError.textContent = error;
    return;
  }
  localStorage.setItem('claude-team:last-cwd', cwd);
  resumeInput.value = '';
});

// Recent projects for the folder field's dropdown (refreshed when the field gets focus).
async function loadRecentProjects() {
  const list = await fetch('/api/projects').then((r) => (r.ok ? r.json() : []), () => []);
  recentFolders = list;
  render();
  recentList.replaceChildren(...list.map((p) => {
    const option = document.createElement('option');
    option.value = p.cwd;
    option.label = `${p.cwd.split('/').filter(Boolean).pop() ?? p.cwd} · ${when(p.lastUsed)}`;
    return option;
  }));
}

browseBtn.addEventListener('click', async () => {
  formError.textContent = '';
  browseBtn.disabled = true;
  try {
    const result = await pickFolder(cwdInput.value.trim());
    if (result.error) formError.textContent = result.error;
    else if (result.path) {
      cwdInput.value = result.path;
      form.querySelector('button[type=submit]').focus();
    }
  } finally {
    browseBtn.disabled = false;
  }
});
cwdInput.addEventListener('focus', loadRecentProjects);

function setHistoryOpen(open) {
  historyToggle.setAttribute('aria-expanded', String(open));
  if (open) showHistory();
  else historyEl.hidden = true;
}
historyToggle.addEventListener('click', () => {
  formError.textContent = '';
  setHistoryOpen(historyEl.hidden);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') setHistoryOpen(false);
});

backBtn.addEventListener('click', showDashboard);

// A bot's card in the sidebar and its tile on the dashboard light up together under the pointer.
function linkBot(e, on) {
  const id = e.target.closest?.('.card[data-id], .tile[data-id]')?.dataset.id;
  if (!id) return;
  for (const node of document.querySelectorAll(`.card[data-id="${CSS.escape(id)}"], .tile[data-id="${CSS.escape(id)}"]`)) node.classList.toggle('linked', on);
}
document.addEventListener('pointerover', (e) => linkBot(e, true));
document.addEventListener('pointerout', (e) => linkBot(e, false));

function openNewBot() {
  if (!newBotDialog.open) newBotDialog.showModal();
  cwdInput.focus();
  cwdInput.select();
}
document.getElementById('new-bot-btn').addEventListener('click', openNewBot);
document.getElementById('new-cancel').addEventListener('click', () => newBotDialog.close());
newBotDialog.addEventListener('close', () => setHistoryOpen(false));
// A click on the backdrop (the dialog itself has no padding) closes it.
newBotDialog.addEventListener('click', (e) => { if (e.target === newBotDialog) newBotDialog.close(); });

// "Fix graph": one note for the bot about its project graph; Send asks it to fix the graph.
const fixDialog = document.getElementById('fix-graph');
const fixNote = document.getElementById('fix-note');
let fixFor = null;
function openFixGraph(id) {
  fixFor = id;
  fixNote.value = '';
  fixDialog.showModal();
  fixNote.focus();
}
document.getElementById('fix-graph-form').addEventListener('submit', () => {
  conn.send({ type: 'fix-graph', id: fixFor, note: fixNote.value });
});
document.getElementById('fix-cancel').addEventListener('click', () => fixDialog.close());
fixDialog.addEventListener('click', (e) => { if (e.target === fixDialog) fixDialog.close(); });

/** "Start another bot": one click on a recent folder. */
async function startFolder(cwd) {
  const error = await startSession({ cwd });
  if (error) {
    formError.textContent = error;
    openNewBot();
  } else {
    localStorage.setItem('claude-team:last-cwd', cwd);
  }
}

sideToggle.addEventListener('click', () => setView({ sidebar: !view.sidebar }));

// Dragging the bot list's edge only moves a guide line; the width applies once, on release, so the
// terminals refit once instead of on every pixel (same as the chart divider).
sideHandle.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  sideHandle.setPointerCapture(e.pointerId);
  sideHandle.classList.add('dragging');
  const left = sideHandle.parentElement.getBoundingClientRect().left;
  let width = view.side;
  const move = (ev) => {
    width = clampSide(ev.clientX - left);
    sideHandle.style.transform = `translateX(${width - view.side}px)`;
  };
  const done = (ev) => {
    sideHandle.releasePointerCapture(ev.pointerId);
    sideHandle.removeEventListener('pointermove', move);
    sideHandle.removeEventListener('pointerup', done);
    sideHandle.classList.remove('dragging');
    sideHandle.style.transform = '';
    setView({ side: width });
  };
  sideHandle.addEventListener('pointermove', move);
  sideHandle.addEventListener('pointerup', done);
});
sideHandle.addEventListener('keydown', (e) => {
  const dir = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (dir) {
    e.preventDefault();
    setView({ side: view.side + dir * 20 });
  }
});
chartSwitch.addEventListener('click', (e) => {
  const pick = e.target.closest('[data-pick]')?.dataset.pick;
  if (pick) setView({ chart: pick });
});
// Esc lets go of a pinned card in the chart pane.
chartPane.holder.addEventListener('keydown', (e) => { if (e.key === 'Escape' && paneInspector.pinned()) paneInspector.hide(); });

// Dragging the divider only moves a guide line; the chart and terminal resize once, on release, so
// the terminal refits once instead of on every pixel.
dividerEl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  dividerEl.setPointerCapture(e.pointerId);
  dividerEl.classList.add('dragging');
  const rect = splitEl.getBoundingClientRect();
  const axis = isSideways(view.pos) ? 'X' : 'Y';
  let fraction = view.split;
  const move = (ev) => {
    fraction = chartFraction(view.pos, { x: ev.clientX, y: ev.clientY }, rect);
    dividerEl.style.transform = `translate${axis}(${dividerShift(view.pos, view.split, fraction, rect)}px)`;
  };
  const done = (ev) => {
    dividerEl.releasePointerCapture(ev.pointerId);
    dividerEl.removeEventListener('pointermove', move);
    dividerEl.removeEventListener('pointerup', done);
    dividerEl.classList.remove('dragging');
    dividerEl.style.transform = '';
    setView({ split: fraction });
  };
  dividerEl.addEventListener('pointermove', move);
  dividerEl.addEventListener('pointerup', done);
});
dividerEl.addEventListener('keydown', (e) => {
  const dir = SPLIT_KEYS[view.pos][e.key];
  if (dir) {
    e.preventDefault();
    setView({ split: view.split + dir * 0.03 });
  }
});
chartFitBtn.addEventListener('click', () => {
  chartFit = !chartFit;
  chartFitBtn.setAttribute('aria-pressed', String(chartFit));
  render();
});
chartFullBtn.addEventListener('click', () => {
  chartFull = !chartFull;
  chartZoom = 1; // every full view starts fitted
  render();
});
// Horizontal or Vertical forces the direction; the pressed one again goes back to the better fit.
for (const b of chartDirEl.querySelectorAll('[data-dir]')) {
  b.addEventListener('click', () => {
    chartDir = chartDir === b.dataset.dir ? 'auto' : b.dataset.dir;
    chartZoom = 1;
    render();
  });
}
const zoomChart = (action) => {
  chartZoom = action === 'fit' ? 1 : stepChartZoom(chartZoom, action === 'in' ? 1 : -1);
  render();
};
for (const b of chartZoomEl.querySelectorAll('[data-zoom]')) b.addEventListener('click', () => zoomChart(b.dataset.zoom));
const ZOOM_KEYS = { '+': 'in', '=': 'in', '-': 'out', '0': 'fit' };
document.addEventListener('keydown', (e) => {
  if (!chartFull) return;
  // Esc closes a pinned card first, then the full view.
  if (e.key === 'Escape' && !paneInspector.pinned()) {
    chartFull = false;
    render();
  } else if (ZOOM_KEYS[e.key] && !e.metaKey && !e.ctrlKey && !e.altKey && !/^(input|textarea|select)$/i.test(e.target.tagName) && !e.target.closest?.('.xterm')) {
    e.preventDefault();
    zoomChart(ZOOM_KEYS[e.key]);
  }
});
chartPos.addEventListener('click', (e) => {
  const pos = e.target.closest('[data-pos]')?.dataset.pos;
  if (pos) setView({ pos });
});
setupZoom({
  out: document.getElementById('zoom-out'),
  reset: document.getElementById('zoom-reset'),
  inn: document.getElementById('zoom-in'),
  apply: (zoom) => {
    document.documentElement.style.setProperty('--zoom', String(zoom));
    termFont = termFontSize(zoom);
    for (const p of panes.values()) p.setFontSize(termFont);
  },
});
setInterval(() => tickDurations(document.body), 1000);

document.getElementById('empty-bot').innerHTML = botMarkup('stopped', 250); // a napping bot
cwdInput.value = localStorage.getItem('claude-team:last-cwd') ?? '';
applyView();
render();
connect();
loadRecentProjects();
