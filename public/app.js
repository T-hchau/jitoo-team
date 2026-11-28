// Page entry: one WebSocket for all sessions, a form to start them, the overview of session cards,
// and the 1:1 view that shows one session's terminal full screen.
import { Pane } from './pane.js';
import { ACCOUNT_WIDGETS, renderWidgets } from './widgets.js';
import { filterByLane, renderCards, renderSummary, renderSwitcher, tickDurations } from './overview.js';
import { setupZoom, termFontSize } from './zoom.js';
import { pickFolder } from './folder-picker.js';
import { botMarkup } from './bot.js';
import { chartCaption, chartFor, chartTabs, flowSvg, linkFlow, linkProject } from './flow.js';

const overviewEl = document.getElementById('overview');
const focusEl = document.getElementById('focus');
const cardsEl = document.getElementById('cards');
const summaryEl = document.getElementById('summary');
const switcherEl = document.getElementById('switcher');
const termsEl = document.getElementById('terms');
const backBtn = document.getElementById('back');
const statusEl = document.getElementById('server-status');
const form = document.getElementById('new-session');
const cwdInput = document.getElementById('cwd');
const formError = document.getElementById('form-error');
const accountEl = document.getElementById('account');
const dormantEl = document.getElementById('dormant');
const resumeInput = document.getElementById('resume-id');
const historyEl = document.getElementById('history');
const historyToggle = document.getElementById('history-toggle');
const browseBtn = document.getElementById('browse');
const recentList = document.getElementById('recent-projects');
const attentionBtn = document.getElementById('attention');
const flowView = document.getElementById('flow-view');
const flowViewTitle = document.getElementById('flow-view-title');
const flowViewSub = document.getElementById('flow-view-sub');
const flowViewChart = document.getElementById('flow-view-chart');
const flowViewTabs = document.getElementById('flow-view-tabs');

const panes = new Map();
let socket;
let termFont = termFontSize(1);
/** Charts per session folder, as sent by the server: { list: feature charts, project: graph|null }. */
const flowsByCwd = new Map();
/** Id of the session whose chart is open full size, or null, and the tab shown ('feature'|'project'). */
let flowViewId = null;
let flowViewKind = null;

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
  return { charts, chart: chartFor(p.exited ? 'stopped' : p.state?.status, charts.feature, charts.project) };
}

const sessions = () => [...panes.values()].map((p) => ({
  id: p.id, name: p.name, cwd: p.cwd, state: p.state, exited: !!p.exited, ...chartsOf(p),
}));

/** Lane id the grid is filtered to (a summary tile is pressed), or null to show every bot. */
let laneFilter = null;
function setLaneFilter(id) {
  laneFilter = id;
  render();
}

/** Redraw everything derived from session state: cards, stats, switcher, attention. */
function render() {
  const list = sessions();
  const view = filterByLane(list, laneFilter);
  laneFilter = view.filter; // clears itself once that lane empties
  renderSummary(summaryEl, list, laneFilter, setLaneFilter);
  renderCards(cardsEl, view.items, openSession, openFlow);
  renderFlowView(list);
  renderSwitcher(switcherEl, list, openId, openSession);
  cardsEl.hidden = list.length === 0; // the napping bot says it better than an empty grid
  overviewEl.classList.toggle('empty', list.length === 0);
  syncAttention();
}

/** Show one session full screen. Every terminal stays mounted so output keeps streaming. */
function openSession(id) {
  const pane = panes.get(id);
  if (!pane) return;
  openId = id;
  history.replaceState(null, '', `#session=${encodeURIComponent(id)}`);
  for (const p of panes.values()) p.setActive(p === pane);
  overviewEl.hidden = true;
  focusEl.hidden = false;
  renderSwitcher(switcherEl, sessions(), openId, openSession);
  pane.reveal();
}

function showOverview() {
  const was = openId;
  openId = null;
  for (const p of panes.values()) p.setActive(false); // the overview sets no terminal sizes
  history.replaceState(null, '', location.pathname);
  focusEl.hidden = true;
  overviewEl.hidden = false;
  if (was) cardsEl.querySelector(`[data-id="${CSS.escape(was)}"]`)?.focus();
}

