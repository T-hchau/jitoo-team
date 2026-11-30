// You answered a permission prompt in the terminal → working again right away.
// Claude sends no hook between your answer and the tool finishing, so without this a long
// tool keeps the card on "needs you". Only an answer counts: Enter, or a choice number.
const isAnswer = (data) => typeof data === 'string' && (data.includes('\r') || /^[1-9]$/.test(data));

export const answerSource = {
  match: (evt) => evt.kind === 'terminal-input',
  apply: (pane, { payload }) => (pane.status === 'needs-input' && isAnswer(payload?.data) ? { ...pane, status: 'working' } : pane),
};
