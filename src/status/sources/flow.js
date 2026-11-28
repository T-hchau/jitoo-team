// Hook events → the files a session has read or edited, newest last. The page matches them
// against the session's feature flowcharts to pick the chart and light up the current step.
import { isAbsolute, resolve } from 'node:path';
import { isHookEvent } from './hooks.js';

export const TOUCHED_MAX = 200;
const FILE_TOOLS = new Set(['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

/** Absolute path of the file a tool call works on, or null. */
export function touchedFile(toolName, input, cwd) {
  if (!FILE_TOOLS.has(toolName)) return null;
  const path = input?.file_path || input?.notebook_path;
  if (typeof path !== 'string' || !path.trim()) return null;
  if (isAbsolute(path)) return resolve(path);
  return typeof cwd === 'string' && isAbsolute(cwd) ? resolve(cwd, path) : null;
}

export const flowSource = {
  match: isHookEvent,
  apply(pane, { payload }) {
    if (payload.hook_event_name === 'SessionStart') {
      if (!pane.touchedFiles) return pane;
      const { touchedFiles, ...rest } = pane;
      return rest;
    }
    if (payload.hook_event_name !== 'PreToolUse') return pane;
    const file = touchedFile(payload.tool_name, payload.tool_input, payload.cwd);
    const list = pane.touchedFiles ?? [];
    if (!file || list.at(-1) === file) return pane;
    return { ...pane, touchedFiles: [...list.filter((f) => f !== file), file].slice(-TOUCHED_MAX) };
  },
};
