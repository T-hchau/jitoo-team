// Statusline payloads → per-pane context/model, and account-wide plan limits, spend limit and costs.
// Missing fields keep the last known value (rate_limits is absent until the first API response).

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

function limit(raw) {
  const usedPct = num(raw?.used_percentage);
  if (usedPct === undefined) return undefined;
  const out = { usedPct };
  if (raw.resets_at !== undefined) out.resetsAt = raw.resets_at;
  return out;
}

/** A Claude apps gateway's spend limit: the % used, plus dollars and period when Claude Code sends them. */
function spend(raw) {
  const out = limit(raw);
  if (!out) return undefined;
  const usedUsd = num(raw.used_usd);
  const limitUsd = num(raw.limit_usd);
  if (usedUsd !== undefined) out.usedUsd = usedUsd;
  if (limitUsd !== undefined) out.limitUsd = limitUsd;
  if (typeof raw.period === 'string') out.period = raw.period;
  return out;
}

export const statuslineSource = {
  match: (evt) => evt.kind === 'statusline' && evt.payload && typeof evt.payload === 'object',
  apply(pane, { paneId, payload }, account) {
    const fiveHour = limit(payload.rate_limits?.five_hour);
    const sevenDay = limit(payload.rate_limits?.seven_day);
    const spendLimit = spend(payload.rate_limits?.spend_limit);
    if (fiveHour) account.fiveHour = fiveHour;
    if (sevenDay) account.sevenDay = sevenDay;
    if (spendLimit) account.spend = spendLimit;
    // Without plan limits (Foundry, Bedrock, Vertex, API key) the usage line shows what the bots cost.
    const cost = num(payload.cost?.total_cost_usd);
    if (account.provider && cost !== undefined) account.costs = { ...account.costs, [paneId]: cost };

    const next = { ...pane };
    const ctx = num(payload.context_window?.used_percentage);
    if (ctx !== undefined) next.contextPct = ctx;
    if (typeof payload.model?.display_name === 'string') next.model = payload.model.display_name;
    if (typeof payload.session_id === 'string') next.claudeSessionId = payload.session_id;
    if (typeof payload.transcript_path === 'string') next.transcriptPath = payload.transcript_path;
    const changed = Object.keys(next).some((k) => next[k] !== pane[k]);
    return changed ? next : pane;
  },
};
