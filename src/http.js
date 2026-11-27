// HTTP handler: guard → API route table → static files.
// New API endpoints are added by passing more entries in `routes`.
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { checkRequest } from './guard.js';

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

export function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': CONTENT_TYPES['.json'], 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

/** Read and parse a JSON request body, capped at `limit` bytes. */
export async function readJson(req, limit = 64 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('invalid JSON'), { status: 400 });
  }
}

/** Map a URL path to a file under one of the static roots, or null if it escapes them. */
export function resolveStatic(urlPath, mounts) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  for (const { prefix, dir } of mounts) {
    if (!decoded.startsWith(prefix)) continue;
    let rel = decoded.slice(prefix.length);
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const root = resolve(dir);
    const file = resolve(join(root, rel));
    if (file.startsWith(root + sep)) return file;
    return null;
  }
  return null;
}

/**
 * @param {object} opts
 * @param {() => number} opts.getPort  actual listening port (known only after listen)
 * @param {string} opts.token          per-run secret for non-browser callers
 * @param {{prefix: string, dir: string}[]} opts.mounts  static roots, most specific first
 * @param {Record<string, (req, res, url) => any>} [opts.routes]  keyed "METHOD /path"
 */
export function createHandler({ getPort, token, mounts, routes = {} }) {
  return async (req, res) => {
    const verdict = checkRequest(req, { port: getPort(), token });
    if (!verdict.ok) return sendJson(res, 403, { error: verdict.reason });

    const url = new URL(req.url, 'http://localhost');
    try {
      const route = routes[`${req.method} ${url.pathname}`];
      if (route) return await route(req, res, url);
      if (url.pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'not found' });
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'method not allowed' });
      return await serveStatic(req, res, resolveStatic(url.pathname, mounts));
    } catch (err) {
      // Unexpected failures go to the server log (data/server.log) and, briefly, to the page.
      if (!err.status) console.error(`${req.method} ${url.pathname} failed:`, err);
      if (!res.headersSent) sendJson(res, err.status ?? 500, { error: err.status ? err.message : `internal error: ${err.message}` });
      else res.destroy();
    }
  };
}

async function serveStatic(req, res, file) {
  if (!file) return sendJson(res, 404, { error: 'not found' });
  let body;
  try {
    body = await readFile(file);
  } catch {
    return sendJson(res, 404, { error: 'not found' });
  }
  res.writeHead(200, {
    'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}
