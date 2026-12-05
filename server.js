// Jitoo Team server: binds to loopback only and wires HTTP, WebSocket, PTY sessions,
// status reporting and the resume registry.
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createHandler, readJson, sendJson } from './src/http.js';
import { tokenMatches } from './src/guard.js';
import { SessionManager, ensureSpawnHelperExecutable } from './src/sessions.js';
import { attachWebSocket } from './src/ws.js';
import { buildLaunch, buildPaneSettings, findOnPath, isSessionId, userStatusLineFrom, validateCwd } from './src/launch.js';
import { FlowWatcher } from './src/flows.js';
import { cleanNote, fixRequest, graphRequest } from './src/flow-instruction.js';
import { atPrompt } from './public/overview.js';
import { Registry } from './src/registry.js';
import { chooseFolder, listProjects } from './src/folders.js';
import { PROJECTS_DIR, listSessions, transcriptDigest } from './src/transcripts.js';
import { StatusStore } from './src/status/store.js';
import { hooksSource } from './src/status/sources/hooks.js';
import { activitySource } from './src/status/sources/activity.js';
import { flowSource } from './src/status/sources/flow.js';
import { filesSource } from './src/status/sources/files.js';
import { statuslineSource } from './src/status/sources/statusline.js';
import { providerOf, settingsEnv } from './src/provider.js';
import { tokensSource } from './src/status/sources/tokens.js';
import { replySource } from './src/status/sources/reply.js';
import { questionSource } from './src/status/sources/question.js';
import { ptySource } from './src/status/sources/pty.js';
import { answerSource } from './src/status/sources/answer.js';

const ROOT = dirname(fileURLToPath(import.meta.url));
const MODULES = join(ROOT, 'node_modules');
const REPORT_SCRIPT = join(ROOT, 'bin', 'report.js');
export const HOST = '127.0.0.1';
export const DEFAULT_PORT = 7420;
export const DEFAULT_REGISTRY_FILE = join(ROOT, 'data', 'sessions.json');

/** Status sources, applied in order. Add a source here to feed new data into the dashboard. */
export const SOURCES = [hooksSource, activitySource, flowSource, filesSource, statuslineSource, tokensSource, replySource, questionSource, ptySource, answerSource];

/** Hook events after which token totals are re-read from the transcript. */
const TOKEN_REFRESH_EVENTS = new Set(['SessionStart', 'Stop', 'SessionEnd']);
/**
 * Statusline reports also refresh totals (at most this often per pane): the Stop hook can fire
 * before Claude Code has written the turn's final assistant line to the transcript.
 */
const STATUSLINE_TOKEN_REFRESH_MS = 5000;
/** Grace period before auto-stop, long enough to survive a page reload. */
const AUTO_STOP_MS = 10_000;

/** The text of ~/.claude/settings.json (read only), or '' when missing. */
function readUserSettings() {
  try {
    return readFileSync(join(homedir(), '.claude', 'settings.json'), 'utf8');
  } catch {
    return '';
  }
}

/** The user's statusLine from ~/.claude/settings.json, or null. */
const readUserStatusLine = () => userStatusLineFrom(readUserSettings());

/** Default launcher: `claude` with per-pane hooks and statusline reporting back to this server. */
export function claudeLauncher(command) {
  const userStatusLine = readUserStatusLine();
  const settings = buildPaneSettings({ nodePath: process.execPath, reportScript: REPORT_SCRIPT, userStatusLine });
  return ({ paneId, cwd, serverUrl, token, resumeId }) => ({
    command,
    ...buildLaunch({
      paneId, sessionId: randomUUID(), resumeId, serverUrl, token, settings,
      userStatusLineCommand: userStatusLine?.command, cwd,
    }),
  });
}

