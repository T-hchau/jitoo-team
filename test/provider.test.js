import { test } from 'node:test';
import assert from 'node:assert/strict';
import { providerOf, settingsEnv } from '../src/provider.js';

test('providerOf names the provider from the env, or null for a subscription', () => {
  assert.equal(providerOf({}), null);
  assert.equal(providerOf({ CLAUDE_CODE_USE_FOUNDRY: '1', ANTHROPIC_FOUNDRY_RESOURCE: 'r' }), 'Foundry');
  assert.equal(providerOf({ CLAUDE_CODE_USE_BEDROCK: 'true' }), 'Bedrock');
  assert.equal(providerOf({ CLAUDE_CODE_USE_VERTEX: '1' }), 'Vertex AI');
  assert.equal(providerOf({ ANTHROPIC_API_KEY: 'k' }), 'API key');
  assert.equal(providerOf({ ANTHROPIC_AUTH_TOKEN: 't' }), 'API key');
  // A cloud provider wins over a stray API key.
  assert.equal(providerOf({ ANTHROPIC_API_KEY: 'k', CLAUDE_CODE_USE_FOUNDRY: '1' }), 'Foundry');
  for (const off of ['', '0', 'false', 'FALSE']) assert.equal(providerOf({ CLAUDE_CODE_USE_FOUNDRY: off }), null, off);
});

test('providerOf: settings.json env counts too, and wins over the process env', () => {
  assert.equal(providerOf({}, { CLAUDE_CODE_USE_FOUNDRY: '1' }), 'Foundry');
  assert.equal(providerOf({ CLAUDE_CODE_USE_FOUNDRY: '1' }, { CLAUDE_CODE_USE_FOUNDRY: '0' }), null);
});

test('settingsEnv reads the env block, and tolerates anything else', () => {
  assert.deepEqual(settingsEnv('{"env":{"CLAUDE_CODE_USE_FOUNDRY":"1"}}'), { CLAUDE_CODE_USE_FOUNDRY: '1' });
  for (const text of ['', 'not json', 'null', '{}', '{"env":[1]}', '{"env":"x"}']) assert.deepEqual(settingsEnv(text), {}, text);
});
