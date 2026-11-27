// Claude Team server: binds to loopback only and wires HTTP, WebSocket, PTY sessions and status.
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createHandler, readJson, sendJson } from './src/http.js';
import { SessionManager, ensureSpawnHelperExecutable } from './src/sessions.js';
import { attachWebSocket } from './src/ws.js';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { buildLaunch, buildPaneSettings, findOnPath, userStatusLineFrom, validateCwd } from './src/launch.js';
import { statuslineSource } from './src/status/sources/statusline.js';
import { tokenMatches } from './src/guard.js';
import { StatusStore } from './src/status/store.js';
import { hooksSource } from './src/status/sources/hooks.js';
import { ptySource } from './src/status/sources/pty.js';

const ROOT = dirname(fileURLToPath(import.meta.url));
const MODULES = join(ROOT, 'node_modules');
const REPORT_SCRIPT = join(ROOT, 'bin', 'report.js');
export const HOST = '127.0.0.1';
export const DEFAULT_PORT = 7420;

/** Status sources, applied in order. Add a source here to feed new data into the dashboard. */
export const SOURCES = [hooksSource, statuslineSource, ptySource];

/** The user's statusLine from ~/.claude/settings.json (read only), or null. */
function readUserStatusLine() {
  try {
    return userStatusLineFrom(readFileSync(join(homedir(), '.claude', 'settings.json'), 'utf8'));
  } catch {
    return null;
  }
}

/** Default launcher: `claude` with per-pane hooks and statusline reporting back to this server. */
export function claudeLauncher(command) {
  const userStatusLine = readUserStatusLine();
  const settings = buildPaneSettings({ nodePath: process.execPath, reportScript: REPORT_SCRIPT, userStatusLine });
  return ({ paneId, serverUrl, token }) => ({
    command,
    ...buildLaunch({
      paneId, sessionId: randomUUID(), serverUrl, token, settings,
      userStatusLineCommand: userStatusLine?.command,
    }),
  });
}

/**
 * Start the server. Resolves once listening.
 * @param {object} [opts]
 * @param {number} [opts.port]      0 picks a free port (tests)
 * @param {string} [opts.token]     secret hook reports must present
 * @param {(ctx: {paneId: string, serverUrl: string, token: string}) => {command: string, args: string[], env: object}} [opts.launcher]
 * @param {SessionManager} [opts.manager]
 */
export function startServer({
  port = DEFAULT_PORT,
  token = randomBytes(24).toString('hex'),
  launcher,
  manager = new SessionManager(),
} = {}) {
  if (!launcher) {
    const claude = findOnPath('claude');
    if (!claude) return Promise.reject(new Error('`claude` was not found on PATH. Install Claude Code or fix PATH.'));
    launcher = claudeLauncher(claude);
  }
  ensureSpawnHelperExecutable();

  const server = createServer();
  const getPort = () => server.address().port;
  const store = new StatusStore(SOURCES);

  manager.on('exit', (id, exitCode) => store.apply({ paneId: id, kind: 'pty-exit', payload: { exitCode } }));
  manager.on('removed', (id) => store.forget(id));

  const routes = {
    'GET /api/health': (req, res) => sendJson(res, 200, { ok: true }),
    'GET /api/sessions': (req, res) => sendJson(res, 200, manager.list()),
    'POST /api/sessions': async (req, res) => {
      const { cwd, cols, rows } = await readJson(req);
      const problem = validateCwd(cwd);
      if (problem) return sendJson(res, 400, { error: problem });
      const paneId = randomUUID();
      const launch = launcher({ paneId, serverUrl: `http://${HOST}:${getPort()}`, token });
      const session = manager.create({ id: paneId, cwd, ...launch, cols: intOr(cols, 120), rows: intOr(rows, 32) });
      sendJson(res, 201, session);
    },
    'DELETE /api/sessions': (req, res, url) => {
      const removed = manager.remove(url.searchParams.get('id'));
      sendJson(res, removed ? 200 : 404, removed ? { ok: true } : { error: 'no such session' });
    },
    // Hook/statusline reports from panes. Token only: these come from report.js, never a browser.
    'POST /api/report': async (req, res) => {
      if (!tokenMatches(req.headers['x-claude-team-token'], token)) return sendJson(res, 403, { error: 'bad token' });
      const { paneId, kind, payload } = await readJson(req);
      if (!manager.info(paneId)) return sendJson(res, 404, { error: 'no such pane' });
      store.apply({ paneId, kind, payload });
      sendJson(res, 200, { ok: true });
    },
  };
  const mounts = [
    { prefix: '/vendor/xterm/', dir: join(MODULES, '@xterm', 'xterm') },
    { prefix: '/vendor/addon-fit/', dir: join(MODULES, '@xterm', 'addon-fit') },
    { prefix: '/', dir: join(ROOT, 'public') },
  ];

  server.on('request', createHandler({ getPort, token, mounts, routes }));
  const { wss } = attachWebSocket(server, { manager, store, getPort });

  const close = () => {
    manager.removeAll();
    for (const client of wss.clients) client.terminate();
    return new Promise((r) => server.close(r));
  };

  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, () => {
      server.off('error', reject);
      resolvePromise({ server, token, port: getPort(), manager, store, close });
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