/**
 * Start the server. Resolves once listening.
 * @param {object} [opts]
 * @param {number} [opts.port]      0 picks a free port (tests)
 * @param {string} [opts.token]     secret hook reports must present
 * @param {(ctx: {paneId: string, cwd: string, serverUrl: string, token: string, resumeId?: string}) =>
 *         {command: string, args: string[], env: object, claudeSessionId: string}} [opts.launcher]
 * @param {SessionManager} [opts.manager]
 * @param {string} [opts.registryFile]  where resumable panes are remembered
 * @param {string} [opts.projectsDir]   where transcripts may be read from (tests override)
 * @param {number} [opts.statuslineRefreshMs]  min gap between statusline-triggered token refreshes
 * @param {number} [opts.autoStopMs]  if set, call onIdle once no page has been connected for this long
 * @param {() => void} [opts.onIdle]
 * @param {(o: {defaultDir: string}) => Promise<{path?: string, cancelled?: boolean}>} [opts.pickFolder]
 * @param {number} [opts.flowsPollMs]  how often each open session's flowcharts folder is checked
 * @param {boolean} [opts.autoResume]  on start, resume every saved session you didn't end yourself
 */
export function startServer({
  port = DEFAULT_PORT,
  token = randomBytes(24).toString('hex'),
  launcher,
  manager = new SessionManager(),
  registryFile = DEFAULT_REGISTRY_FILE,
  projectsDir = PROJECTS_DIR,
  statuslineRefreshMs = STATUSLINE_TOKEN_REFRESH_MS,
  autoStopMs,
  onIdle = () => {},
  pickFolder = chooseFolder,
  flowsPollMs = 500,
  autoResume = false,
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
  // Foundry, Bedrock, Vertex and API keys have no 5h / 7d limits: the usage line names the provider instead.
  const provider = providerOf(process.env, settingsEnv(readUserSettings()));
  if (provider) store.account.provider = provider;
  const registry = new Registry(registryFile);

  manager.on('exit', (id, exitCode) => store.apply({ paneId: id, kind: 'pty-exit', payload: { exitCode } }));
  // A session whose process ends while the server runs was ended by you (/exit, Ctrl-D): don't
  // bring it back on the next start. Exits caused by the server shutting down don't count.
  let stopping = false;
  manager.on('exit', (id) => {
    if (!stopping && registry.get(id)) registry.upsert({ paneId: id, ended: true });
  });
  manager.on('removed', (id) => store.forget(id));
  // Keep the resume id current: it changes on /clear, and `--resume` may continue under a new id.
  store.on('pane', (id, state) => {
    const entry = registry.get(id);
    if (entry && state.claudeSessionId && state.claudeSessionId !== entry.claudeSessionId) {
      registry.upsert({ paneId: id, claudeSessionId: state.claudeSessionId });
    }
  });

  let picking = false;

  /** Registry entries with no running pane: shown as "Resume" chips. */
  const dormant = () => registry.all().filter((e) => !manager.info(e.paneId));

  const lastTokenRefresh = new Map();
  manager.on('removed', (id) => lastTokenRefresh.delete(id));

  function shouldRefreshTokens(paneId, kind, payload) {
    if (kind === 'hook') return TOKEN_REFRESH_EVENTS.has(payload?.hook_event_name);
    if (kind !== 'statusline') return false;
    const now = Date.now();
    if (now - (lastTokenRefresh.get(paneId) ?? 0) < statuslineRefreshMs) return false;
    lastTokenRefresh.set(paneId, now);
    return true;
  }

  /** Re-read the transcript: token totals, plus a brief of Claude's latest reply. */
  async function refreshTokens(paneId) {
    const digest = await transcriptDigest(store.pane(paneId).transcriptPath, projectsDir);
    if (!digest) return;
    store.apply({ paneId, kind: 'tokens', payload: digest.usage });
    if (digest.reply) store.apply({ paneId, kind: 'reply', payload: { text: digest.reply, question: digest.question } });
  }

  /**
   * Start a pane (or resume a Claude session in one). replacePaneId retires the exited/dormant
   * pane being resumed so it isn't listed twice. Returns the session, or { error }.
   */
  function startPane({ cwd, cols, rows, resumeId, replacePaneId }) {
    const problem = validateCwd(cwd);
    if (problem) return { error: problem };
    if (resumeId !== undefined && !isSessionId(resumeId)) return { error: 'invalid session id' };

    const paneId = randomUUID();
    const { claudeSessionId, ...launch } = launcher({ paneId, cwd, serverUrl: `http://${HOST}:${getPort()}`, token, resumeId });
    if (typeof replacePaneId === 'string') {
      manager.remove(replacePaneId);
      registry.remove(replacePaneId);
    }
    const session = manager.create({ id: paneId, cwd, ...launch, cols: intOr(cols, 120), rows: intOr(rows, 32) });
    registry.upsert({ paneId, cwd, claudeSessionId });
    return session;
  }

  /** Bring back every saved session that was still running when the server last stopped. */
  function resumeSaved() {
    for (const e of dormant()) {
      if (e.ended) continue;
      const result = startPane({ cwd: e.cwd, resumeId: e.claudeSessionId, replacePaneId: e.paneId });
      if (result.error) console.error(`Could not resume ${e.cwd}: ${result.error}`);
    }
  }

  const routes = {
    'GET /api/health': (req, res) => sendJson(res, 200, { ok: true }),
    'GET /api/sessions': (req, res) => sendJson(res, 200, manager.list()),
    // Start a pane. With resumeId it continues that Claude session.
    'POST /api/sessions': async (req, res) => {
      const { cwd, cols, rows, resumeId, replacePaneId } = await readJson(req);
      const result = startPane({ cwd, cols, rows, resumeId, replacePaneId });
      sendJson(res, result.error ? 400 : 201, result);
    },
    // Closing a pane is deliberate: stop it and forget it (server shutdown keeps entries).
    'DELETE /api/sessions': (req, res, url) => {
      const id = url.searchParams.get('id');
      const removed = manager.remove(id);
      registry.remove(id);
      sendJson(res, removed ? 200 : 404, removed ? { ok: true } : { error: 'no such session' });
    },
    'GET /api/dormant': (req, res) => sendJson(res, 200, dormant()),
    'GET /api/projects': async (req, res) => sendJson(res, 200, await listProjects({ projectsDir })),
    // Native folder picker. POST so the same-origin guard applies (other sites can't pop dialogs).
    'POST /api/pick-folder': async (req, res) => {
      if (picking) return sendJson(res, 409, { error: 'a folder picker is already open' });
      const { defaultDir } = await readJson(req);
      picking = true;
      try {
        const result = await pickFolder({ defaultDir: validateCwd(defaultDir) ? homedir() : defaultDir });
        sendJson(res, 200, result);
      } finally {
        picking = false;
      }
    },
    // Past Claude sessions for a folder (for the resume picker).
    'GET /api/history': async (req, res, url) => {
      const cwd = url.searchParams.get('cwd');
      const problem = validateCwd(cwd);
      if (problem) return sendJson(res, 400, { error: problem });
      const running = new Set(manager.list().filter((s) => !s.exited).map((s) => store.pane(s.id).claudeSessionId));
      const sessions = await listSessions(cwd, { projectsDir });
      sendJson(res, 200, sessions.map((s) => ({ ...s, running: running.has(s.sessionId) })));
    },
    'DELETE /api/dormant': (req, res, url) => {
      const id = url.searchParams.get('id');
      const ok = !manager.info(id) && registry.remove(id);
      sendJson(res, ok ? 200 : 404, ok ? { ok: true } : { error: 'no such entry' });
    },
    // Hook/statusline reports from panes. Token only: these come from report.js, never a browser.
    'POST /api/report': async (req, res) => {
      if (!tokenMatches(req.headers['x-claude-team-token'], token)) return sendJson(res, 403, { error: 'bad token' });
      const { paneId, kind, payload } = await readJson(req);
      if (!manager.info(paneId)) return sendJson(res, 404, { error: 'no such pane' });
      store.apply({ paneId, kind, payload });
      if (shouldRefreshTokens(paneId, kind, payload)) await refreshTokens(paneId);
      sendJson(res, 200, { ok: true });
    },
  };
  const mounts = [
    { prefix: '/vendor/xterm/', dir: join(MODULES, '@xterm', 'xterm') },
    { prefix: '/vendor/addon-fit/', dir: join(MODULES, '@xterm', 'addon-fit') },
    { prefix: '/', dir: join(ROOT, 'public') },
  ];

  server.on('request', createHandler({ getPort, token, mounts, routes }));
  /** Type request(cwd) into a bot, only while it waits at its prompt (keys would answer a dialog otherwise). */
  function askAtPrompt(id, request) {
    const info = typeof id === 'string' ? manager.info(id) : null;
    if (!info || !atPrompt(store.pane(id), info.exited)) return false;
    return manager.submit(id, request(info.cwd));
  }
  /** Ask a bot to draw its project graph. */
  const drawGraph = (id) => askAtPrompt(id, graphRequest);
  /** Ask a bot to fix its project graph; `note` says what's wrong (blank: check it again). */
  const fixGraph = (id, note) => askAtPrompt(id, (cwd) => fixRequest(cwd, cleanNote(note)));

  const { wss, broadcast } = attachWebSocket(server, { manager, store, getPort, dormant, flows: () => flows.all(), drawGraph, fixGraph });
  const flows = new FlowWatcher({ intervalMs: flowsPollMs, onChange: (cwd, charts) => broadcast({ type: 'flows', cwd, ...charts }) });
  // Charts are watched for every bot's folder: running, ended and paused.
  const syncFlows = () => flows.sync([...manager.list().map((s) => s.cwd), ...dormant().map((e) => e.cwd)]);
  for (const event of ['created', 'exit', 'removed']) manager.on(event, syncFlows);
  registry.on('change', syncFlows);
  syncFlows(); // paused bots from the saved registry, before any pane starts
  server.on('close', () => flows.stopAll());
  const sendDormant = () => broadcast({ type: 'dormant', list: dormant() });
  registry.on('change', sendDormant);
  manager.on('created', sendDormant);
  manager.on('removed', sendDormant);

  // "Closing the app" = the last page disconnects. Wait a bit so a page reload doesn't count.
  if (autoStopMs) {
    let idleTimer;
    wss.on('connection', (ws) => {
      clearTimeout(idleTimer);
      ws.on('close', () => {
        if (wss.clients.size > 0) return;
        idleTimer = setTimeout(() => { if (wss.clients.size === 0) onIdle(); }, autoStopMs);
      });
    });
    server.on('close', () => clearTimeout(idleTimer));
  }

  const close = () => {
    stopping = true; // these exits are ours, not the user's: sessions stay resumable
    manager.removeAll();
    for (const client of wss.clients) client.terminate();
    return new Promise((r) => server.close(r));
  };

  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, () => {
      server.off('error', reject);
      if (autoResume) resumeSaved(); // needs the port: panes report back to it
      resolvePromise({ server, token, port: getPort(), manager, store, registry, drawGraph, fixGraph, close });
    });
  });
}

function intOr(value, fallback) {
  return Number.isInteger(value) && value > 0 && value <= 1000 ? value : fallback;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? DEFAULT_PORT);
  // Set by the Desktop app's launcher: stop when the last Jitoo Team tab is closed.
  const autoStop = process.env.CLAUDE_TEAM_AUTO_STOP === '1';
  let shutdown = () => process.exit(0);
  startServer({
    port,
    autoResume: true,
    autoStopMs: autoStop ? AUTO_STOP_MS : undefined,
    onIdle: () => {
      console.log('No Jitoo Team page open: stopping.');
      shutdown();
    },
  })
    .then((app) => {
      console.log(`Jitoo Team running at http://${HOST}:${app.port}${autoStop ? ' (stops when its last tab closes)' : ''}`);
      shutdown = () => app.close().then(() => process.exit(0));
      process.on('SIGINT', () => shutdown());
      process.on('SIGTERM', () => shutdown());
    })
    .catch((err) => {
      console.error(err.code === 'EADDRINUSE' ? `Port ${port} is already in use. Try PORT=<other> npm start.` : err.message);
      process.exit(1);
    });
}
