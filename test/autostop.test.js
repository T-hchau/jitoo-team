import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startServer } from '../server.js';
import { catLauncher, tempRegistryFile } from './helpers.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function start(autoStopMs) {
  let idle = 0;
  const app = await startServer({
    port: 0, launcher: catLauncher, registryFile: tempRegistryFile(), autoStopMs, onIdle: () => { idle++; },
  });
  const connect = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`, { origin: `http://127.0.0.1:${app.port}` });
    await new Promise((r) => ws.once('open', r));
    return ws;
  };
  const closeWs = (ws) => new Promise((r) => { ws.once('close', r); ws.close(); });
  return { app, connect, closeWs, idle: () => idle };
}

test('stops after the last page disconnects and the grace period passes', async () => {
  const s = await start(60);
  try {
    const a = await s.connect();
    const b = await s.connect();
    await s.closeWs(a);
    await sleep(120);
    assert.equal(s.idle(), 0, 'another page is still open');
    await s.closeWs(b);
    await sleep(150);
    assert.equal(s.idle(), 1);
  } finally {
    await s.app.close();
  }
});

test('a reload within the grace period does not stop the server', async () => {
  const s = await start(150);
  try {
    await s.closeWs(await s.connect());
    await sleep(30);
    const again = await s.connect(); // the reloaded page reconnects
    await sleep(250);
    assert.equal(s.idle(), 0);
    await s.closeWs(again);
  } finally {
    await s.app.close();
  }
});

test('never stops before any page has connected, and is off by default', async () => {
  const s = await start(30);
  try {
    await sleep(100);
    assert.equal(s.idle(), 0, 'no page yet → keep running');
  } finally {
    await s.app.close();
  }
  const off = await start(undefined);
  try {
    await off.closeWs(await off.connect());
    await sleep(100);
    assert.equal(off.idle(), 0);
  } finally {
    await off.app.close();
  }
});
