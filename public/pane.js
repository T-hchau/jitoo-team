// One pane = one xterm.js terminal bound to one server session.
import { Terminal } from '/vendor/xterm/lib/xterm.mjs';
import { FitAddon } from '/vendor/addon-fit/lib/addon-fit.mjs';

export class Pane {
  /**
   * @param {{ id: string, cwd: string }} session
   * @param {{ send: (msg: object) => void }} conn
   * @param {{ onClose: (pane: Pane) => void }} actions
   */
  constructor(session, conn, { onClose }) {
    this.id = session.id;
    this.conn = conn;

    this.el = document.createElement('section');
    this.el.className = 'pane';
    this.el.innerHTML = `
      <header class="pane-head">
        <span class="pane-title"></span>
        <span class="pane-state muted"></span>
        <button class="pane-close" type="button" title="Close session" aria-label="Close session">×</button>
      </header>
      <div class="pane-term"></div>
      <footer class="pane-strip"></footer>`;
    this.el.querySelector('.pane-title').textContent = session.cwd.split('/').filter(Boolean).pop() ?? '/';
    this.el.querySelector('.pane-title').title = session.cwd;
    this.stateEl = this.el.querySelector('.pane-state');
    this.stripEl = this.el.querySelector('.pane-strip');
    this.el.querySelector('.pane-close').addEventListener('click', () => onClose(this));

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

    if (session.exited) this.markExited(session.exitCode);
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

  markExited(exitCode) {
    this.exited = true;
    this.el.classList.add('exited');
    this.stateEl.textContent = `exited (${exitCode ?? '?'})`;
  }

  destroy() {
    this.resizeObserver?.disconnect();
    this.term.dispose();
    this.el.remove();
  }
}
