// The github-file adapter (S2 §4). It publishes one file as the only commit of a new wink/ branch
// in a private repository the person made for Wink, finds it again by the branch head's Wink-Key
// trailer, and undoes it by deleting the branch while its head is still Wink's commit. It reaches
// only one address: GitHub's API, or WINK_GITHUB_API for the saved cases (S2 §16), read at each
// call. The token travels only in the Authorization header; every detail it returns has the token
// cut out, even where GitHub echoes it back. It decides nothing: the gate decides, then calls it.
import { request } from './http.mjs';

const TIMEOUT_MS = 30_000; // the manifest's timeout_seconds
const SHA = /^[0-9a-f]{40,64}$/;
const base = () => (process.env.WINK_GITHUB_API || 'https://api.github.com').replace(/\/+$/, '');

/** gh:<owner>/<repo>#wink/<branch>:<path>, read into its parts, or { why } in a sentence. */
function parse(target) {
  const m = /^gh:([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)#(wink\/[A-Za-z0-9._/-]+):(.+)$/
    .exec(String(target ?? ''));
  if (!m) {
    return {
      why: `${target} is not a github-file target; it reads gh:<owner>/<repo>#wink/<branch>:<path>`,
    };
  }
  const [, owner, repo, branch, file] = m;
  if (/\.\.|\/\/|\/\.|\/$|\.lock$/.test(branch)) {
    return { why: `${branch} is not a usable branch name` };
  }
  const parts = file.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..') || /[\x00-\x1f\x7f]/.test(file)) {
    return { why: `the path ${file} must be relative, with no .. and no empty part` };
  }
  if (parts[0] === '.github') {
    return { why: 'the path may not begin .github/, where GitHub keeps its workflows' };
  }
  return { owner, repo, branch, file, ref: `refs/heads/${branch}` };
}

function call(t, secret, method, rest, body) {
  const headers = {
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2026-03-10',
    authorization: `Bearer ${secret}`,
    'user-agent': 'winkos',
  };
  return request(`${base()}/repos/${t.owner}/${t.repo}/git/${rest}`, {
    method,
    headers,
    body,
    timeout: TIMEOUT_MS,
  });
}
const branchPath = (t) => t.branch.split('/').map(encodeURIComponent).join('/');
const getRef = (t, secret) => call(t, secret, 'GET', `ref/heads/${branchPath(t)}`);
const headOf = (r) =>
  (r.status === 200 && SHA.test(r.json?.object?.sha ?? '') ? r.json.object.sha : null);

/** GitHub's status and message, or why no answer came, with the token cut out. */
const say = (r, secret) => {
  let text;
  if (r.status) {
    text = `GitHub answered ${r.status}${r.json?.message ? `: ${r.json.message}` : ''}`;
  } else {
    text = r.error;
  }
  return secret ? String(text).split(secret).join('[the token]') : String(text);
};
const sentFrom = (r, ok) => {
  if (r.status === ok) return 'yes';
  if (r.status >= 400 && r.status < 500) return 'no';
  return 'maybe';
};
const message = (summary, key) =>
  `${[...String(summary ?? '').split('\n')[0]].slice(0, 72).join('')}\n\nWink-Key: ${key}\n`;

// What github-file refuses before anything is sent, told without reaching GitHub (S7, rulings
// after the real host): a target out of its form, or a verb it does not do. Whether the branch is
// already there is known only by asking GitHub, after the person's yes.
export function shape(c) {
  const t = parse(c.target);
  if (t.why) return t.why;
  if (['publish', 'undo'].includes(c.verb)) return null;
  return `github-file does only publish and undo, not ${c.verb}`;
}

export async function capture(c, secret) {
  const t = parse(c.target);
  if (t.why) return { exists: null, token: null, refuse: t.why };
  if (!['publish', 'undo'].includes(c.verb)) {
    return {
      exists: null,
      token: null,
      refuse: `github-file does only publish and undo, not ${c.verb}`,
    };
  }
  const r = await getRef(t, secret);
  const sha = headOf(r);
  if (c.verb === 'publish') {
    if (r.status === 404) return { exists: false, token: null, refuse: null };
    if (sha) {
      return {
        exists: true,
        token: { sha },
        refuse: `${t.branch} already exists; publish to a new branch`,
      };
    }
  } else {
    if (r.status === 404) return { exists: false, token: null, refuse: 'already gone' };
    if (sha) {
      return sha === c.undoes?.evidence?.commit
        ? { exists: true, token: { sha }, refuse: null }
        : { exists: true, token: null, refuse: 'the branch changed after Wink published it' };
    }
  }
  return {
    exists: null,
    token: null,
    refuse: `Wink could not tell whether ${t.branch} exists, so nothing was sent ` +
      `(${say(r, secret)})`,
  };
}

export async function dispatch(c, secret, key) {
  const t = parse(c.target);
  if (t.why) return { sent: 'no', detail: t.why };
  const tree = await call(t, secret, 'POST', 'trees', {
    tree: [{ path: t.file, mode: '100644', type: 'blob', content: String(c.payload ?? '') }],
  });
  if (tree.status !== 201 || !SHA.test(tree.json?.sha ?? '')) {
    return { sent: 'no', detail: `the file was not stored: ${say(tree, secret)}` };
  }
  const commit = await call(t, secret, 'POST', 'commits', {
    message: message(c.summary, key),
    tree: tree.json.sha,
    parents: [],
  });
  if (commit.status !== 201 || !SHA.test(commit.json?.sha ?? '')) {
    return { sent: 'no', detail: `the commit was not made: ${say(commit, secret)}` };
  }
  const ref = await call(t, secret, 'POST', 'refs', { ref: t.ref, sha: commit.json.sha });
  return { sent: sentFrom(ref, 201), detail: `the branch ${t.branch}: ${say(ref, secret)}` };
}

export async function check(c, secret, key) {
  const t = parse(c.target);
  if (t.why) return { found: 'cannot-tell', evidence: { why: t.why } };
  const r = await getRef(t, secret);
  const sha = headOf(r);
  const unsure = (why) => ({ found: 'cannot-tell', evidence: { ref: t.ref, why } });
  if (r.status === 404) {
    return {
      found: c.verb === 'undo' ? 'present' : 'absent',
      evidence: { ref: t.ref, status: 404 },
    };
  }
  if (!sha) return unsure(say(r, secret));
  if (c.verb === 'undo') {
    return sha === c.undoes?.evidence?.commit
      ? { found: 'absent', evidence: { ref: t.ref, commit: sha } }
      : unsure('the branch is at a commit Wink did not leave');
  }
  const head = await call(t, secret, 'GET', `commits/${sha}`);
  const trailer = `Wink-Key: ${key}`;
  if (head.status !== 200) return unsure(say(head, secret));
  if (String(head.json?.message ?? '').replace(/\n+$/, '').split('\n').at(-1) !== trailer) {
    return unsure('the branch head carries another key');
  }
  return { found: 'present', evidence: { ref: t.ref, commit: sha, trailer } };
}

export async function undo(c, token, secret, key) {
  const t = parse(c.target);
  if (t.why) return { sent: 'no', detail: t.why };
  if (!SHA.test(token?.sha ?? '')) {
    return { sent: 'no', detail: 'there is no captured commit to undo, so nothing was deleted' };
  }
  const r = await call(t, secret, 'DELETE', `refs/heads/${branchPath(t)}`);
  return { sent: sentFrom(r, 204), detail: `deleting the branch ${t.branch}: ${say(r, secret)}` };
}
