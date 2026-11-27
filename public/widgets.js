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
  { id: 'tokens', render: (s) => (s.tokens ? formatTokens(s.tokens) : null) },
  { id: 'model', render: (s) => s.model ?? null },
];

/** 950 → "950", 1_500 → "1.5k", 12_345 → "12k", 2_500_000 → "2.5M". */
export function compact(n) {
  if (n < 1000) return String(n);
  if (n < 1e6) return `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0).replace(/\.0$/, '')}k`;
  return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
}

/** Input side includes cache reads/writes: everything the model read for this conversation. */
export function formatTokens(t) {
  const input = (t.input ?? 0) + (t.cacheRead ?? 0) + (t.cacheCreation ?? 0);
  return `${compact(input)} in · ${compact(t.output ?? 0)} out`;
}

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
