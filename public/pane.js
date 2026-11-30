// One pane = one xterm.js terminal bound to one server session.
import { Terminal } from '/vendor/xterm/lib/xterm.mjs';
import { FitAddon } from '/vendor/addon-fit/lib/addon-fit.mjs';
import { PANE_WIDGETS, renderWidgets } from './widgets.js';

const HEAD_WIDGETS = PANE_WIDGETS.filter((w) => w.slot === 'head');
const STRIP_WIDGETS = PANE_WIDGETS.filter((w) => w.slot !== 'head');

// Matches the "night shift" palette in style.css.
const TERM_THEME = {
  background: '#14112b',
  foreground: '#f4f0ff',
  cursor: '#ffd45c',
  cursorAccent: '#14112b',
  selectionBackground: '#433c7a',
  black: '#2a2553', brightBlack: '#7f77ad',
  red: '#ff7a6b', brightRed: '#ff9e93',
  green: '#5ee8b5', brightGreen: '#8ff2cd',
  yellow: '#ffd45c', brightYellow: '#ffe394',
  blue: '#7aa7ff', brightBlue: '#a3c2ff',
  magenta: '#ff6fa3', brightMagenta: '#ff9cc2',
  cyan: '#62d8f0', brightCyan: '#95e7f7',
  white: '#d9d3f2', brightWhite: '#ffffff',
};

export class Pane {
  /**
   * @param {{ id: string, cwd: string }} session
   * @param {{ send: (msg: object) => void }} conn
   * @param {{ onClose: (pane: Pane) => void, onResume: (pane: Pane) => void }} actions
   */
  constructor(session, conn, { onClose, onResume }) {
    this.id = session.id;
    this.cwd = session.cwd;
    this.state = {};
    this.conn = conn;

    this.el = document.createElement('section');
    this.el.className = 'pane';
    this.el.innerHTML = `
      <header class="pane-head">
        <span class="pane-title"></span>
        <span class="pane-path"></span>
        <span class="pane-status"></span>
        <button class="pane-resume" type="button" hidden>↻ Resume</button>
        <button class="pane-close" type="button" title="Close session" aria-label="Close session">×</button>
      </header>
      <div class="pane-term"></div>
      <footer class="pane-strip"></footer>`;
    this.name = session.cwd.split('/').filter(Boolean).pop() ?? '/';
    this.el.querySelector('.pane-title').textContent = this.name;
    this.el.querySelector('.pane-title').title = session.cwd;
    this.el.querySelector('.pane-path').textContent = session.cwd.replace(/^\/Users\/[^/]+/, '~');
    this.stripEl = this.el.querySelector('.pane-strip');
    this.statusEl = this.el.querySelector('.pane-status');
    // Stopping a running session takes two clicks (× then "Stop?"): no browser confirm() needed,
    // which a native app window can't show.
    const closeBtn = this.el.querySelector('.pane-close');
    let armTimer;
    closeBtn.addEventListener('click', () => {
      if (this.exited || closeBtn.classList.contains('armed')) {
        clearTimeout(armTimer);
        onClose(this);
        return;
      }
      closeBtn.classList.add('armed');
      closeBtn.textContent = 'Stop?';
      armTimer = setTimeout(() => {
        closeBtn.classList.remove('armed');
        closeBtn.textContent = '×';
      }, 3000);
    });
    this.resumeBtn = this.el.querySelector('.pane-resume');
    this.resumeBtn.addEventListener('click', () => onResume(this));

    this.term = new Terminal({
      cursorBlink: true,
      fontFamily: "ui-monospace, 'SF Mono', Menlo, monospace",
      fontSize: 13,
      lineHeight: 1.15,
      scrollback: 5000,
      theme: TERM_THEME,
    });
    this.fit = new FitAddon();
    this.term.loadAddon(this.fit);
    this.term.onData((data) => this.conn.send({ type: 'input', id: this.id, data }));
    // Only the page where this session is open sets its size. Hidden copies (other sessions here,
    // or another page left on the overview) stay quiet, so they can't shrink or grow it under you.
    this.active = false;
    this.term.onResize(({ cols, rows }) => {
      if (this.active) this.conn.send({ type: 'resize', id: this.id, cols, rows });
    });

    if (session.exited) this.markExited();
  }

  /** Call after the element is in the DOM. */
  mount() {
    this.term.open(this.el.querySelector('.pane-term'));
    // Resizes arrive in bursts (layout changes, dragging); fit once they settle, so the terminal is not resized on every one.
    this.resizeObserver = new ResizeObserver(() => {
      clearTimeout(this.refitTimer);
      this.refitTimer = setTimeout(() => this.refit(), 80);
    });
    this.resizeObserver.observe(this.el);
    this.refit();
  }

  setFontSize(px) {
    if (this.term.options.fontSize === px) return;
    this.term.options.fontSize = px;
    this.refit();
  }

  refit() {
    try {
      this.fit.fit();
    } catch {
      // element hidden or zero-sized: skip
    }
  }

  write(data) {
    this.term.write(data);
  }

  markExited() {
    this.exited = true;
    this.el.classList.add('exited');
    this.#syncResume();
  }

  /** New status/metrics from the server. */
  update(state) {
    this.state = state;
    this.el.dataset.status = state.status ?? '';
    renderWidgets(this.statusEl, HEAD_WIDGETS, state);
    renderWidgets(this.stripEl, STRIP_WIDGETS, state);
    this.#syncResume();
  }

  /** Resume is offered once the process has exited and we know which conversation it was. */
  #syncResume() {
    this.resumeBtn.hidden = !(this.exited && this.state.claudeSessionId);
  }

  get needsInput() {
    return this.state.status === 'needs-input' && !this.exited;
  }

  /** Only the active pane is visible in the 1:1 view; the rest stay mounted behind it. */
  setActive(active) {
    this.active = active;
    this.el.classList.toggle('active', active);
  }

  /**
   * Fit to the now-visible view, tell the server this view's exact size (another page, or a
   * restart, may have left the session at a different size, which pushes Claude's input box
   * off screen), have Claude repaint at that size, then focus and flash the border once.
   */
  reveal() {
    this.refit();
    this.conn.send({ type: 'resize', id: this.id, cols: this.term.cols, rows: this.term.rows });
    this.conn.send({ type: 'redraw', id: this.id });
    this.term.focus();
    this.el.classList.remove('flash');
    void this.el.offsetWidth; // restart the animation
    this.el.classList.add('flash');
  }

  destroy() {
    clearTimeout(this.refitTimer);
    this.resizeObserver?.disconnect();
    this.term.dispose();
    this.el.remove();
  }
}
