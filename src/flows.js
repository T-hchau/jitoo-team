// Feature flowcharts the bots keep in <cwd>/.claude-team/flows/*.json (see flow-instruction.js).
// The server polls the folder of every open session and sends the parsed charts to the page.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { flowsDir } from './flow-instruction.js';
import { dirSignature, poll } from './poll.js';

export const MAX_NODES = 40;
const LABEL_MAX = 80;
const MAX_FILE_BYTES = 256 * 1024;
const isJson = (name) => name.endsWith('.json');

const text = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, LABEL_MAX) : null);
const nodeId = (v) => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);

/**
 * Chart file text → { path, feature, nodes: [{id, label, files}], edges: [[from, to]] }, or null
 * if it has no usable nodes. Bad parts are dropped, never thrown. `files` become absolute.
 */
export function parseFlow(source, cwd, path) {
  let data;
  try {
    data = JSON.parse(source);
  } catch {
    return null;
  }
  if (!Array.isArray(data?.nodes)) return null;
  const nodes = [];
  const ids = new Set();
  for (const n of data.nodes) {
    const id = nodeId(n?.id);
    if (!id || ids.has(id)) continue;
    ids.add(id);
    const files = Array.isArray(n.files) ? n.files.filter((f) => typeof f === 'string' && f.trim()).map((f) => resolve(cwd, f.trim())) : [];
    nodes.push({ id, label: text(n.label) ?? id.slice(0, LABEL_MAX), files: [...new Set(files)] });
    if (nodes.length === MAX_NODES) break;
  }
  if (nodes.length === 0) return null;
  const kept = new Set(nodes.map((n) => n.id));
  const seen = new Set();
  const edges = [];
  for (const e of Array.isArray(data.edges) ? data.edges : []) {
    const [a, b] = Array.isArray(e) ? e : [e?.from, e?.to];
    const from = nodeId(a);
    const to = nodeId(b);
    if (!kept.has(from) || !kept.has(to) || from === to || seen.has(`${from}\0${to}`)) continue;
    seen.add(`${from}\0${to}`);
    edges.push([from, to]);
  }
  return { path, feature: text(data.feature) ?? basename(path, '.json'), nodes, edges };
}

/** Every valid chart in the folder's flows directory, sorted by file name. */
export function readFlows(cwd) {
  const dir = flowsDir(cwd);
  let names;
  try {
    names = readdirSync(dir).filter(isJson).sort();
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const path = join(dir, name);
    try {
      if (statSync(path).size > MAX_FILE_BYTES) return [];
      const flow = parseFlow(readFileSync(path, 'utf8'), cwd, path);
      return flow ? [flow] : [];
    } catch {
      return [];
    }
  });
}

/**
 * Polls the flows folder of each folder passed to sync(), and calls onChange(cwd, list) when a
 * folder starts being watched and whenever its charts change.
 */
export class FlowWatcher {
  #watched = new Map(); // cwd → { list, stop }
  #onChange;
  #intervalMs;

  constructor({ onChange = () => {}, intervalMs = 500 } = {}) {
    this.#onChange = onChange;
    this.#intervalMs = intervalMs;
  }

  /** Watch exactly these folders: start new ones, stop the ones no longer listed. */
  sync(cwds) {
    const want = new Set(cwds);
    for (const [cwd, entry] of this.#watched) {
      if (want.has(cwd)) continue;
      entry.stop();
      this.#watched.delete(cwd);
    }
    for (const cwd of want) {
      if (this.#watched.has(cwd)) continue;
      const entry = { list: readFlows(cwd) };
      entry.stop = poll({
        signature: () => dirSignature(flowsDir(cwd), isJson),
        read: () => readFlows(cwd),
        onChange: (list) => { entry.list = list; this.#onChange(cwd, list); },
        intervalMs: this.#intervalMs,
      });
      this.#watched.set(cwd, entry);
      this.#onChange(cwd, entry.list);
    }
  }

  /** [{ cwd, list }] for every watched folder (sent to a page when it connects). */
  all() {
    return [...this.#watched].map(([cwd, { list }]) => ({ cwd, list }));
  }

  stopAll() {
    this.sync([]);
  }
}