/** Open a bot's chart full size, on the tab its card shows; it follows the bot live until closed. */
function openFlow(id) {
  const list = sessions();
  flowViewId = id;
  flowViewKind = list.find((s) => s.id === id)?.chart?.kind ?? null;
  renderFlowView(list);
  if (flowViewId && !flowView.open) flowView.showModal();
}

function renderFlowView(list) {
  if (flowViewId === null) return;
  const session = list.find((s) => s.id === flowViewId);
  const tabs = chartTabs(session?.charts);
  if (!tabs.length) {
    flowView.close();
    return;
  }
  // The chosen tab holds while the view is open; it moves only if that chart disappears.
  if (!tabs.some((t) => t.kind === flowViewKind)) flowViewKind = tabs[0].kind;
  renderFlowTabs(tabs);
  const link = session.charts[flowViewKind];
  const { title, line } = chartCaption(flowViewKind, link);
  flowViewTitle.textContent = title;
  flowViewSub.textContent = `${session.name} · ${line}`;
  const markup = flowSvg(link, { cwd: session.cwd }); // chart text is escaped by flowSvg
  if (flowViewChart.dataset.markup !== markup) {
    flowViewChart.innerHTML = markup;
    flowViewChart.dataset.markup = markup;
  }
}

function renderFlowTabs(tabs) {
  const key = tabs.map((t) => t.kind).join();
  if (flowViewTabs.dataset.key !== key) { // rebuilt only when the set changes, so focus stays put
    flowViewTabs.dataset.key = key;
    flowViewTabs.replaceChildren(...tabs.map(({ kind, label }) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'flow-tab';
      tab.textContent = label;
      tab.dataset.kind = kind;
      tab.setAttribute('role', 'tab');
      tab.addEventListener('click', () => {
        flowViewKind = kind;
        renderFlowView(sessions());
      });
      return tab;
    }));
  }
  for (const tab of flowViewTabs.children) tab.setAttribute('aria-selected', String(tab.dataset.kind === flowViewKind));
}

flowView.addEventListener('close', () => { flowViewId = null; });
// The dialog box itself has no padding, so a click whose target is the dialog hit the backdrop.
flowView.addEventListener('click', (e) => { if (e.target === flowView) flowView.close(); });
document.getElementById('flow-view-close').addEventListener('click', () => flowView.close());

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
    openSession(json.id);
  } catch (err) {
    console.error(err);
    return `session started but could not be shown: ${err.message}`;
  }
  return null;
}

async function resumePane(pane) {
  const error = await startSession({ cwd: pane.cwd, resumeId: pane.state.claudeSessionId, replacePaneId: pane.id });
  if (error) formError.textContent = `Could not resume: ${error}`;
}

function renderDormant(list) {
  dormantEl.replaceChildren(...list.map((entry) => {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.title = `${entry.cwd}\nsession ${entry.claudeSessionId}`;
    const label = document.createElement('span');
    label.textContent = entry.label || entry.cwd;
    const resume = document.createElement('button');
    resume.type = 'button';
    resume.textContent = '↻ Resume';
    resume.addEventListener('click', async () => {
      const error = await startSession({ cwd: entry.cwd, resumeId: entry.claudeSessionId, replacePaneId: entry.paneId });
      if (error) formError.textContent = `Could not resume: ${error}`;
    });
    const forget = document.createElement('button');
    forget.type = 'button';
    forget.textContent = '×';
    forget.title = 'Forget this session (the conversation stays in Claude history)';
    forget.addEventListener('click', () => fetch(`/api/dormant?id=${encodeURIComponent(entry.paneId)}`, { method: 'DELETE' }));
    chip.append(label, resume, forget);
    return chip;
  }));
  dormantEl.hidden = list.length === 0;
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
  if (openId === id) showOverview();
  render();
}

/** Show "N need you" in the top bar and the window title while any pane waits on the user. */
function syncAttention() {
  const waiting = [...panes.values()].filter((p) => p.needsInput).length;
  attentionBtn.hidden = waiting === 0;
  attentionBtn.textContent = waiting === 1 ? '1 needs you' : `${waiting} need you`;
  document.title = waiting ? `(${waiting}) Claude Team` : 'Claude Team';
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
  dormant: ({ list }) => renderDormant(list),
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

backBtn.addEventListener('click', showOverview);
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
render();
connect();
loadRecentProjects();
