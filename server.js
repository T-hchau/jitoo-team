// Claude Team server: binds to loopback only and wires HTTP, WebSocket and PTY sessions.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createHandler, readJson, sendJson } from './src/http.js';
import { SessionManager, ensureSpawnHelperExecutable } from './src/sessions.js';
import { attachWebSocket } from './src/ws.js';
import { findOnPath, paneEnv, validateCwd } from './src/launch.js';

const ROOT = dirname(fileURLToPath(import.meta.url));
const MODULES = join(ROOT, 'node_modules');
export const HOST = '127.0.0.1';
export const DEFAULT_PORT = 7420;

/**
 * Start the server. Resolves once listening.
 * @param {object} [opts]
 * @param {number} [opts.port]      0 picks a free port (tests)
 * @param {string} [opts.token]
 * @param {string} [opts.command]   program each pane runs (default: `claude` from PATH)
 * @param {SessionManager} [opts.manager]
 */
export function startServer({
  port = DEFAULT_PORT,
  token = randomBytes(24).toString('hex'),
  command = findOnPath('claude'),
  manager = new SessionManager(),
} = {}) {
  if (!command) return Promise.reject(new Error('`claude` was not found on PATH. Install Claude Code or fix PATH.'));
  ensureSpawnHelperExecutable();

  const server = createServer();
  const getPort = () => server.address().port;

  const routes = {
    'GET /api/health': (req, res) => sendJson(res, 200, { ok: true }),
    'GET /api/sessions': (req, res) => sendJson(res, 200, manager.list()),
    'POST /api/sessions': async (req, res) => {
      const { cwd, cols, rows } = await readJson(req);
      const problem = validateCwd(cwd);
      if (problem) return sendJson(res, 400, { error: problem });
      const session = manager.create({ command, cwd, env: paneEnv(), cols: intOr(cols, 120), rows: intOr(rows, 32) });
      sendJson(res, 201, session);
    },
    'DELETE /api/sessions': (req, res, url) => {
      const removed = manager.remove(url.searchParams.get('id'));
      sendJson(res, removed ? 200 : 404, removed ? { ok: true } : { error: 'no such session' });
    },
  };
  const mounts = [
    { prefix: '/vendor/xterm/', dir: join(MODULES, '@xterm', 'xterm') },
    { prefix: '/vendor/addon-fit/', dir: join(MODULES, '@xterm', 'addon-fit') },
    { prefix: '/', dir: join(ROOT, 'public') },
  ];

  server.on('request', createHandler({ getPort, token, mounts, routes }));
  const { wss } = attachWebSocket(server, { manager, getPort });

  const close = () => {
    manager.removeAll();
    for (const client of wss.clients) client.terminate();
    return new Promise((r) => server.close(r));
  };

  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, () => {
      server.off('error', reject);
      resolvePromise({ server, token, port: getPort(), manager, close });
    });
  });
}

function intOr(value, fallback) {
  return Number.isInteger(value) && value > 0 && value <= 1000 ? value : fallback;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? DEFAULT_PORT);
  startServer({ port })
    .then((app) => {
      console.log(`Claude Team running at http://${HOST}:${app.port}`);
      const shutdown = () => app.close().then(() => process.exit(0));
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error(err.code === 'EADDRINUSE' ? `Port ${port} is already in use. Try PORT=<other> npm start.` : err.message);
      process.exit(1);
    });
}
