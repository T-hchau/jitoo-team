// Claude Team.app logic — a native macOS window (WebKit) around the local dashboard.
// JavaScript for Automation (built into macOS). Loaded at each launch by the compiled stub
// (scripts/app-stub.js), which provides ROOT. Edit freely: no app rebuild needed.
ObjC.import('Cocoa');
ObjC.import('WebKit');

const URL = 'http://127.0.0.1:7420';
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
  name: 'ClaudeTeamWindowDelegate',
  protocols: ['NSWindowDelegate'],
  methods: {
    // Closing the window quits the app; the server then stops itself (no page connected).
    'windowWillClose:': { types: ['void', ['id']], implementation: () => $.NSApp.terminate(null) },
  },
});

// "Browse…" in the page posts to window.webkit.messageHandlers.pickFolder. Showing the system
// panel from this already-running app is instant, unlike spawning osascript from the server.
ObjC.registerSubclass({
  name: 'ClaudeTeamFolderPicker',
  protocols: ['WKScriptMessageHandler'],
  methods: {
    'userContentController:didReceiveScriptMessage:': {
      types: ['void', ['id', 'id']],
      implementation: (controller, message) => showFolderPanel(ObjC.unwrap(message.body)),
    },
  },
});

function showFolderPanel(defaultDir) {
  let path = null;
  try {
    const panel = $.NSOpenPanel.openPanel;
    panel.canChooseFiles = false;
    panel.canChooseDirectories = true;
    panel.canCreateDirectories = true;
    panel.allowsMultipleSelection = false;
    panel.message = 'Choose a project folder for Claude';
    panel.prompt = 'Choose';
    if (typeof defaultDir === 'string' && defaultDir.startsWith('/')) panel.directoryURL = $.NSURL.fileURLWithPath(defaultDir);
    if (panel.runModal === MODAL_OK) path = ObjC.unwrap(panel.URL.path);
  } finally {
    // Always answer, so the page's Browse button never stays stuck.
    webView.evaluateJavaScriptCompletionHandler(`window.claudeTeamFolderPicked?.(${JSON.stringify(path)})`, null);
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
  main.addItem(menuWith('Claude Team', [['Quit Claude Team', 'terminate:', 'q']]));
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
  window.title = 'Claude Team';
  window.releasedWhenClosed = false;
  windowDelegate = $.ClaudeTeamWindowDelegate.alloc.init;
  window.delegate = windowDelegate;

  const config = $.WKWebViewConfiguration.alloc.init;
  try {
    folderPicker = $.ClaudeTeamFolderPicker.alloc.init;
    config.userContentController.addScriptMessageHandlerName(folderPicker, 'pickFolder');
  } catch (e) {
    // No native picker: the page falls back to the server's osascript picker.
  }
  webView = $.WKWebView.alloc.initWithFrameConfiguration(frame, config);
  webView.autoresizingMask = RESIZE_WITH_WINDOW;
  window.contentView = webView;
  webView.loadRequest($.NSURLRequest.requestWithURL($.NSURL.URLWithString(URL)));

  window.center;
  window.setFrameAutosaveName('ClaudeTeamMainWindow'); // remembers size and position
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
    app.displayAlert('Claude Team could not start', { message: `${e}\n\nLog: ${ROOT}/data/server.log` });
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
