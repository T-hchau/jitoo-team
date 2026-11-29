// Charts the bots keep (see flow-instruction.js): feature flowcharts in <cwd>/.claude-team/flows/*.json
// and one project graph in <cwd>/.claude-team/project.json. The server polls the folder of every
// open session and sends the parsed charts to the page.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { flowsDir, projectFile } from './flow-instruction.js';
import { dirSignature, fileSignature, poll } from './poll.js';

export const MAX_NODES = 40;
const LABEL_MAX = 80;
const MAX_FILE_BYTES = 256 * 1024;
const isJson = (name) => name.endsWith('.json');

const ABOUT_MAX = 120;
const ROLE_MAX = 60;
const text = (v, max = LABEL_MAX) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const nodeId = (v) => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);

/**
 * Chart file text → { path, feature, nodes: [{id, label, about?, files}], edges: [[from, to]], roles? }, or null
 * if it has no usable nodes. An edge may carry a third item, its role (what goes across it): `roles`
 * maps "from\0to" to it. Bad parts are dropped, never thrown. `files` become absolute.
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
    const about = text(n.about, ABOUT_MAX);
    nodes.push({ id, label: text(n.label) ?? id.slice(0, LABEL_MAX), ...(about && { about }), files: [...new Set(files)] });
    if (nodes.length === MAX_NODES) break;
  }
  if (nodes.length === 0) return null;
  const kept = new Set(nodes.map((n) => n.id));
  const seen = new Set();
  const edges = [];
  const roles = {};
  for (const e of Array.isArray(data.edges) ? data.edges : []) {
    const [a, b, r] = Array.isArray(e) ? e : [e?.from, e?.to, e?.role];
    const from = nodeId(a);
    const to = nodeId(b);
    if (!kept.has(from) || !kept.has(to) || from === to || seen.has(`${from}\0${to}`)) continue;
    seen.add(`${from}\0${to}`);
    edges.push([from, to]);
    const role = text(r, ROLE_MAX);
    if (role) roles[`${from}\0${to}`] = role;
  }
  const hasRoles = Object.keys(roles).length > 0;
  const part = nodeId(data.part);
  return { path, feature: text(data.feature) ?? basename(path, '.json'), ...(part && { part }), nodes, edges, ...(hasRoles && { roles }) };
}

/** One chart file, or null if it is missing, too big or invalid. */
function readChart(path, cwd) {
  try {
    if (statSync(path).size > MAX_FILE_BYTES) return null;
    return parseFlow(readFileSync(path, 'utf8'), cwd, path);
  } catch {
    return null;
  }
}

/**
 * The folder's charts: `list` holds every valid feature chart, sorted by file name; `project` is
 * the project graph, or null.
 * @returns {{ list: object[], project: object|null }}
 */
export function readCharts(cwd) {
  const dir = flowsDir(cwd);
  let names = [];
  try {
    names = readdirSync(dir).filter(isJson).sort();
  } catch {}
  const list = names.map((name) => readChart(join(dir, name), cwd)).filter(Boolean);
  return { list, project: readChart(projectFile(cwd), cwd) };
}

/** Changes whenever a feature chart or the project graph is created, edited or deleted. */
const chartsSignature = (cwd) => `${dirSignature(flowsDir(cwd), isJson)}#${fileSignature(projectFile(cwd))}`;

/**
 * Polls the charts of each folder passed to sync(), and calls onChange(cwd, {list, project}) when
 * a folder starts being watched and whenever its charts change.
 */
export class FlowWatcher {
  #watched = new Map(); // cwd → { charts, stop }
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
      const entry = { charts: readCharts(cwd) };
      entry.stop = poll({
        signature: () => chartsSignature(cwd),
        read: () => readCharts(cwd),
        onChange: (charts) => { entry.charts = charts; this.#onChange(cwd, charts); },
        intervalMs: this.#intervalMs,
      });
      this.#watched.set(cwd, entry);
      this.#onChange(cwd, entry.charts);
    }
  }

  /** [{ cwd, list, project }] for every watched folder (sent to a page when it connects). */
  all() {
    return [...this.#watched].map(([cwd, { charts }]) => ({ cwd, ...charts }));
  }

  stopAll() {
    this.sync([]);
  }
}
