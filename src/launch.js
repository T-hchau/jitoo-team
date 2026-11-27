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
