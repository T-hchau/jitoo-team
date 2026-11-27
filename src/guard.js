// Request guard: the server runs real shells, so only same-machine, same-origin
// callers may use it. Pure functions — no I/O — so they are easy to test.
import { timingSafeEqual } from 'node:crypto';

const LOCAL_HOSTNAMES = ['127.0.0.1', 'localhost'];
const SAFE_METHODS = new Set(['GET', 'HEAD']);

/** Host header must name this server on a loopback hostname (blocks DNS rebinding). */
export function isAllowedHost(host, port) {
  return typeof host === 'string' && LOCAL_HOSTNAMES.some((h) => host === `${h}:${port}`);
}

/** Origin header must be this server's own page. */
export function isAllowedOrigin(origin, port) {
  return typeof origin === 'string' && LOCAL_HOSTNAMES.some((h) => origin === `http://${h}:${port}`);
}

/** Constant-time token comparison; false for missing or different-length values. */
export function tokenMatches(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string' || expected === '') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Decide whether a request may proceed.
 * - Host must be local and match the port.
 * - If an Origin is sent (browsers always send it cross-site), it must be ours.
 * - State-changing requests need either our Origin or the per-run token
 *   (the token is how hook scripts, which send no Origin, report in).
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function checkRequest({ method, headers }, { port, token }) {
  if (!isAllowedHost(headers.host, port)) return { ok: false, reason: 'bad host' };
  const origin = headers.origin;
  if (origin !== undefined && !isAllowedOrigin(origin, port)) return { ok: false, reason: 'bad origin' };
  if (!SAFE_METHODS.has(method) && origin === undefined && !tokenMatches(headers['x-claude-team-token'], token)) {
    return { ok: false, reason: 'missing origin or token' };
  }
  return { ok: true };
}
