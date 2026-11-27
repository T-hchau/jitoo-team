// Compiled into Claude Team.app. Kept tiny on purpose: it loads the real app logic from the
// project (scripts/app-main.js) at every launch, so changes there need no rebuild — macOS
// won't let scripts replace an app bundle once it has been opened.
ObjC.import('Foundation');

const ROOT = '__ROOT__';
let impl;

function load() {
  const path = `${ROOT}/scripts/app-main.js`;
  const source = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null);
  if (!source || source.isNil()) throw new Error(`Cannot read ${path}`);
  // Direct eval: app-main.js sees ROOT and returns its handlers.
  return eval(`${source.js}\n;({ run, reopen });`);
}

function run() {
  try {
    impl = load();
  } catch (e) {
    const app = Application.currentApplication();
    app.includeStandardAdditions = true;
    app.displayAlert('Claude Team could not load', { message: String(e) });
    $.NSApp.terminate(null);
    return;
  }
  impl.run();
}

function reopen() {
  if (impl) impl.reopen();
}
