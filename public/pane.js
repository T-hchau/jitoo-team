// One pane = one xterm.js terminal bound to one server session.
import { Terminal } from '/vendor/xterm/lib/xterm.mjs';
import { FitAddon } from '/vendor/addon-fit/lib/addon-fit.mjs';
import { PANE_WIDGETS, renderWidgets } from './widgets.js';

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
        <button class="pane-resume" type="button" hidden>↻ Resume</button>
        <button class="pane-close" type="button" title="Close session" aria-label="Close session">×</button>
      </header>
      <div class="pane-term"></div>
      <footer class="pane-strip"></footer>`;
    this.el.querySelector('.pane-title').textContent = session.cwd.split('/').filter(Boolean).pop() ?? '/';
    this.el.querySelector('.pane-title').title = session.cwd;
    this.stripEl = this.el.querySelector('.pane-strip');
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
      fontFamily: 'ui-monospace, Menlo, monospace',
      fontSize: 13,
      scrollback: 5000,
      theme: { background: '#0d0f12' },
    });
    this.fit = new FitAddon();
    this.term.loadAddon(this.fit);
    this.term.onData((data) => this.conn.send({ type: 'input', id: this.id, data }));
    this.term.onResize(({ cols, rows }) => this.conn.send({ type: 'resize', id: this.id, cols, rows }));

    if (session.exited) this.markExited();
  }

  /** Call after the element is in the DOM. */
  mount() {
    this.term.open(this.el.querySelector('.pane-term'));
    this.resizeObserver = new ResizeObserver(() => this.refit());
    this.resizeObserver.observe(this.el);
    this.refit();
    this.term.focus();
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
    renderWidgets(this.stripEl, PANE_WIDGETS, state);
    this.#syncResume();
  }

  /** Resume is offered once the process has exited and we know which conversation it was. */
  #syncResume() {
    this.resumeBtn.hidden = !(this.exited && this.state.claudeSessionId);
  }

  destroy() {
    this.resizeObserver?.disconnect();
    this.term.dispose();
    this.el.remove();
  }
}
