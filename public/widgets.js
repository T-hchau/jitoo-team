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
  { id: 'context', render: (s) => (typeof s.contextPct === 'number' ? `ctx ${Math.round(s.contextPct)}%` : null) },
  { id: 'model', render: (s) => s.model ?? null },
];

/** "resets 14:30" (today) or "resets Mon 09:00"; accepts epoch seconds/ms or ISO strings. */
export function formatReset(resetsAt, now = new Date()) {
  if (resetsAt === undefined || resetsAt === null) return '';
  let ms = typeof resetsAt === 'number' ? resetsAt : Date.parse(resetsAt);
  if (!Number.isFinite(ms)) return '';
  if (ms < 1e12) ms *= 1000; // epoch seconds
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === now.toDateString()
    ? `resets ${time}`
    : `resets ${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

const limitWidget = (id, label, key) => ({
  id,
  render: (a) => {
    const l = a[key];
    if (!l) return `${label} —`;
    const reset = formatReset(l.resetsAt);
    return `${label} ${Math.round(l.usedPct)}%${reset ? ` (${reset})` : ''}`;
  },
});

/** Widgets shown in the top bar (account-wide: the same for every session). */
export const ACCOUNT_WIDGETS = [
  limitWidget('five-hour', '5h', 'fiveHour'),
  limitWidget('seven-day', '7d', 'sevenDay'),
];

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
