// Credentials (S2 §10). A manifest's `credential: "keychain:winkos/<name>"` is the item in the
// person's login keychain with service `winkos` and account `<name>`. The gate runs
// /usr/bin/security itself, with no shell: presence without -w, so the secret is never asked for;
// the secret with -w, once per gate process, kept only in memory and handed to an adapter as an
// argument. It is never put in an argument list, the environment, a file, a log line or an answer.
// A read that fails or takes longer than 60 seconds is killed and fails closed. WINK_SECURITY_BIN
// names a stand-in program for the saved cases only (S2 §16); the check-up says so when it is set.
import { execFile, execFileSync } from 'node:child_process';

const program = (env = process.env) => env.WINK_SECURITY_BIN || '/usr/bin/security';
const held = new Map(); // account -> the read in flight or done, for this process only

/** The keychain account a manifest's credential names, or null when it needs none. */
export const accountOf = (credential) =>
  /^keychain:winkos\/([A-Za-z0-9._-]+)$/.exec(credential ?? '')?.[1] ?? null;
export const storeCommand = (name) =>
  `security add-generic-password -s winkos -a ${name} -T "" -U -w`;
export const unavailable = (name) =>
  `The keychain did not give Wink the ${name} credential; nothing was sent.`;

/**
 * Whether the item is there: true, false, or null when the keychain did not answer in 10 seconds.
 * For the check-up, which runs alone.
 */
export function present(name, env = process.env) {
  try {
    execFileSync(program(env), ['find-generic-password', '-s', 'winkos', '-a', name], {
      stdio: 'ignore',
      timeout: 10_000,
      killSignal: 'SIGKILL',
    });
    return true;
  } catch (err) {
    return err.signal || err.code === 'ETIMEDOUT' ? null : false;
  }
}

// For the board, inside the gate: presence read in the background at most once a minute per
// process, so a keychain that hangs never holds the gate. The answer is the last reading ('not
// checked yet' before the first); only the call that starts a read waits for it, and at most
// `wait` milliseconds.
const seen = new Map(); // account -> { present, at, pending }
export async function presence(name, env = process.env, wait = 2000) {
  let s = seen.get(name);
  if (s && (s.pending || Date.now() - s.at < 60_000)) return s.present;
  s = { present: s?.present ?? 'not checked yet', at: Date.now(), pending: null };
  seen.set(name, s);
  s.pending = new Promise((resolve) => execFile(
    program(env),
    ['find-generic-password', '-s', 'winkos', '-a', name],
    { env, timeout: 10_000, killSignal: 'SIGKILL' },
    (err) => {
      let answer;
      if (!err) answer = true;
      else if (err.killed || err.signal) answer = null;
      else answer = false;
      Object.assign(s, { present: answer, at: Date.now(), pending: null });
      resolve();
    }));
  await Promise.race([s.pending, new Promise((r) => setTimeout(r, wait).unref())]);
  return s.present;
}

/**
 * The secret, read once per gate process; `which` is the manifest's credential or its account name.
 * A failed read rejects with unavailable(name) and is tried afresh next time.
 */
export function readSecret(which, env = process.env) {
  const name = String(which).startsWith('keychain:') ? accountOf(which) : which;
  if (!name) return Promise.reject(new Error(unavailable(which)));
  if (held.has(name)) return held.get(name);
  const read = new Promise((resolve, reject) => execFile(
    program(env),
    ['find-generic-password', '-s', 'winkos', '-a', name, '-w'],
    { env, timeout: 60_000, killSignal: 'SIGKILL', maxBuffer: 65_536 },
    (err, stdout) => {
      const secret = String(stdout ?? '').replace(/\r?\n$/, '');
      if (!err && secret) {
        resolve(secret);
      } else {
        held.delete(name);
        reject(new Error(unavailable(name)));
      }
    }));
  held.set(name, read);
  return read;
}
