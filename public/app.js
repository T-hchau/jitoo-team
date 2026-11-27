// Page entry: one WebSocket for all panes, a form to start sessions, an auto-sized grid.
import { Pane } from './pane.js';
import { ACCOUNT_WIDGETS, renderWidgets } from './widgets.js';

const grid = document.getElementById('grid');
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

const panes = new Map();
let socket;

const conn = {
  send(msg) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
  },
};

/** Near-square grid: 1 → 1×1, 2 → 2×1, 3–4 → 2×2, 5–6 → 3×2, … */
function layout() {
  const n = Math.max(panes.size, 1);
  const cols = Math.ceil(Math.sqrt(n));
  grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
  grid.style.gridTemplateRows = `repeat(${Math.ceil(n / cols)}, minmax(0, 1fr))`;
  grid.classList.toggle('empty', panes.size === 0);
}

/** Start (or resume) a session. Returns an error message, or null on success. */
async function startSession(body) {
  const res = await fetch('/api/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) return json.error ?? `error ${res.status}`;
  addPane(json).term.focus(); // 'created' may also arrive; addPane ignores duplicates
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
  grid.append(pane.el);
  layout();
  pane.mount();
  return pane;
}

function removePane(id) {
  panes.get(id)?.destroy();
  panes.delete(id);
  layout();
  syncAttention();
}

/** Show "N need you" in the top bar and the window title while any pane waits on the user. */
function syncAttention() {
  const waiting = [...panes.values()].filter((p) => p.needsInput).length;
  attentionBtn.hidden = waiting === 0;
  attentionBtn.textContent = waiting === 1 ? '1 needs you' : `${waiting} need you`;
  document.title = waiting ? `(${waiting}) Claude Team` : 'Claude Team';
}

// Each click jumps to the next waiting pane, cycling through them in grid order.
let attentionCursor = -1;
attentionBtn.addEventListener('click', () => {
  const waiting = [...panes.values()].filter((p) => p.needsInput);
  if (waiting.length === 0) return;
  attentionCursor = (attentionCursor + 1) % waiting.length;
  waiting[attentionCursor].reveal();
});

function setConn(state, text) {
  statusEl.dataset.state = state;
  statusEl.textContent = text;
}

const onMessage = {
  // Sent on every (re)connect: rebuild from the server's truth, then replay output.
  sessions: ({ list }) => {
    for (const id of [...panes.keys()]) removePane(id);
    list.forEach(addPane);
  },
  replay: ({ id, data }) => panes.get(id)?.write(data),
  created: ({ session }) => addPane(session),
  output: ({ id, data }) => panes.get(id)?.write(data),
  exit: ({ id }) => {
    panes.get(id)?.markExited();
    syncAttention();
  },
  removed: ({ id }) => removePane(id),
  status: ({ id, state }) => {
    panes.get(id)?.update(state);
    syncAttention();
  },
  account: ({ state }) => renderWidgets(accountEl, ACCOUNT_WIDGETS, state),
  dormant: ({ list }) => renderDormant(list),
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
    const res = await fetch('/api/pick-folder', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ defaultDir: cwdInput.value.trim() || undefined }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) formError.textContent = body.error ?? `error ${res.status}`;
    else if (body.path) {
      cwdInput.value = body.path;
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

cwdInput.value = localStorage.getItem('claude-team:last-cwd') ?? '';
layout();
connect();
loadRecentProjects();
