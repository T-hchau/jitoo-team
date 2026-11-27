// Dashboard widgets. Each is { id, render(state) → string | null } returning plain text.
// Add a widget by appending to a list; nothing else needs to change.

const STATUS_LABELS = {
  starting: '○ starting',
  idle: '● idle',
  working: '◐ working',
  'needs-input': '⏳ needs you',
  ended: '■ ended',
  exited: '■ exited',
};

/** Widgets shown in each pane's strip, left to right. */
export const PANE_WIDGETS = [
  {
    id: 'status',
    render: (s) => {
      const label = STATUS_LABELS[s.status] ?? s.status ?? null;
      return s.status === 'exited' && s.exitCode !== null && s.exitCode !== undefined ? `${label} (${s.exitCode})` : label;
    },
  },
];

/** Widgets shown in the top bar (account-wide). */
export const ACCOUNT_WIDGETS = [];

/** Render widgets into a container as <span class="widget widget-{id}">. */
export function renderWidgets(container, widgets, state) {
  container.replaceChildren(
    ...widgets.flatMap((w) => {
      const text = w.render(state ?? {});
      if (text === null || text === undefined || text === '') return [];
      const span = document.createElement('span');
      span.className = `widget widget-${w.id}`;
      span.textContent = text;
      return [span];
    }),
  );
}
