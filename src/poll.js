// Polling file watcher shared by everything that follows files on disk.
// fs.watch misses atomic replaces and fs.watchFile takes its first reading asynchronously
// (a file created right after watching starts can be missed), so we poll our own cheap stat.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** Identity + size + mtime of one file: changes on every edit, atomic replace, create or delete. */
export function fileSignature(file) {
  try {
    const s = statSync(file);
    return `${s.ino}:${s.size}:${s.mtimeMs}`;
  } catch {
    return 'missing';
  }
}

/** Signature of every file in `dir` whose name passes `keep`, sorted by name. */
export function dirSignature(dir, keep = () => true) {
  let names;
  try {
    names = readdirSync(dir).filter(keep).sort();
  } catch {
    return 'missing';
  }
  return names.map((n) => `${n}=${fileSignature(join(dir, n))}`).join('|');
}

/**
 * Call onChange(value) whenever read() gives a different value. read() runs only when
 * signature() changes, so an idle poll costs one stat. Returns a function that stops.
 * @template T
 * @param {{ signature: () => string, read: () => T, onChange: (value: T) => void, intervalMs?: number }} opts
 */
export function poll({ signature, read, onChange, intervalMs = 500 }) {
  let sig = signature(); // taken before the read: any later change gets noticed
  let last = JSON.stringify(read());
  const timer = setInterval(() => {
    const next = signature();
    if (next === sig) return;
    sig = next;
    const value = read();
    const text = JSON.stringify(value);
    if (text === last) return;
    last = text;
    onChange(value);
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
