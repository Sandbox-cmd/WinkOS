// Where things are (CONTRACT section 2): the state directory, and the person's Wink folder,
// found from --folder, then WINK_FOLDER, then the `folder` file in the state directory.
// Also the one error type whose message is a plain sentence meant for a person.

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export class Plain extends Error {}

// Never the host's plugin data directory: P0 found it differs between a folder load and an install.
export function stateDir(env = process.env) {
  if (env.WINK_STATE) return resolve(env.WINK_STATE);
  if (process.platform === 'win32') return join(env.LOCALAPPDATA ?? homedir(), 'wink');
  return join(homedir(), '.local', 'state', 'wink');
}

export function expandHome(p) {
  return p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p;
}

// The folder's path, or null when none is set. It does not check the folder is a Wink folder.
export function findFolder(flag, env = process.env) {
  const given = flag || env.WINK_FOLDER;
  if (given) return resolve(expandHome(given));
  try {
    const saved = readFileSync(join(stateDir(env), 'folder'), 'utf8').trim();
    return saved ? resolve(saved) : null;
  } catch {
    return null;
  }
}
