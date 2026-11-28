#!/usr/bin/env node
// Run by Claude Code inside a pane:
//   `node report.js hook`        — as a hook command. Prints nothing, except on SessionStart,
//                                  where it hands Claude the pane's standing instructions
//   `node report.js statusline`  — as the statusLine command: reports, then prints the
//                                  user's own statusline (or a simple fallback line)
// Reads the JSON payload on stdin and forwards it to the Claude Team server.
// Must never block or break Claude: short timeouts, errors ignored, always exit 0.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { flowInstruction } from '../src/flow-instruction.js';

const REPORT_TIMEOUT_MS = 1000;
const USER_STATUSLINE_TIMEOUT_MS = 2000;

export async function readStdin(stream = process.stdin) {
  let text = '';
  for await (const chunk of stream) text += chunk;
  return text;
}

/** Forward one report. Resolves true if the server accepted it. */
export async function report({ kind, payloadText, env = process.env, fetchImpl = fetch }) {
  const { CLAUDE_TEAM_URL: url, CLAUDE_TEAM_TOKEN: token, CLAUDE_TEAM_PANE: paneId } = env;
  if (!url || !token || !paneId) return false;
  let payload;
  try {
    payload = JSON.parse(payloadText);
  } catch {
    return false;
  }
  try {
    const res = await fetchImpl(`${url}/api/report`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-claude-team-token': token },
      body: JSON.stringify({ paneId, kind, payload }),
      signal: AbortSignal.timeout(REPORT_TIMEOUT_MS),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Run a shell command with `input` on stdin; resolves its stdout, or null on failure/timeout. */
export function runCommand(command, input, timeoutMs = USER_STATUSLINE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try {
      child = spawn('/bin/sh', ['-c', command], { stdio: ['pipe', 'pipe', 'ignore'] });
    } catch {
      return resolve(null);
    }
    const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(null); }, timeoutMs);
    child.stdout.on('data', (c) => { out += c; });
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', (code) => { clearTimeout(timer); resolve(code === 0 ? out : null); });
    child.stdin.on('error', () => {}); // command may not read stdin
    child.stdin.end(input);
  });
}

/** Plain line used when the user has no statusline of their own (or it failed). */
export function fallbackLine(payloadText) {
  try {
    const p = JSON.parse(payloadText);
    const parts = [p.model?.display_name];
    const pct = p.context_window?.used_percentage;
    if (typeof pct === 'number') parts.push(`ctx ${Math.round(pct)}%`);
    return parts.filter(Boolean).join(' | ');
  } catch {
    return '';
  }
}

/** Statusline mode: report and render in parallel; returns the text to print. */
export async function statusline({ payloadText, env = process.env, fetchImpl = fetch }) {
  const userCommand = env.CLAUDE_TEAM_USER_STATUSLINE;
  const [, rendered] = await Promise.all([
    report({ kind: 'statusline', payloadText, env, fetchImpl }),
    userCommand ? runCommand(userCommand, payloadText) : Promise.resolve(null),
  ]);
  return rendered ?? fallbackLine(payloadText);
}

/**
 * What a hook prints back to Claude, or ''. On SessionStart (new, resumed, /clear or compact
 * alike) it adds the flowchart instruction to the conversation, for the pane's own folder.
 * (`--append-system-prompt` isn't used: it does not reach sessions started with --resume.)
 */
export function hookOutput(payloadText, env = process.env) {
  if (!env.CLAUDE_TEAM_PANE) return '';
  let payload;
  try {
    payload = JSON.parse(payloadText);
  } catch {
    return '';
  }
  if (payload?.hook_event_name !== 'SessionStart') return '';
  const cwd = env.CLAUDE_TEAM_CWD || payload.cwd;
  if (typeof cwd !== 'string' || !cwd.startsWith('/')) return '';
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: flowInstruction(cwd) } });
}

async function main() {
  const kind = process.argv[2] ?? 'hook';
  const payloadText = await readStdin().catch(() => '');
  let out;
  if (kind === 'statusline') out = await statusline({ payloadText });
  else {
    await report({ kind, payloadText });
    out = hookOutput(payloadText);
  }
  // Exit once the output is flushed: on macOS, pipe writes are asynchronous.
  process.stdout.write(out, () => process.exit(0));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
