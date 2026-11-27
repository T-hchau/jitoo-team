// Launch helpers: where `claude` lives and how a pane is started.
import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

/** Find an executable on PATH (like `which`). Returns its absolute path or null. */
export function findOnPath(name, pathEnv = process.env.PATH ?? '') {
  for (const dir of pathEnv.split(delimiter)) {
    if (!dir) continue;
    const file = join(dir, name);
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return file;
    } catch {
      // not here
    }
  }
  return null;
}

/** A pane may only start in an existing directory given as an absolute path. */
export function validateCwd(cwd) {
  if (typeof cwd !== 'string' || cwd.trim() === '') return 'folder is required';
  if (!isAbsolute(cwd)) return 'folder must be an absolute path';
  try {
    if (!statSync(cwd).isDirectory()) return 'not a folder';
  } catch {
    return 'folder does not exist';
  }
  return null;
}
