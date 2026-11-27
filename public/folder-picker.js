// Folder picker. Inside Claude Team.app the native window shows the system panel itself
// (instant: no extra process). In a normal browser the server opens one with osascript.

/** The app's native picker bridge, if this page runs inside Claude Team.app. */
const nativeBridge = (win) => win.webkit?.messageHandlers?.pickFolder ?? null;

/**
 * Ask the user for a folder. Resolves { path }, { cancelled: true } or { error }.
 * @param {string} defaultDir  where the panel starts ('' for the default)
 */
export function pickFolder(defaultDir, { win = globalThis.window, fetchFn = globalThis.fetch } = {}) {
  const bridge = nativeBridge(win ?? {});
  if (bridge) {
    return new Promise((resolve) => {
      // The app calls this back with the chosen path, or null when cancelled.
      win.claudeTeamFolderPicked = (path) => {
        delete win.claudeTeamFolderPicked;
        resolve(typeof path === 'string' && path ? { path } : { cancelled: true });
      };
      bridge.postMessage(defaultDir || '');
    });
  }
  return fetchFn('/api/pick-folder', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ defaultDir: defaultDir || undefined }),
  }).then(async (res) => {
    const body = await res.json().catch(() => ({}));
    return res.ok ? body : { error: body.error ?? `error ${res.status}` };
  }, () => ({ error: 'could not reach the server' }));
}
