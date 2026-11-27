#!/usr/bin/env node
// Run by Claude Code inside a pane, as a hook command: `node report.js hook`.
// Reads the JSON payload on stdin and forwards it to the Claude Team server.
// Must never block or break Claude: short timeout, errors ignored, always exit 0.
import { fileURLToPath } from 'node:url';

const TIMEOUT_MS = 1000;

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
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function main() {
  const kind = process.argv[2] ?? 'hook';
  const payloadText = await readStdin().catch(() => '');
  await report({ kind, payloadText });
  process.exit(0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
