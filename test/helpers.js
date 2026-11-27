// Shared test helpers.
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Launcher that runs `cat` instead of claude, with the same env contract. */
export const catLauncher = ({ paneId, serverUrl, token, resumeId }) => ({
  command: '/bin/cat',
  args: [],
  env: { ...process.env, CLAUDE_TEAM_URL: serverUrl, CLAUDE_TEAM_TOKEN: token, CLAUDE_TEAM_PANE: paneId },
  claudeSessionId: resumeId ?? randomUUID(),
});

/** A registry file path in the temp dir, so tests never touch the project's data/ folder. */
export const tempRegistryFile = () => join(tmpdir(), `claude-team-test-${randomUUID()}`, 'sessions.json');
