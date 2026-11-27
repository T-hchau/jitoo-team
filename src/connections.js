// Project connections: which projects relate to each other, kept in a small JSON file that any
// Claude session (e.g. a knowledge-map project) can edit. Format:
//   { "connections": [ { "from": "~/Code/knowledge-map", "to": "~/Code/claude-team", "label": "records" } ] }
import { readFileSync, unwatchFile, watchFile } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const DEFAULT_CONNECTIONS_FILE = join(homedir(), '.claude-team', 'connections.json');
const LABEL_MAX = 80;

/** Expand "~", resolve, drop any trailing slash: the form used to match session folders. */
export function normalizePath(p, home = homedir()) {
  if (typeof p !== 'string' || p.trim() === '') return null;
  const expanded = p.trim().replace(/^~(?=$|\/)/, home);
  if (!expanded.startsWith('/')) return null; // relative paths are ambiguous
  return resolve(expanded);
}

/** File text → [{ from, to, label? }]. Invalid JSON or entries are dropped, never thrown. */
export function parseConnections(text, home = homedir()) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  const list = Array.isArray(data) ? data : data?.connections;
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list.flatMap((c) => {
    const from = normalizePath(c?.from, home);
    const to = normalizePath(c?.to, home);
    if (!from || !to || from === to) return [];
    const key = [from, to].sort().join('\0');
    if (seen.has(key)) return [];
    seen.add(key);
    const label = typeof c.label === 'string' && c.label.trim() ? c.label.trim().slice(0, LABEL_MAX) : undefined;
    return [label ? { from, to, label } : { from, to }];
  });
}

/** Read the file now; a missing or unreadable file means no connections. */
export function readConnections(file, home = homedir()) {
  try {
    return parseConnections(readFileSync(file, 'utf8'), home);
  } catch {
    return [];
  }
}

/**
 * Call onChange(list) whenever the file's contents change, including when it is created,
 * replaced atomically or deleted. Polls (cheap: one stat) so all of those cases just work.
 * Returns a function that stops watching.
 */
export function watchConnections(file, onChange, { intervalMs = 500, home = homedir() } = {}) {
  let last = JSON.stringify(readConnections(file, home));
  const listener = () => {
    const list = readConnections(file, home);
    const text = JSON.stringify(list);
    if (text === last) return;
    last = text;
    onChange(list);
  };
  watchFile(file, { interval: intervalMs, persistent: false }, listener);
  return () => unwatchFile(file, listener);
}
