// Choosing a project folder: the native macOS folder picker, and recently used projects.
import { execFile } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { PROJECTS_DIR, readHead, summarizeHead } from './transcripts.js';

// AppleScript run by osascript. The default folder arrives as argv, so no quoting issues.
const PICKER_SCRIPT = [
  'on run argv',
  '  tell me to activate',
  '  set defaultFolder to POSIX file (item 1 of argv)',
  '  try',
  '    return POSIX path of (choose folder with prompt "Choose a project folder for Claude" default location defaultFolder)',
  '  on error number -128',
  '    return ""', // user pressed Cancel
  '  end try',
  'end run',
];

/**
 * Show the native folder picker. Resolves { path } or { cancelled: true }.
 * @param {{ defaultDir: string, exec?: typeof execFile }} opts  exec is injectable for tests
 */
export function chooseFolder({ defaultDir, exec = execFile }) {
  const args = PICKER_SCRIPT.flatMap((line) => ['-e', line]).concat(['--', defaultDir]);
  return new Promise((resolve, reject) => {
    exec('/usr/bin/osascript', args, (err, stdout) => {
      if (err) return reject(new Error('could not open the folder picker'));
      const path = String(stdout).trim().replace(/(.)\/$/, '$1'); // drop trailing slash, keep "/"
      resolve(path ? { path } : { cancelled: true });
    });
  });
}

/**
 * Folders you've used Claude in, newest first: [{ cwd, lastUsed }].
 * Reads the newest transcript's head in each ~/.claude/projects folder for its real cwd,
 * and keeps only folders that still exist.
 */
export async function listProjects({ projectsDir = PROJECTS_DIR, limit = 20 } = {}) {
  let dirs;
  try {
    dirs = await readdir(projectsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = await Promise.all(dirs.filter((d) => d.isDirectory()).map(async (d) => {
    try {
      const dir = join(projectsDir, d.name);
      const files = (await readdir(dir)).filter((n) => n.endsWith('.jsonl'));
      const timed = await Promise.all(files.map(async (n) => ({ n, t: (await stat(join(dir, n))).mtimeMs })));
      const newest = timed.sort((a, b) => b.t - a.t)[0];
      if (!newest) return null;
      const { cwd } = summarizeHead(await readHead(join(dir, newest.n)));
      if (!cwd || !(await stat(cwd)).isDirectory()) return null;
      return { cwd, lastUsed: newest.t };
    } catch {
      return null; // unreadable folder, or the project folder no longer exists
    }
  }));
  // Several Claude folders can map to one cwd: keep the newest.
  const byCwd = new Map();
  for (const p of found) if (p && (byCwd.get(p.cwd)?.lastUsed ?? 0) < p.lastUsed) byCwd.set(p.cwd, p);
  return [...byCwd.values()]
    .sort((a, b) => b.lastUsed - a.lastUsed)
    .slice(0, limit)
    .map((p) => ({ cwd: p.cwd, lastUsed: new Date(p.lastUsed).toISOString() }));
}
