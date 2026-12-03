// Jitoo Team.app logic — a native macOS window (WebKit) around the local dashboard.
// JavaScript for Automation (built into macOS). Loaded at each launch by the compiled stub
// (scripts/app-stub.js), which provides ROOT. Edit freely: no app rebuild needed.
ObjC.import('Cocoa');
ObjC.import('WebKit');

/** The port saved in data/port (one number), else 7420. scripts/launch.sh reads the same file. */
function savedPort() {
  const text = $.NSString.stringWithContentsOfFileEncodingError(`${ROOT}/data/port`, $.NSUTF8StringEncoding, null);
  const port = text && !text.isNil() ? Number(text.js.trim()) : NaN;
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 7420;
}
const URL = `http://127.0.0.1:${savedPort()}`;
// AppKit constants (numeric: the JXA bridge doesn't expose every enum).
const STYLE = 1 | 2 | 4 | 8; // titled | closable | miniaturizable | resizable
const BACKING_BUFFERED = 2;
const RESIZE_WITH_WINDOW = 2 | 16; // width sizable | height sizable

const MODAL_OK = 1; // NSModalResponseOK

// Keep references so nothing is garbage-collected while the app runs.
let window;
let webView;
let windowDelegate;
let folderPicker;

ObjC.registerSubclass({
  name: 'JitooTeamWindowDelegate',
  protocols: ['NSWindowDelegate'],
  methods: {
    // Closing the window quits the app; the server then stops itself (no page connected).
    'windowWillClose:': { types: ['void', ['id']], implementation: () => $.NSApp.terminate(null) },
  },
});

// "Browse…" in the page posts to window.webkit.messageHandlers.pickFolder. Showing the system
// panel from this already-running app is instant, unlike spawning osascript from the server.
// The panel is opened on the next run-loop turn, outside WebKit's message callback, and the page
// always gets an answer: (path, null) when chosen, (null, null) when cancelled, or (null, error)
// when the panel failed, in which case the page falls back to the server's picker.
const FAST_CANCEL_MS = 300; // nobody cancels a dialog this fast: the panel never appeared
let pendingDir = '';

ObjC.registerSubclass({
  name: 'JitooTeamFolderPicker',
  protocols: ['WKScriptMessageHandler'],
  methods: {
    'userContentController:didReceiveScriptMessage:': {
      types: ['void', ['id', 'id']],
      implementation: (controller, message) => {
        try {
          pendingDir = ObjC.unwrap(message.body);
          folderPicker.performSelectorWithObjectAfterDelay('showPanel:', null, 0);
        } catch (e) {
          answerPicker(null, `Could not open the folder panel: ${e}`);
        }
      },
    },
    'showPanel:': { types: ['void', ['id']], implementation: () => showFolderPanel(pendingDir) },
  },
});

function answerPicker(path, error) {
  // The completion handler must be a real function: WebKit calls it when the script finishes, and
  // a null handler makes the JXA bridge raise an exception there, which aborts the whole app.
  webView.evaluateJavaScriptCompletionHandler(
    `window.claudeTeamFolderPicked?.(${JSON.stringify(path)}, ${JSON.stringify(error)})`,
    () => {},
  );
}

function showFolderPanel(defaultDir) {
  let path = null;
  let error = null;
  const started = Date.now();
  try {
    const panel = $.NSOpenPanel.openPanel;
    panel.canChooseFiles = false;
    panel.canChooseDirectories = true;
    panel.canCreateDirectories = true;
    panel.allowsMultipleSelection = false;
    panel.message = 'Choose a project folder for Claude';
    panel.prompt = 'Choose';
    if (typeof defaultDir === 'string' && defaultDir.startsWith('/')) panel.directoryURL = $.NSURL.fileURLWithPath(defaultDir);
    $.NSApp.activateIgnoringOtherApps(true);
    // The JXA bridge returns integers as strings ("1"), so compare as numbers.
    if (Number(panel.runModal) === MODAL_OK) path = ObjC.unwrap(panel.URL.path);
    else if (Date.now() - started < FAST_CANCEL_MS) error = 'The folder panel did not appear.';
  } catch (e) {
    error = `Could not open the folder panel: ${e}`;
  } finally {
    answerPicker(path, error); // always answer, so Browse never stays stuck
  }
}

function menuWith(title, items) {
  const menu = $.NSMenu.alloc.initWithTitle(title);
  for (const [label, action, key] of items) menu.addItemWithTitleActionKeyEquivalent(label, action, key);
  const item = $.NSMenuItem.alloc.init;
  item.submenu = menu;
  return item;
}

// Standard menus so ⌘C / ⌘V / ⌘A / ⌘R / ⌘Q work inside the web view.
function buildMenus() {
  const main = $.NSMenu.alloc.init;
  main.addItem(menuWith('Jitoo Team', [['Quit Jitoo Team', 'terminate:', 'q']]));
  main.addItem(menuWith('Edit', [
    ['Undo', 'undo:', 'z'], ['Redo', 'redo:', 'Z'],
    ['Cut', 'cut:', 'x'], ['Copy', 'copy:', 'c'], ['Paste', 'paste:', 'v'], ['Select All', 'selectAll:', 'a'],
  ]));
  main.addItem(menuWith('View', [['Reload', 'reload:', 'r']]));
  main.addItem(menuWith('Window', [['Minimize', 'performMiniaturize:', 'm'], ['Close', 'performClose:', 'w']]));
  $.NSApp.mainMenu = main;
}

function openWindow() {
  const frame = $.NSMakeRect(0, 0, 1440, 900);
  window = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer(frame, STYLE, BACKING_BUFFERED, false);
  window.title = 'Jitoo Team';
  window.releasedWhenClosed = false;
  windowDelegate = $.JitooTeamWindowDelegate.alloc.init;
  window.delegate = windowDelegate;

  const config = $.WKWebViewConfiguration.alloc.init;
  try {
    folderPicker = $.JitooTeamFolderPicker.alloc.init;
    config.userContentController.addScriptMessageHandlerName(folderPicker, 'pickFolder');
  } catch (e) {
    // No native picker: the page falls back to the server's osascript picker.
  }
  webView = $.WKWebView.alloc.initWithFrameConfiguration(frame, config);
  webView.autoresizingMask = RESIZE_WITH_WINDOW;
  window.contentView = webView;
  webView.loadRequest($.NSURLRequest.requestWithURL($.NSURL.URLWithString(URL)));

  window.center;
  window.setFrameAutosaveName('JitooTeamMainWindow'); // remembers size and position
  window.makeKeyAndOrderFront(null);
  $.NSApp.activateIgnoringOtherApps(true);
}

function run() {
  const app = Application.currentApplication();
  app.includeStandardAdditions = true;
  try {
    // Start the server if needed (no browser).
    app.doShellScript(`/bin/zsh -l '${ROOT}/scripts/launch.sh' --no-open`);
  } catch (e) {
    app.displayAlert('Jitoo Team could not start', { message: `${e}\n\nLog: ${ROOT}/data/server.log` });
    $.NSApp.terminate(null);
    return;
  }
  buildMenus();
  openWindow();
}

// Clicking the Dock icon while running: bring the window back.
function reopen() {
  if (window) window.makeKeyAndOrderFront(null);
}
