// Token totals (computed from the transcript by the server) → pane state,
// plus a short history of the running total for the overview's sparkline.
export const TOKEN_HISTORY_MAX = 40;

/** Everything the model read and wrote: input + cache reads/writes + output. */
export const totalTokens = (t) => ['input', 'cacheRead', 'cacheCreation', 'output'].reduce((sum, k) => sum + (t?.[k] ?? 0), 0);

export const tokensSource = {
  match: (evt) => evt.kind === 'tokens' && evt.payload && typeof evt.payload === 'object',
  apply: (pane, { payload }) => {
    const same = pane.tokens && Object.keys(payload).every((k) => pane.tokens[k] === payload[k]);
    if (same) return pane;
    const tokenHistory = [...(pane.tokenHistory ?? []), totalTokens(payload)].slice(-TOKEN_HISTORY_MAX);
    return { ...pane, tokens: { ...payload }, tokenHistory };
  },
};
