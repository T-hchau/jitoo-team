// StatusStore: per-pane state + account-wide state, built by reducing events through sources.
// An event is { paneId, kind, payload }. A source is { match(evt), apply(pane, evt, account) }
// returning the new pane state. Add a source by adding it to the list passed in.
import { EventEmitter } from 'node:events';

export const INITIAL_PANE = Object.freeze({ status: 'starting' });

/** Emits 'pane' (paneId, state) and 'account' (state) when something changed. */
export class StatusStore extends EventEmitter {
  #panes = new Map();
  #sources;
  #now;
  account = {};

  /** @param {object[]} sources  @param {{ now?: () => number }} [opts] clock for statusSince (tests) */
  constructor(sources, { now = Date.now } = {}) {
    super();
    this.#sources = sources;
    this.#now = now;
  }

  pane(paneId) {
    return this.#panes.get(paneId) ?? INITIAL_PANE;
  }

  /** Apply an event. Returns false if no source handled it. Sources see it stamped with `at` (the store's clock). */
  apply(event) {
    const handlers = this.#sources.filter((s) => s.match(event));
    if (handlers.length === 0) return false;
    const evt = { ...event, at: this.#now() };
    const before = this.pane(evt.paneId);
    const accountBefore = JSON.stringify(this.account);
    let state = before;
    for (const source of handlers) state = source.apply(state, evt, this.account) ?? state;
    if (state.status !== before.status) state = { ...state, statusSince: evt.at };
    if (state !== before) {
      this.#panes.set(evt.paneId, state);
      this.emit('pane', evt.paneId, state);
    }
    if (JSON.stringify(this.account) !== accountBefore) this.emit('account', this.account);
    return true;
  }

  forget(paneId) {
    this.#panes.delete(paneId);
  }
}
