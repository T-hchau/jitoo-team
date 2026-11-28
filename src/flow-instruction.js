// The instruction each pane's SessionStart hook (bin/report.js) adds to the conversation, so
// the bot keeps a flowchart of the feature it is building. The dashboard reads these files to
// draw the chart on the bot's card.
import { join } from 'node:path';

/** Folder that holds a project's flowcharts, one JSON file per feature. */
export function flowsDir(cwd) {
  return join(cwd, '.claude-team', 'flows');
}

/** Instruction text for a pane started in `cwd` (absolute). */
export function flowInstruction(cwd) {
  const dir = flowsDir(cwd);
  return `# Feature flowchart (Claude Team dashboard)
When you design or build a feature, keep a flowchart of how that feature's logic flows. The dashboard draws it on your card and lights up the step you are working on.
- Keep one file per feature: ${dir}/<feature-slug>.json
- Before creating one, list ${dir}. If a chart for the same feature already exists (maybe from an earlier session), update that file instead of creating another.
- Write or update the chart before editing the feature's code, and update it when the design changes.
- Skip it for work that is not a feature (questions, reviews, one-line fixes).
- Format (JSON only):
  { "feature": "Add session", "nodes": [ { "id": "click", "label": "User clicks New", "files": ["public/app.js"] }, { "id": "api", "label": "POST /api/sessions", "files": ["src/http.js"] } ], "edges": [ ["click", "api"] ] }
  Nodes are steps of the feature's logic in plain words (under 80 chars). "files" are the files that hold that step, relative to ${cwd}. Edges are [from, to] node ids. At most 40 nodes.`;
}
