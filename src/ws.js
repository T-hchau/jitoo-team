// WebSocket bridge: one socket per browser tab, multiplexing all panes.
// Server → client: {type:'sessions', list} | {type:'replay', id, data} | {type:'created', session}
//                | {type:'output', id, data} | {type:'exit', id, exitCode} | {type:'removed', id}
// Client → server: {type:'input', id, data} | {type:'resize', id, cols, rows}
import { WebSocketServer } from 'ws';
import { isAllowedHost, isAllowedOrigin } from './guard.js';

export const WS_PATH = '/ws';

/** Upgrades are browser-only: Host and Origin must both be ours. */
export function upgradeAllowed(headers, port) {
  return isAllowedHost(headers.host, port) && isAllowedOrigin(headers.origin, port);
}

/**
 * @param {import('node:http').Server} server
 * @param {{ manager: import('./sessions.js').SessionManager, getPort: () => number }} deps
 */
export function attachWebSocket(server, { manager, getPort }) {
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
    input: (msg) => manager.write(msg.id, msg.data),
    resize: (msg) => manager.resize(msg.id, msg.cols, msg.rows),
  };

  wss.on('connection', (ws) => {
    const list = manager.list();
    ws.send(JSON.stringify({ type: 'sessions', list }));
    for (const s of list) {
      const data = manager.scrollback(s.id);
      if (data) ws.send(JSON.stringify({ type: 'replay', id: s.id, data }));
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

  return { wss, broadcast };
}
