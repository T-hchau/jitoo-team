// Hook events → how often a session read or edited each file: files[path] = { reads, edits }.
// Shown as "Files touched" on the one-bot dashboard. Reuses the flow source's file matching.
import { isHookEvent } from './hooks.js';
import { TOUCHED_MAX, touchedFile } from './flow.js';

/** Tools that change a file; every other file tool (Read) only reads it. */
const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

export const filesSource = {
  match: isHookEvent,
  apply(pane, { payload }) {
    if (payload.hook_event_name === 'SessionStart') {
      if (!pane.files) return pane;
      const { files, ...rest } = pane;
      return rest;
    }
    if (payload.hook_event_name !== 'PreToolUse') return pane;
    const file = touchedFile(payload.tool_name, payload.tool_input, payload.cwd);
    if (!file) return pane;
    const old = pane.files ?? {};
    const was = old[file] ?? { reads: 0, edits: 0 };
    const key = EDIT_TOOLS.has(payload.tool_name) ? 'edits' : 'reads';
    // Insertion order is recency: re-add the file last, drop the oldest past the cap.
    const { [file]: _gone, ...others } = old;
    const entries = Object.entries({ ...others, [file]: { ...was, [key]: was[key] + 1 } });
    return { ...pane, files: Object.fromEntries(entries.slice(-TOUCHED_MAX)) };
  },
};
