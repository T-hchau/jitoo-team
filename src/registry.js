// Registry: remembers panes on disk so they can be resumed after a server restart.
// Entry: { paneId, cwd, claudeSessionId, label, updatedAt }. Emits 'change'.
import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';

const isEntry = (e) => e && typeof e.paneId === 'string' && typeof e.cwd === 'string' && typeof e.claudeSessionId === 'string';

export class Registry extends EventEmitter {
  #file;
  #entries = new Map();

  constructor(file) {
    super();
    this.#file = file;
    this.#load();
  }

  all() {
    return [...this.#entries.values()];
  }

  get(paneId) {
    return this.#entries.get(paneId) ?? null;
  }

  /** Add or update an entry (fields merged). */
  upsert({ paneId, ...fields }) {
    const prev = this.#entries.get(paneId) ?? { paneId };
    const next = { ...prev, ...fields, label: fields.label ?? prev.label ?? basename(fields.cwd ?? prev.cwd ?? '') };
    if (!isEntry(next)) throw new Error('registry entry needs paneId, cwd and claudeSessionId');
    if (JSON.stringify(prev) === JSON.stringify(next)) return prev;
    next.updatedAt = new Date().toISOString();
    this.#entries.set(paneId, next);
    this.#save();
    return next;
  }

  remove(paneId) {
    if (!this.#entries.delete(paneId)) return false;
    this.#save();
    return true;
  }

  #load() {
    let list;
    try {
      list = JSON.parse(readFileSync(this.#file, 'utf8'));
    } catch {
      return; // missing or corrupt file: start empty (it is rewritten on the next change)
    }
    if (!Array.isArray(list)) return;
    for (const e of list) if (isEntry(e)) this.#entries.set(e.paneId, e);
  }

  #save() {
    mkdirSync(dirname(this.#file), { recursive: true });
    const tmp = `${this.#file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(this.all(), null, 2)}\n`);
    renameSync(tmp, this.#file); // atomic: never leaves a half-written file
    this.emit('change');
  }
}
