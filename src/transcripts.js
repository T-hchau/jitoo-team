// Transcript helpers (Claude Code writes one JSON object per line).
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';

export const PROJECTS_DIR = join(homedir(), '.claude', 'projects');

const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * Sum token usage over a transcript's assistant messages.
 * Claude Code may write several lines for one API message (one per content block), all
 * carrying that message's usage — so usage is counted once per message id (last line wins).
 * @returns {{ input: number, output: number, cacheRead: number, cacheCreation: number, messages: number }}
 */
export function sumUsage(text) {
  const byMessage = new Map();
  let anon = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue; // partial line while Claude is writing, or junk
    }
    const usage = entry?.message?.usage;
    if (entry?.type !== 'assistant' || !usage || typeof usage !== 'object') continue;
    const key = typeof entry.message.id === 'string' ? entry.message.id : `anon-${anon++}`;
    byMessage.set(key, usage);
  }
  const total = { input: 0, output: 0, cacheRead: 0, cacheCreation: 0, messages: byMessage.size };
  for (const u of byMessage.values()) {
    total.input += n(u.input_tokens);
    total.output += n(u.output_tokens);
    total.cacheRead += n(u.cache_read_input_tokens);
    total.cacheCreation += n(u.cache_creation_input_tokens);
  }
  return total;
}

/** Only read transcripts Claude Code itself keeps: *.jsonl under ~/.claude/projects. */
export function isTranscriptPath(path, projectsDir = PROJECTS_DIR) {
  if (typeof path !== 'string' || !path.endsWith('.jsonl')) return false;
  const full = resolve(path);
  return full.startsWith(resolve(projectsDir) + sep);
}

/** Token totals for a transcript file, or null if it can't be read. */
export async function transcriptUsage(path, projectsDir = PROJECTS_DIR) {
  if (!isTranscriptPath(path, projectsDir)) return null;
  try {
    return sumUsage(await readFile(path, 'utf8'));
  } catch {
    return null;
  }
}
