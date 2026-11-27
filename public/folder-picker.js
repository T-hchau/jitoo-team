// Folder picker. Inside Claude Team.app the native window shows the system panel itself
// (instant: no extra process). In a normal browser, or if the app's panel fails, the server
// opens one with osascript.

/** The app's native picker bridge, if this page runs inside Claude Team.app and it works. */
const nativeBridge = (win) => (win.claudeTeamNativePickerFailed ? null : win.webkit?.messageHandlers?.pickFolder ?? null);

/**
 * Ask the user for a folder. Resolves { path }, { cancelled: true } or { error }.
 * @param {string} defaultDir  where the panel starts ('' for the default)
 */
export function pickFolder(defaultDir, { win = globalThis.window, fetchFn = globalThis.fetch } = {}) {
  const bridge = nativeBridge(win ?? {});
  if (!bridge) return serverPick(defaultDir, fetchFn);
  return new Promise((resolve) => {
    // The app calls back (path, null) when chosen, (null, null) when cancelled, (null, error) on failure.
    win.claudeTeamFolderPicked = (path, error) => {
      delete win.claudeTeamFolderPicked;
      if (error) {
        console.warn(`Native folder panel failed, using the server's picker from now on: ${error}`);
        win.claudeTeamNativePickerFailed = true;
        resolve(serverPick(defaultDir, fetchFn));
        return;
      }
      resolve(typeof path === 'string' && path ? { path } : { cancelled: true });
    };
    bridge.postMessage(defaultDir || '');
  });
}

/** The server's osascript picker. */
function serverPick(defaultDir, fetchFn) {
  return fetchFn('/api/pick-folder', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ defaultDir: defaultDir || undefined }),
  }).then(async (res) => {
    const body = await res.json().catch(() => ({}));
    return res.ok ? body : { error: body.error ?? `error ${res.status}` };
  }, () => ({ error: 'could not reach the server' }));
}
