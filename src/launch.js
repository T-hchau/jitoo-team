// Launch helpers: where `claude` lives and how a pane is started.
import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

/** Find an executable on PATH (like `which`). Returns its absolute path or null. */
export function findOnPath(name, pathEnv = process.env.PATH ?? '') {
  for (const dir of pathEnv.split(delimiter)) {
    if (!dir) continue;
    const file = join(dir, name);
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return file;
    } catch {
      // not here
    }
  }
  return null;
}

// Markers a running Claude Code session sets for its own children. If the server is started
// from inside a Claude session, panes would inherit them and run as "child" sessions
// (e.g. with transcript saving off). User configuration variables are left untouched.
const SESSION_MARKER_NAMES = new Set(['CLAUDECODE', 'CLAUDE_PID', 'CLAUDE_EFFORT', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_EXECPATH']);
const SESSION_MARKER_PREFIXES = ['CLAUDE_CODE_CHILD_', 'CLAUDE_CODE_SESSION_', 'CLAUDE_CODE_MESSAGING_'];

/** Copy of `env` without parent-session markers. */
export function paneEnv(env = process.env) {
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    if (SESSION_MARKER_NAMES.has(key) || SESSION_MARKER_PREFIXES.some((p) => key.startsWith(p))) continue;
    out[key] = value;
  }
  return out;
}

// Hook events each pane reports to the server.
export const REPORTED_HOOKS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Notification', 'Stop', 'SessionEnd'];

/** Quote a string for a POSIX shell. */
export function shellQuote(s) {
  return `'${String(s).replaceAll("'", `'\\''`)}'`;
}

/**
 * Settings passed with `--settings` for one launch only (the user's settings files are not touched).
 * Hook commands use absolute paths so they work even if `node` is not on the hook shell's PATH.
 */
export function buildPaneSettings({ nodePath, reportScript, userStatusLine }) {
  const run = (mode) => `${shellQuote(nodePath)} ${shellQuote(reportScript)} ${mode}`;
  const hooks = {};
  for (const event of REPORTED_HOOKS) hooks[event] = [{ hooks: [{ type: 'command', command: run('hook'), timeout: 5 }] }];
  const statusLine = { type: 'command', command: run('statusline') };
  if (userStatusLine?.padding !== undefined) statusLine.padding = userStatusLine.padding;
  return { hooks, statusLine };
}

/**
 * The user's own statusLine command from their settings JSON text, or null.
 * Our pane statusline runs it and prints its output, so the pane looks the same as a normal terminal.
 */
export function userStatusLineFrom(settingsText) {
  try {
    const s = JSON.parse(settingsText)?.statusLine;
    return s?.type === 'command' && typeof s.command === 'string' && s.command.trim() ? s : null;
  } catch {
    return null;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Claude session ids are UUIDs; anything else is rejected before it reaches argv. */
export function isSessionId(value) {
  return typeof value === 'string' && UUID.test(value);
}

/**
 * argv and env for one pane. A new pane gets a fresh `--session-id` (so it is resumable from
 * the start); a resumed pane uses `--resume <id>`. `appendSystemPrompt`, when given, is added
 * to Claude's default system prompt for this launch.
 * @param {{ paneId: string, sessionId: string, resumeId?: string, serverUrl: string, token: string,
 *           settings: object, userStatusLineCommand?: string, appendSystemPrompt?: string,
 *           baseEnv?: object }} opts
 * @returns {{ args: string[], env: object, claudeSessionId: string }}
 */
export function buildLaunch({ paneId, sessionId, resumeId, serverUrl, token, settings, userStatusLineCommand, appendSystemPrompt, baseEnv = process.env }) {
  if (resumeId !== undefined && !isSessionId(resumeId)) throw new Error('invalid session id');
  const env = { ...paneEnv(baseEnv), CLAUDE_TEAM_URL: serverUrl, CLAUDE_TEAM_TOKEN: token, CLAUDE_TEAM_PANE: paneId };
  if (userStatusLineCommand) env.CLAUDE_TEAM_USER_STATUSLINE = userStatusLineCommand;
  const sessionArgs = resumeId ? ['--resume', resumeId] : ['--session-id', sessionId];
  const promptArgs = appendSystemPrompt ? ['--append-system-prompt', appendSystemPrompt] : [];
  return {
    args: [...sessionArgs, '--settings', JSON.stringify(settings), ...promptArgs],
    env,
    claudeSessionId: resumeId ?? sessionId,
  };
}

/** A pane may only start in an existing directory given as an absolute path. */
export function validateCwd(cwd) {
  if (typeof cwd !== 'string' || cwd.trim() === '') return 'folder is required';
  if (!isAbsolute(cwd)) return 'folder must be an absolute path';
  try {
    if (!statSync(cwd).isDirectory()) return 'not a folder';
  } catch {
    return 'folder does not exist';
  }
  return null;
}
