// Checks a project graph against the folder's real files: listed files that don't exist, and
// source files that no part lists. Listing the source files runs git, so it is async and is
// sent to the page after the charts themselves (see FlowWatcher in flows.js).
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const CODE = /\.(js|mjs|cjs|jsx|ts|tsx|py|go|rs|java|rb|sh|html|css)$/;
const NOT_RUN = /(^|\/)(test|tests|__tests__|docs)\/|\.(test|spec)\.[^/]+$/;
const GIT_TIMEOUT_MS = 3000;

/** Whether a folder-relative path is a source file that runs: code, not a test or a doc. */
export const isSource = (path) => CODE.test(path) && !NOT_RUN.test(path);

/**
 * The folder's source files (relative, sorted): tracked and new files git doesn't ignore, that
 * still exist. Resolves to null when the folder is not a git repo or git fails or is slow.
 * @returns {Promise<string[] | null>}
 */
export function sourceFiles(cwd, { timeoutMs = GIT_TIMEOUT_MS } = {}) {
  const args = ['ls-files', '-z', '--cached', '--others', '--exclude-standard'];
  return new Promise((done) => {
    execFile('git', args, { cwd, timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 }, (err, stdout) => {
      if (err) return done(null);
      const paths = new Set(stdout.split('\0').filter((p) => p && isSource(p) && existsSync(join(cwd, p))));
      done([...paths].sort());
    });
  });
}

/**
 * What the graph gets wrong about the files: `missing` lists its files that don't exist,
 * `unowned` the source files (from sourceFiles) that no part lists, or null without that list.
 * Paths are relative to `cwd`. The graph's own files are absolute (see parseFlow).
 * @returns {{ missing: string[], unowned: string[] | null }}
 */
export function checkGraph(project, cwd, files) {
  const listed = new Set(project.nodes.flatMap((n) => n.files));
  const missing = [...listed].filter((f) => !existsSync(f)).map((f) => relative(cwd, f)).sort();
  const unowned = files ? files.filter((f) => !listed.has(join(cwd, f))) : null;
  return { missing, unowned };
}
