/**
 * Despachador central de acciones declarativas provenientes del JSON
 * (open-signin, select-tab, navigate).
 */
export class ActionDispatcher {
  constructor() {
    this.listeners = new Map();
  }

  on(actionType, handler) {
    if (!this.listeners.has(actionType)) {
      this.listeners.set(actionType, []);
    }
    this.listeners.get(actionType).push(handler);
  }

  dispatch(actionType, payload = {}) {
    const handlers = this.listeners.get(actionType) || [];
    handlers.forEach((fn) => fn(payload));
  }
}
