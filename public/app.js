// Page entry: one WebSocket for all panes, a form to start sessions.
import { Pane } from './pane.js';

const grid = document.getElementById('grid');
const statusEl = document.getElementById('server-status');
const form = document.getElementById('new-session');
const cwdInput = document.getElementById('cwd');
const formError = document.getElementById('form-error');

const panes = new Map();
let socket;

const conn = {
  send(msg) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
  },
};

function addPane(session) {
  if (panes.has(session.id)) return panes.get(session.id);
  const pane = new Pane(session, conn);
  panes.set(session.id, pane);
  grid.append(pane.el);
  pane.mount();
  return pane;
}

const onMessage = {
  sessions: ({ list }) => list.forEach(addPane),
  output: ({ id, data }) => panes.get(id)?.write(data),
  exit: ({ id, exitCode }) => panes.get(id)?.markExited(exitCode),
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
  const res = await fetch('/api/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cwd: cwdInput.value.trim() }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    formError.textContent = body.error ?? `error ${res.status}`;
    return;
  }
  localStorage.setItem('claude-team:last-cwd', cwdInput.value.trim());
  addPane(body).refit();
});

cwdInput.value = localStorage.getItem('claude-team:last-cwd') ?? '';
connect();
