// Brief of Claude's latest reply (read from the transcript by the server) → pane state.
// The overview shows it on a finished bot's card: what it did, not just what you asked.
export const replySource = {
  match: (evt) => evt.kind === 'reply' && typeof evt.payload?.text === 'string',
  apply: (pane, { payload }) => (pane.lastReply === payload.text ? pane : { ...pane, lastReply: payload.text }),
};
