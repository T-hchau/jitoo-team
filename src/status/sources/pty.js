// PTY lifecycle → status. The process exiting is the most reliable signal there is.
export const ptySource = {
  match: (evt) => evt.kind === 'pty-exit',
  apply: (pane, { payload }) => ({ ...pane, status: 'exited', exitCode: payload?.exitCode ?? null }),
};
