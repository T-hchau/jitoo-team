// Dashboard widgets. Each is { id, render(state) → string | null } returning plain text,
// plus optional { meter(state) → 0–100 | null } to draw a small gauge next to the text,
// and optional { slot: 'head' } to show it in the pane header instead of the strip.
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
    slot: 'head',
    render: (s) => {
      const label = STATUS_LABELS[s.status] ?? s.status ?? null;
      return s.status === 'exited' && s.exitCode !== null && s.exitCode !== undefined ? `${label} (${s.exitCode})` : label;
    },
  },
  {
    id: 'context',
    render: (s) => (typeof s.contextPct === 'number' ? `ctx ${Math.round(s.contextPct)}%` : null),
    meter: (s) => s.contextPct,
  },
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

const WEEK_MS = 6 * 86_400_000; // within this, a weekday names the day without doubt

/** The reset in a few characters: "1:20 PM" today, the weekday ("Sat") this week, else the date ("Dec 25"). The full time goes in the hover hint. */
export function shortReset(resetsAt, now = new Date()) {
  if (resetsAt === undefined || resetsAt === null) return '';
  let ms = typeof resetsAt === 'number' ? resetsAt : Date.parse(resetsAt);
  if (!Number.isFinite(ms)) return '';
  if (ms < 1e12) ms *= 1000; // epoch seconds
  const d = new Date(ms);
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return ms - now.getTime() <= WEEK_MS
    ? d.toLocaleDateString([], { weekday: 'short' })
    : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

/** 3.2 → "$3.20", 40 → "$40", 140.4 → "$140". */
export const usd = (n) => `$${n.toFixed(n >= 100 || Number.isInteger(n) ? 0 : 2)}`;

const resetNote = (resetsAt) => {
  const r = shortReset(resetsAt);
  return r ? `↻ ${r}` : null;
};
const resetHint = (resetsAt) => {
  const r = formatReset(resetsAt);
  return r ? `, ${r}` : '';
};

/** No 5h / 7d windows on this account: a provider (Foundry, Bedrock, Vertex, API key) or a gateway spend limit, and no window has arrived. */
const noPlanLimits = (a) => !a.fiveHour && !a.sevenDay && Boolean(a.provider || a.spend);

// Account widgets are short: a tag, the value, a gauge, a small note. The full sentence is the hover hint.
const limitWidget = (id, tag, key, name) => ({
  id,
  tag: () => tag,
  render: (a) => {
    const l = a[key];
    if (!l) return noPlanLimits(a) ? null : '—'; // a subscription before its first reply
    return `${Math.round(l.usedPct)}%`;
  },
  meter: (a) => a[key]?.usedPct,
  note: (a) => resetNote(a[key]?.resetsAt),
  hint: (a) => (a[key] ? `${name}: ${Math.round(a[key].usedPct)}% used${resetHint(a[key].resetsAt)}` : `${name}: known after the first reply`),
});

/** Behind a Claude apps gateway: "$40 / $100", or the % when no dollars are sent. */
const spendWidget = {
  id: 'spend',
  tag: () => 'Spend',
  render: (a) => {
    const s = a.spend;
    if (!s) return null;
    return s.usedUsd !== undefined && s.limitUsd !== undefined ? `${usd(s.usedUsd)} / ${usd(s.limitUsd)}` : `${Math.round(s.usedPct)}%`;
  },
  meter: (a) => a.spend?.usedPct,
  note: (a) => resetNote(a.spend?.resetsAt),
  hint: (a) => `Spend limit${a.spend?.period ? ` (${a.spend.period})` : ''}: ${Math.round(a.spend?.usedPct ?? 0)}% used${resetHint(a.spend?.resetsAt)}`,
};

const runCost = (a) => {
  const costs = Object.values(a.costs ?? {});
  return costs.length ? costs.reduce((x, y) => x + y, 0) : null;
};

/** Foundry, Bedrock, Vertex or an API key, with no limits reported: the provider and what this run's bots cost (an estimate at list price). */
const providerWidget = {
  id: 'provider',
  tag: (a) => a.provider,
  render: (a) => {
    if (!a.provider || a.fiveHour || a.sevenDay || a.spend) return null;
    const cost = runCost(a);
    return cost === null ? '—' : `≈${usd(cost)}`;
  },
  note: () => 'this run',
  hint: (a) => `${a.provider}: no plan limits. What this run's bots cost so far, estimated at list price`,
};

/** Widgets shown in the sidebar footer (account-wide: the same for every session). Each shows only when it fits the account. */
export const ACCOUNT_WIDGETS = [
  limitWidget('five-hour', '5h', 'fiveHour', '5-hour limit'),
  limitWidget('seven-day', '7d', 'sevenDay', '7-day limit'),
  spendWidget,
  providerWidget,
];

/** Meter colour band: calm below 70%, warn below 90%, high above. */
export function meterLevel(pct) {
  return pct >= 90 ? 'high' : pct >= 70 ? 'warn' : 'ok';
}

function meterEl(pct) {
  const bar = document.createElement('span');
  bar.className = 'meter';
  bar.dataset.level = meterLevel(pct);
  const fill = document.createElement('i');
  fill.style.width = `${Math.min(100, Math.max(0, pct))}%`;
  bar.append(fill);
  return bar;
}

const part = (tagName, className, text) => {
  const el = document.createElement(tagName);
  if (className) el.className = className;
  el.textContent = text;
  return el;
};

/**
 * Render widgets into a container as <span class="widget widget-{id}">: an optional tag, the text,
 * a gauge when the widget has one, an optional small note, and an optional hover hint.
 */
export function renderWidgets(container, widgets, state) {
  const s = state ?? {};
  container.replaceChildren(
    ...widgets.flatMap((w) => {
      const text = w.render(s);
      if (text === null || text === undefined || text === '') return [];
      const span = document.createElement('span');
      span.className = `widget widget-${w.id}`;
      const tag = w.tag?.(s);
      if (tag) span.append(part('b', 'widget-tag', tag));
      span.append(part('span', '', text));
      const pct = w.meter?.(s);
      if (typeof pct === 'number' && Number.isFinite(pct)) span.append(meterEl(pct));
      const note = w.note?.(s);
      if (note) span.append(part('small', 'widget-note', note));
      const hint = w.hint?.(s);
      if (hint) span.title = hint;
      return [span];
    }),
  );
}
