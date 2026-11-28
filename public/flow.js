// Feature flowcharts on bots: which chart a session is working on and which step is current.
// Pure helpers, shared by the page and the tests.

/** The first node of the chart that lists `file`, or undefined. */
const ownerOf = (flow, file) => flow.nodes.find((n) => n.files.includes(file));

/**
 * Pick the chart a session is working on, from the files it touched (newest last) and the
 * charts of its folder. The newest file that is a chart file, or a file of a chart's node,
 * picks the chart; the newest file of one of that chart's nodes picks the active node.
 * @returns {{ flow: object, activeId: string|null, visited: string[] } | null}
 */
export function linkFlow(touchedFiles = [], flows = []) {
  let flow = null;
  for (let i = touchedFiles.length - 1; i >= 0 && !flow; i--) {
    const file = touchedFiles[i];
    flow = flows.find((f) => f.path === file || ownerOf(f, file)) ?? null;
  }
  if (!flow) return null;
  let activeId = null;
  const visited = new Set();
  for (let i = touchedFiles.length - 1; i >= 0; i--) {
    const node = ownerOf(flow, touchedFiles[i]);
    if (!node) continue;
    activeId ??= node.id;
    visited.add(node.id);
  }
  return { flow, activeId, visited: flow.nodes.map((n) => n.id).filter((id) => visited.has(id)) };
}
