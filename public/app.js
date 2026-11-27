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
  if (error) alert(`Could not resume: ${error}`);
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
      if (error) alert(`Could not resume: ${error}`);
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

async function closePane(pane) {
  if (!pane.exited && !confirm('Stop this Claude session?')) return;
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
  exit: ({ id }) => panes.get(id)?.markExited(),
  removed: ({ id }) => removePane(id),
  status: ({ id, state }) => panes.get(id)?.update(state),
  account: ({ state }) => renderWidgets(accountEl, ACCOUNT_WIDGETS, state),
  dormant: ({ list }) => renderDormant(list),
};

function connect() {
  socket = new WebSocket(`ws://${location.host}/ws`);
  socket.onopen = () => { statusEl.textContent = 'connected'; };
  socket.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    onMessage[msg.type]?.(msg);
  };
  socket.onclose = () => {
    statusEl.textContent = 'disconnected — retrying…';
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

cwdInput.value = localStorage.getItem('claude-team:last-cwd') ?? '';
layout();
connect();
