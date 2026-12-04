// WebSocket bridge: one socket per browser tab, multiplexing all panes.
// Server → client: {type:'sessions', list} | {type:'replay', id, data} | {type:'created', session}
//                | {type:'output', id, data} | {type:'exit', id, exitCode} | {type:'removed', id}
//                | {type:'status', id, state} | {type:'account', state} | {type:'dormant', list}
//                | {type:'flows', cwd, list, project}
// Client → server: {type:'input', id, data} | {type:'resize', id, cols, rows} | {type:'redraw', id}
//                | {type:'draw-graph', id} | {type:'fix-graph', id, note}
import { WebSocketServer } from 'ws';
import { isAllowedHost, isAllowedOrigin } from './guard.js';

export const WS_PATH = '/ws';

/** Upgrades are browser-only: Host and Origin must both be ours. */
export function upgradeAllowed(headers, port) {
  return isAllowedHost(headers.host, port) && isAllowedOrigin(headers.origin, port);
}

/**
 * @param {import('node:http').Server} server
 * @param {{ manager: import('./sessions.js').SessionManager, store: import('./status/store.js').StatusStore,
 *           getPort: () => number, dormant?: () => object[],
 *           flows?: () => {cwd: string, list: object[], project: object|null}[],
 *           drawGraph?: (id: string) => void, fixGraph?: (id: string, note: unknown) => void }} deps
 */
export function attachWebSocket(server, { manager, store, getPort, dormant = () => [], flows = () => [], drawGraph = () => {}, fixGraph = () => {} }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname !== WS_PATH || !upgradeAllowed(req.headers, getPort())) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws));
  });

  const broadcast = (msg) => {
    const text = JSON.stringify(msg);
    for (const client of wss.clients) if (client.readyState === client.OPEN) client.send(text);
  };

  const handlers = {
    input: (msg) => {
      manager.write(msg.id, msg.data);
      store.apply({ paneId: msg.id, kind: 'terminal-input', payload: { data: msg.data } });
    },
    resize: (msg) => manager.resize(msg.id, msg.cols, msg.rows),
    // Sent when a session is shown: makes Claude repaint, so the view can't stay garbled.
    redraw: (msg) => manager.redraw(msg.id),
    // The card's "Draw project graph" button: ask the bot to draw its project graph.
    'draw-graph': (msg) => drawGraph(msg.id),
    // The card's "Fix graph" dialog: ask the bot to fix its graph, with what's wrong.
    'fix-graph': (msg) => fixGraph(msg.id, msg.note),
  };

  wss.on('connection', (ws) => {
    const list = manager.list();
    ws.send(JSON.stringify({ type: 'sessions', list }));
    ws.send(JSON.stringify({ type: 'account', state: store.account }));
    ws.send(JSON.stringify({ type: 'dormant', list: dormant() }));
    for (const charts of flows()) ws.send(JSON.stringify({ type: 'flows', ...charts }));
    for (const s of list) {
      const data = manager.scrollback(s.id);
      if (data) ws.send(JSON.stringify({ type: 'replay', id: s.id, data }));
      ws.send(JSON.stringify({ type: 'status', id: s.id, state: store.pane(s.id) }));
      manager.redraw(s.id);
    }
    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return; // ignore garbage
      }
      handlers[msg?.type]?.(msg);
    });
  });

  manager.on('created', (session) => broadcast({ type: 'created', session }));
  manager.on('output', (id, data) => broadcast({ type: 'output', id, data }));
  manager.on('exit', (id, exitCode) => broadcast({ type: 'exit', id, exitCode }));
  manager.on('removed', (id) => broadcast({ type: 'removed', id }));
  store.on('pane', (id, state) => broadcast({ type: 'status', id, state }));
  store.on('account', (state) => broadcast({ type: 'account', state }));

  return { wss, broadcast };
}
