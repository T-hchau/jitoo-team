// Which provider the bots use, from the environment Claude Code sees: the server's own env
// (bots inherit it) plus the `env` block of ~/.claude/settings.json, which Claude Code applies itself.
// A claude.ai subscription sets none of these, so it gives null.

/** Checked in order; add a provider by adding a row. Names are short: they sit in a small tag in the bot list. */
const PROVIDERS = [
  { name: 'Foundry', on: (env) => flag(env.CLAUDE_CODE_USE_FOUNDRY) },
  { name: 'Bedrock', on: (env) => flag(env.CLAUDE_CODE_USE_BEDROCK) },
  { name: 'Vertex AI', on: (env) => flag(env.CLAUDE_CODE_USE_VERTEX) },
  { name: 'API key', on: (env) => Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN) },
];

const flag = (v) => typeof v === 'string' && v !== '' && v !== '0' && v.toLowerCase() !== 'false';

/** The `env` block of a settings.json text, or {} when missing or unreadable. */
export function settingsEnv(settingsText) {
  try {
    const env = JSON.parse(settingsText)?.env;
    return env && typeof env === 'object' && !Array.isArray(env) ? env : {};
  } catch {
    return {};
  }
}

/** The provider's display name, or null for a claude.ai subscription. Settings win over the process env, as in Claude Code. */
export function providerOf(processEnv = {}, userEnv = {}) {
  const env = { ...processEnv, ...userEnv };
  return PROVIDERS.find((p) => p.on(env))?.name ?? null;
}
