// One request, one answer, on Node's standard library (S2 §2). It waits at most `timeout`
// milliseconds, follows no redirect (a 3xx comes back as the answer, so nothing reaches a host the
// caller did not name), and its error sentences name only the host and a code: never a header, so a
// credential carried in one stays out of every message.
import http from 'node:http';
import https from 'node:https';

/**
 * request(url, { method, headers, body, timeout }) answers { status, json } once the other side
 * answered, or { status: 0, error } when it did not: refused, dropped, or out of time.
 */
export function request(url, { method = 'GET', headers = {}, body, timeout = 30_000 } = {}) {
  const u = new URL(url);
  const lib = { 'https:': https, 'http:': http }[u.protocol];
  if (!lib) {
    return Promise.resolve({
      status: 0,
      error: `only http and https addresses are reached, not ${u.protocol}`,
    });
  }
  const data = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
  const sendHeaders = {
    ...headers,
    ...(data
      ? { 'content-type': 'application/json; charset=utf-8', 'content-length': data.length }
      : {}),
  };
  return new Promise((resolve) => {
    let req = null;
    const timer = setTimeout(
      () => fail(`no answer from ${u.host} within ${timeout / 1000} seconds`),
      timeout,
    );
    function fail(why) {
      clearTimeout(timer);
      req?.destroy();
      resolve({ status: 0, error: why });
    }
    try {
      req = lib.request(u, { method, headers: sendHeaders }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('error', () => fail(`the answer from ${u.host} was cut off`));
        res.on('end', () => {
          clearTimeout(timer);
          let json = null;
          try {
            json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch { /* no JSON body: status alone */ }
          resolve({ status: res.statusCode, json });
        });
      });
    } catch (err) {
      return fail(`the request to ${u.host} could not start (${err.code ?? 'refused'})`);
    }
    req.on('error', (err) => fail(`the request to ${u.host} failed (${err.code ?? 'no answer'})`));
    req.end(data ?? undefined);
  });
}
