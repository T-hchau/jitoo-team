// Compiled into Jitoo Team.app. Kept tiny on purpose: it loads the real app logic from the
// project (scripts/app-main.js) at every launch, so changes there need no rebuild — macOS
// won't let scripts replace an app bundle once it has been opened.
ObjC.import('Foundation');

const ROOT = '__ROOT__';
let impl;

function load() {
  const path = `${ROOT}/scripts/app-main.js`;
  const source = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null);
  if (!source || source.isNil()) {
    throw new Error(`Cannot read ${path}\n\nIf the project is in Desktop, Documents or Downloads, macOS may be blocking this app: `
      + 'allow Jitoo Team in System Settings › Privacy & Security › Files and Folders, or move the project to another folder '
      + 'and run "npm run desktop-app" there.');
  }
  // Direct eval: app-main.js sees ROOT and returns its handlers.
  return eval(`${source.js}\n;({ run, reopen });`);
}

function run() {
  try {
    impl = load();
  } catch (e) {
    const app = Application.currentApplication();
    app.includeStandardAdditions = true;
    app.displayAlert('Jitoo Team could not load', { message: String(e) });
    $.NSApp.terminate(null);
    return;
  }
  impl.run();
}

function reopen() {
  if (impl) impl.reopen();
}
