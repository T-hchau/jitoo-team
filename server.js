// Claude Team server: binds to loopback only and wires the HTTP handler.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createHandler, sendJson } from './src/http.js';

const ROOT = dirname(fileURLToPath(import.meta.url));
export const HOST = '127.0.0.1';
export const DEFAULT_PORT = 7420;

/**
 * Start the server. Resolves once listening.
 * @param {{ port?: number, token?: string }} [opts]  port 0 picks a free port (tests)
 */
export function startServer({ port = DEFAULT_PORT, token = randomBytes(24).toString('hex') } = {}) {
  const server = createServer();
  const getPort = () => server.address().port;

  const routes = {
    'GET /api/health': (req, res) => sendJson(res, 200, { ok: true }),
  };
  const mounts = [{ prefix: '/', dir: join(ROOT, 'public') }];

  server.on('request', createHandler({ getPort, token, mounts, routes }));

  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, () => {
      server.off('error', reject);
      resolvePromise({ server, token, port: getPort(), close: () => new Promise((r) => server.close(r)) });
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? DEFAULT_PORT);
  startServer({ port })
    .then(({ port: actual }) => console.log(`Claude Team running at http://${HOST}:${actual}`))
    .catch((err) => {
      console.error(err.code === 'EADDRINUSE' ? `Port ${port} is already in use. Try PORT=<other> npm start.` : err);
      process.exit(1);
    });
}
