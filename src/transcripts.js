// Transcript helpers (Claude Code writes one JSON object per line).
import { open, readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';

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

const UUID_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/i;
const HEAD_BYTES = 64 * 1024;
const TITLE_CHARS = 100;

/** Claude Code's folder name for a project: every non-alphanumeric character becomes '-'. */
export function projectDirName(cwd) {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

/** Text of a user message, or null for tool results, meta entries and command wrappers. */
function promptText(entry) {
  if (entry?.type !== 'user' || entry.isMeta) return null;
  const content = entry.message?.content;
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content) ? content.find((b) => b?.type === 'text')?.text : null;
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed || trimmed.startsWith('<')) return null; // <command-name>, <local-command-stdout>, caveats…
  return trimmed;
}

/**
 * Summarize the start of a transcript: its cwd and first real prompt.
 * Only the first lines matter, so callers pass just the file's head.
 */
export function summarizeHead(text) {
  let cwd = null;
  let title = null;
  for (const line of text.split('\n')) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue; // includes the cut-off last line of the head
    }
    if (!cwd && typeof entry?.cwd === 'string') cwd = entry.cwd;
    if (!title) title = promptText(entry);
    if (cwd && title) break;
  }
  if (title && title.length > TITLE_CHARS) title = `${title.slice(0, TITLE_CHARS - 1)}…`;
  return { cwd, title };
}

export async function readHead(file) {
  const fh = await open(file, 'r');
  try {
    const { buffer, bytesRead } = await fh.read({ buffer: Buffer.alloc(HEAD_BYTES), position: 0 });
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally {
    await fh.close();
  }
}

/**
 * Past sessions started in `cwd`, newest first: [{ sessionId, title, mtime }].
 * Looks in the project's folder, then keeps only transcripts whose recorded cwd matches
 * (so folder-name collisions such as "a-b" vs "a/b" are filtered out). Sessions without a
 * real prompt are skipped.
 */
export async function listSessions(cwd, { projectsDir = PROJECTS_DIR, limit = 30 } = {}) {
  const dir = join(projectsDir, projectDirName(cwd));
  let names;
  try {
    names = (await readdir(dir)).filter((n) => UUID_FILE.test(n));
  } catch {
    return [];
  }
  const withTimes = await Promise.all(names.map(async (name) => {
    try {
      return { name, mtime: (await stat(join(dir, name))).mtimeMs };
    } catch {
      return null;
    }
  }));
  const newest = withTimes.filter(Boolean).sort((a, b) => b.mtime - a.mtime);

  const out = [];
  for (const { name, mtime } of newest) {
    if (out.length >= limit) break;
    let head;
    try {
      head = await readHead(join(dir, name));
    } catch {
      continue;
    }
    const { cwd: recorded, title } = summarizeHead(head);
    if (recorded !== cwd || !title) continue;
    out.push({ sessionId: basename(name, '.jsonl'), title, mtime: new Date(mtime).toISOString() });
  }
  return out;
}

const REPLY_CHARS = 260;

/** The text blocks of one transcript entry, joined; '' when it has none (e.g. only tool calls). */
function textOf(entry) {
  const content = entry?.message?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
}

const QUESTION_CHARS = 160;

/** Markdown → its paragraphs as plain one-line text (code, tables and markup removed). */
function paragraphsOf(markdown) {
  return String(markdown ?? '')
    .replace(/```[\s\S]*?(```|$)/g, '\n\n') // code blocks
    .split(/\n\s*\n/)
    .map((p) => p.split('\n')
      .filter((line) => !/^\s*(\||#{1,6}\s*$|---+\s*$)/.test(line)) // tables, bare rules
      .map((line) => line.replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/, '')) // heading, quote, list markers
      .join(' '))
    .map((p) => p
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // links → their text
      .replace(/(\*\*|__)(.+?)\1/g, '$2') // bold
      .replace(/`([^`]+)`/g, '$1') // inline code
      .replace(/\s+/g, ' ')
      .trim())
    .filter(Boolean);
}

/** Text clipped to max chars at a word boundary; null for no text. */
function clipWords(text, max) {
  if (!text) return null;
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > max / 2 ? cut.lastIndexOf(' ') : cut.length)}…`;
}

/**
 * Markdown → the first paragraph as one plain line, clipped at a word boundary.
 * Claude's replies usually open with the outcome, so this reads as "what it did".
 */
export function briefOf(markdown, max = REPLY_CHARS) {
  return clipWords(paragraphsOf(markdown)[0], max);
}

/** The reply's last paragraph when it asks something (ends with "?"), clipped; otherwise null. */
export function questionOf(markdown, max = QUESTION_CHARS) {
  const last = paragraphsOf(markdown).at(-1);
  return last?.endsWith('?') ? clipWords(last, max) : null;
}

/**
 * Markdown of Claude's latest reply: the last assistant message that said something (one API
 * message can span several lines, one per content block, sharing its id). Null if none yet.
 */
export function lastReplyText(text) {
  const entries = [];
  for (const line of String(text ?? '').split('\n')) {
    if (!line.trim()) continue;
    try {
      entries.push(JSON.parse(line));
    } catch {
      // partial line while Claude is writing, or junk
    }
  }
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e?.type !== 'assistant' || !textOf(e).trim()) continue;
    const id = e.message?.id;
    const parts = id === undefined ? [e] : entries.filter((x) => x?.type === 'assistant' && x.message?.id === id);
    return parts.map(textOf).join('\n');
  }
  return null;
}

/** Brief of Claude's latest reply, or null if it hasn't said anything yet. */
export const lastReply = (text) => briefOf(lastReplyText(text));

/**
 * Token totals, a brief of the latest reply and the question it ends with (or null), from one
 * read of the transcript; null if unreadable.
 */
export async function transcriptDigest(path, projectsDir = PROJECTS_DIR) {
  if (!isTranscriptPath(path, projectsDir)) return null;
  try {
    const text = await readFile(path, 'utf8');
    const reply = lastReplyText(text);
    return { usage: sumUsage(text), reply: briefOf(reply), question: questionOf(reply) };
  } catch {
    return null;
  }
}

/** Token totals for a transcript file, or null if it can't be read. */
export async function transcriptUsage(path, projectsDir = PROJECTS_DIR) {
  return (await transcriptDigest(path, projectsDir))?.usage ?? null;
}
