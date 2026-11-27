// Page entry: one WebSocket for all panes, a form to start sessions, an auto-sized grid.
import { Pane } from './pane.js';
import { ACCOUNT_WIDGETS, renderWidgets } from './widgets.js';

const grid = document.getElementById('grid');
const statusEl = document.getElementById('server-status');
const form = document.getElementById('new-session');
const cwdInput = document.getElementById('cwd');
const formError = document.getElementById('form-error');
const accountEl = document.getElementById('account');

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

async function closePane(pane) {
  if (!pane.exited && !confirm('Stop this Claude session?')) return;
  const res = await fetch(`/api/sessions?id=${encodeURIComponent(pane.id)}`, { method: 'DELETE' });
  if (res.status === 404) removePane(pane.id); // already gone on the server
}

function addPane(session) {
  if (panes.has(session.id)) return panes.get(session.id);
  const pane = new Pane(session, conn, { onClose: closePane });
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
  const res = await fetch('/api/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cwd }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    formError.textContent = body.error ?? `error ${res.status}`;
    return;
  }
  localStorage.setItem('claude-team:last-cwd', cwd);
  addPane(body).term.focus(); // 'created' may also arrive; addPane ignores duplicates
});

cwdInput.value = localStorage.getItem('claude-team:last-cwd') ?? '';
layout();
connect();
