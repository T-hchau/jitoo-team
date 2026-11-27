// Token totals (computed from the transcript by the server) → pane state.
export const tokensSource = {
  match: (evt) => evt.kind === 'tokens' && evt.payload && typeof evt.payload === 'object',
  apply: (pane, { payload }) => {
    const same = pane.tokens && Object.keys(payload).every((k) => pane.tokens[k] === payload[k]);
    return same ? pane : { ...pane, tokens: { ...payload } };
  },
};
