// The instruction each pane's SessionStart hook (bin/report.js) adds to the conversation, so
// the bot keeps a flowchart of the feature it is building. The dashboard reads these files to
// draw the chart on the bot's card.
import { join } from 'node:path';

/** Folder that holds a project's flowcharts, one JSON file per feature. */
export function flowsDir(cwd) {
  return join(cwd, '.claude-team', 'flows');
}

/** The project's one graph of its main parts, beside the feature charts. */
export function projectFile(cwd) {
  return join(cwd, '.claude-team', 'project.json');
}

/** How the project graph is written; shared by the instruction and the "draw it now" request. */
const PROJECT_FORMAT = `- Same format as a feature chart, but each node is a main part of the project (not a single file), listing that part's files, with "about": one line (under 120 chars) on what the part does for the user:
  { "feature": "Project", "nodes": [ { "id": "sessions", "label": "Launch a session", "about": "Starts and resumes Claude bots in their folders", "files": ["src/sessions.js"] }, { "id": "cards", "label": "Overview cards", "about": "One card per bot: status, chart, actions", "files": ["public/overview.js"] } ], "edges": [ ["sessions", "cards", "each bot's name, folder and state"] ] }
- Give every edge a third item: its role, what goes across it (under 60 chars). The dashboard shows it on the line when you point at a part.
- Graph the parts that run. Leave out tests, docs and config: they link to everything and hide the design.
- Draw the real dependencies. The dashboard flags loops, hubs (parts linked to 5 or more others) and crossing lines as design problems, so don't hide them.`;

/**
 * What the dashboard's "Draw project graph" button types into a bot's prompt. It carries the
 * whole format, so a bot started before the instruction existed can follow it too.
 */
export function graphRequest(cwd) {
  return `Please draw the project graph for the Jitoo Team dashboard: look around the project, then write ${projectFile(cwd)} (JSON only) with the project's main parts and how they feed each other.
- Nodes are main parts in plain words (under 80 chars), "files" are paths relative to ${cwd}, edges are [from, to, role] (node ids, then what goes across), at most 40 nodes.
${PROJECT_FORMAT}
Don't change any other file.`;
}

/** Instruction text for a pane started in `cwd` (absolute). */
export function flowInstruction(cwd) {
  const dir = flowsDir(cwd);
  const project = projectFile(cwd);
  return `# Feature flowchart (Jitoo Team dashboard)
When you design or build a feature, keep a flowchart of how that feature's logic flows. The dashboard draws it on your card and lights up the step you are working on.
- Keep one file per feature: ${dir}/<feature-slug>.json
- Before creating one, list ${dir}. If a chart for the same feature already exists (maybe from an earlier session), update that file instead of creating another.
- Write or update the chart before editing the feature's code, and update it when the design changes.
- When the feature is committed, delete its chart file. Keep ${project}: it describes the whole project, not one feature.
- Skip it for work that is not a feature (questions, reviews, one-line fixes).
- Format (JSON only):
  { "feature": "Add session", "part": "sessions", "nodes": [ { "id": "click", "label": "User clicks New", "files": ["public/app.js"] }, { "id": "api", "label": "POST /api/sessions", "files": ["src/http.js"] } ], "edges": [ ["click", "api", "the folder to open"] ] }
  Nodes are steps of the feature's logic in plain words (under 80 chars). "files" are the files that hold that step, relative to ${cwd}. Edges are [from, to, role]: node ids, then what goes from one step to the next (under 60 chars). At most 40 nodes.
  "part" is the id of the project graph node this feature belongs to.

# Project graph
Also keep one graph of the project's main parts and how they feed each other: ${project}
- If it is missing when you start a feature, create it from what you know of the project. When a feature adds or changes a part, update the file (keep the other parts; never replace it wholesale).
${PROJECT_FORMAT}`;
}
