// SessionManager: owns the PTY processes. One entry per pane.
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { chmodSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const pty = require('node-pty');

/**
 * node-pty's prebuilt macOS `spawn-helper` can be published without its execute bit,
 * which makes every spawn fail with "posix_spawnp failed". Fix it once, at startup.
 */
export function ensureSpawnHelperExecutable() {
  if (process.platform !== 'darwin') return;
  const root = dirname(dirname(require.resolve('node-pty')));
  const candidates = [
    join(root, 'build', 'Release', 'spawn-helper'),
    join(root, 'prebuilds', `darwin-${process.arch}`, 'spawn-helper'),
  ];
  for (const file of candidates) {
    try {
      const { mode } = statSync(file);
      if ((mode & 0o111) === 0) chmodSync(file, mode | 0o755);
    } catch {
      // Missing candidate: node-pty uses the other location.
    }
  }
}

/** Keeps the newest `limit` characters of a stream. */
export class RingBuffer {
  #chunks = [];
  #size = 0;

  constructor(limit) {
    this.limit = limit;
  }

  push(data) {
    this.#chunks.push(data);
    this.#size += data.length;
    while (this.#size > this.limit && this.#chunks.length > 1) {
      this.#size -= this.#chunks.shift().length;
    }
    if (this.#size > this.limit) {
      // A single chunk larger than the limit: keep its tail.
      this.#chunks[0] = this.#chunks[0].slice(this.#size - this.limit);
      this.#size = this.limit;
    }
  }

  toString() {
    return this.#chunks.join('');
  }
}

export const SCROLLBACK_CHARS = 256 * 1024;

/** Emits 'created' (info), 'output' (id, data), 'exit' (id, exitCode), 'removed' (id). */
export class SessionManager extends EventEmitter {
  #sessions = new Map();
  #spawn;

  /** @param {{ spawn?: typeof pty.spawn }} [opts]  spawn is injectable for tests */
  constructor({ spawn = pty.spawn } = {}) {
    super();
    this.#spawn = spawn;
  }

  /**
   * Start a process in a PTY.
   * @param {{ id?: string, command: string, args?: string[], cwd: string, env?: object, cols?: number, rows?: number }} opts
   * @returns {{ id: string, cwd: string, command: string }}
   */
  create({ id = randomUUID(), command, args = [], cwd, env = process.env, cols = 120, rows = 32 }) {
    if (this.#sessions.has(id)) throw new Error(`session ${id} already exists`);
    const proc = this.#spawn(command, args, {
      name: 'xterm-256color',
      cwd,
      cols,
      rows,
      env: { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor' },
    });
    const session = {
      id, cwd, command, proc, cols, rows,
      exited: false, exitCode: null,
      scrollback: new RingBuffer(SCROLLBACK_CHARS),
    };
    this.#sessions.set(id, session);

    proc.onData((data) => {
      session.scrollback.push(data);
      this.emit('output', id, data);
    });
    proc.onExit(({ exitCode }) => {
      session.exited = true;
      session.exitCode = exitCode;
      this.emit('exit', id, exitCode);
    });
    const info = this.info(id);
    this.emit('created', info);
    return info;
  }

  /** Recent output of a session ('' if unknown), for replay after a page reload. */
  scrollback(id) {
    return this.#sessions.get(id)?.scrollback.toString() ?? '';
  }

  /**
   * Make a full-screen program repaint itself: shrink by one column, then restore.
   * Replayed raw output alone can leave a redrawing interface garbled.
   */
  redraw(id, delayMs = 60) {
    const s = this.#live(id);
    if (!s || s.cols < 2) return false;
    s.proc.resize(s.cols - 1, s.rows);
    setTimeout(() => this.#live(id)?.proc.resize(s.cols, s.rows), delayMs);
    return true;
  }

  /** Public view of a session (no process handle), or null. */
  info(id) {
    const s = this.#sessions.get(id);
    return s ? { id: s.id, cwd: s.cwd, command: s.command, exited: s.exited, exitCode: s.exitCode } : null;
  }

  list() {
    return [...this.#sessions.keys()].map((id) => this.info(id));
  }

  /** @returns {boolean} false if the session is unknown or has exited */
  write(id, data) {
    const s = this.#live(id);
    if (!s || typeof data !== 'string') return false;
    s.proc.write(data);
    return true;
  }

  /**
   * Type a prompt into the session and send it, as if pasted then Enter was pressed. The paste
   * markers keep its newlines from sending early; Enter follows after a pause so the terminal
   * app has taken in the paste first.
   * @returns {boolean} false if the session is unknown or has exited
   */
  submit(id, text, enterDelayMs = 150) {
    if (!this.write(id, `\x1b[200~${text}\x1b[201~`)) return false;
    setTimeout(() => this.write(id, '\r'), enterDelayMs).unref?.();
    return true;
  }

  resize(id, cols, rows) {
    const s = this.#live(id);
    if (!s || !validSize(cols) || !validSize(rows)) return false;
    s.cols = cols;
    s.rows = rows;
    s.proc.resize(cols, rows);
    return true;
  }

  /** Stop the process (if running) and forget the session. */
  remove(id) {
    const s = this.#sessions.get(id);
    if (!s) return false;
    this.#sessions.delete(id);
    if (!s.exited) s.proc.kill();
    this.emit('removed', id);
    return true;
  }

  /** Kill everything (server shutdown). */
  removeAll() {
    for (const id of [...this.#sessions.keys()]) this.remove(id);
  }

  #live(id) {
    const s = this.#sessions.get(id);
    return s && !s.exited ? s : null;
  }
}

function validSize(n) {
  return Number.isInteger(n) && n > 0 && n <= 1000;
}
