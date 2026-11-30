// Small DOM helpers shared by the sidebar and the dashboard. Browser only.
import { formatDuration } from './overview.js';

const SVG = 'http://www.w3.org/2000/svg';

/** A new element with a class and (as text, never HTML) content. */
export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** A new SVG element with attributes. */
export function svg(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

/** A "for 3m" label for a time (ms since epoch); kept fresh by tickDurations(). */
export function since(at) {
  const span = el('span', 'since');
  if (at) span.dataset.since = at;
  return span;
}

/** Refresh every duration label under root. */
export function tickDurations(root, now = Date.now()) {
  for (const node of root.querySelectorAll('[data-since]')) node.textContent = formatDuration(now - Number(node.dataset.since));
}

/**
 * A button inside something that is itself clickable (a card, a tile). Its clicks and keys stay
 * here instead of opening the bot. `focus` names it so focus can come back after a re-render.
 */
export function innerButton(className, focus, title, onClick) {
  const button = el('button', className);
  button.type = 'button';
  button.title = title;
  button.dataset.focus = focus;
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  button.addEventListener('keydown', (e) => e.stopPropagation());
  return button;
}

/** Make a node open on click, Enter or Space, like a button. */
export function opensOnClick(node, label, onOpen) {
  node.tabIndex = 0;
  node.setAttribute('role', 'button');
  node.setAttribute('aria-label', label);
  node.addEventListener('click', onOpen);
  node.addEventListener('keydown', (e) => {
    if (e.target === node && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onOpen();
    }
  });
}

/** The focused element under root (or null), and the data-<key> of its closest ancestor having one. */
export function focusOf(root, key) {
  const active = root.contains(document.activeElement) ? document.activeElement : null;
  return { id: active?.closest(`[data-${key}]`)?.dataset[key] ?? null, active };
}

/** Put focus back on card/tile `id` (or on its inner button `inner`) after a re-render. */
export function restoreFocus(root, id, inner) {
  if (!id) return;
  const node = root.querySelector(`[data-id="${CSS.escape(id)}"]`);
  (inner ? node?.querySelector(`[data-focus="${CSS.escape(inner)}"]`) ?? node : node)?.focus();
}

/** "/Users/me/code/x" → "~/code/x". */
export const shortPath = (cwd) => cwd.replace(/^\/Users\/[^/]+/, '~');
