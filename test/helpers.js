// Shared test helpers.

/** Launcher that runs `cat` instead of claude, with the same env contract. */
export const catLauncher = ({ paneId, serverUrl, token }) => ({
  command: '/bin/cat',
  args: [],
  env: { ...process.env, CLAUDE_TEAM_URL: serverUrl, CLAUDE_TEAM_TOKEN: token, CLAUDE_TEAM_PANE: paneId },
});
