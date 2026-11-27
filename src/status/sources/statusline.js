// Statusline payloads → per-pane context/model, and account-wide plan limits.
// Missing fields keep the last known value (rate_limits is absent until the first API response).

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

function limit(raw) {
  const usedPct = num(raw?.used_percentage);
  if (usedPct === undefined) return undefined;
  const out = { usedPct };
  if (raw.resets_at !== undefined) out.resetsAt = raw.resets_at;
  return out;
}

export const statuslineSource = {
  match: (evt) => evt.kind === 'statusline' && evt.payload && typeof evt.payload === 'object',
  apply(pane, { payload }, account) {
    const fiveHour = limit(payload.rate_limits?.five_hour);
    const sevenDay = limit(payload.rate_limits?.seven_day);
    if (fiveHour) account.fiveHour = fiveHour;
    if (sevenDay) account.sevenDay = sevenDay;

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
