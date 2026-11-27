import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedHost, isAllowedOrigin, tokenMatches, checkRequest } from '../src/guard.js';

const PORT = 7420;
const TOKEN = 'secret-token';
const ctx = { port: PORT, token: TOKEN };
const req = (method, headers) => ({ method, headers });

test('isAllowedHost accepts loopback names on our port only', () => {
  assert.equal(isAllowedHost('127.0.0.1:7420', PORT), true);
  assert.equal(isAllowedHost('localhost:7420', PORT), true);
  assert.equal(isAllowedHost('127.0.0.1:9999', PORT), false);
  assert.equal(isAllowedHost('127.0.0.1', PORT), false);
  assert.equal(isAllowedHost('evil.com:7420', PORT), false);
  assert.equal(isAllowedHost('localhost.evil.com:7420', PORT), false);
  assert.equal(isAllowedHost('192.168.1.5:7420', PORT), false);
  assert.equal(isAllowedHost(undefined, PORT), false);
  assert.equal(isAllowedHost('', PORT), false);
});

test('isAllowedOrigin accepts only our own http origin', () => {
  assert.equal(isAllowedOrigin('http://127.0.0.1:7420', PORT), true);
  assert.equal(isAllowedOrigin('http://localhost:7420', PORT), true);
  assert.equal(isAllowedOrigin('https://127.0.0.1:7420', PORT), false);
  assert.equal(isAllowedOrigin('http://127.0.0.1:7421', PORT), false);
  assert.equal(isAllowedOrigin('http://evil.com', PORT), false);
  assert.equal(isAllowedOrigin('null', PORT), false);
  assert.equal(isAllowedOrigin(undefined, PORT), false);
});

test('tokenMatches is strict', () => {
  assert.equal(tokenMatches(TOKEN, TOKEN), true);
  assert.equal(tokenMatches('secret-tokeN', TOKEN), false);
  assert.equal(tokenMatches('short', TOKEN), false);
  assert.equal(tokenMatches(undefined, TOKEN), false);
  assert.equal(tokenMatches('', ''), false, 'empty expected token never matches');
  assert.equal(tokenMatches(['secret-token'], TOKEN), false, 'array header value rejected');
});

test('checkRequest: GET from the page or a plain local client is allowed', () => {
  assert.deepEqual(checkRequest(req('GET', { host: 'localhost:7420' }), ctx), { ok: true });
  assert.deepEqual(
    checkRequest(req('GET', { host: '127.0.0.1:7420', origin: 'http://127.0.0.1:7420' }), ctx),
    { ok: true },
  );
});

test('checkRequest: rejects bad host (DNS rebinding)', () => {
  assert.equal(checkRequest(req('GET', { host: 'attacker.example:7420' }), ctx).ok, false);
  assert.equal(checkRequest(req('GET', {}), ctx).ok, false);
});

test('checkRequest: rejects a foreign origin, even on GET', () => {
  const r = checkRequest(req('GET', { host: '127.0.0.1:7420', origin: 'http://evil.com' }), ctx);
  assert.deepEqual(r, { ok: false, reason: 'bad origin' });
});

test('checkRequest: POST needs our origin or the token', () => {
  const host = '127.0.0.1:7420';
  assert.equal(checkRequest(req('POST', { host, origin: 'http://127.0.0.1:7420' }), ctx).ok, true);
  assert.equal(checkRequest(req('POST', { host, 'x-claude-team-token': TOKEN }), ctx).ok, true);
  assert.equal(checkRequest(req('POST', { host }), ctx).ok, false);
  assert.equal(checkRequest(req('DELETE', { host, 'x-claude-team-token': 'wrong' }), ctx).ok, false);
  // A valid token does not excuse a foreign origin.
  assert.equal(
    checkRequest(req('POST', { host, origin: 'http://evil.com', 'x-claude-team-token': TOKEN }), ctx).ok,
    false,
  );
});
