/**
 * How long the light stays through a moment without its control, as a menu closes or a view loads, and how long before a control
 * that is not the next along the step's path takes it, as a run's plot does from its button or a menu's row from its choice.
 */
const grace = 800, patience = 400;
/** How long the light's hole takes to close, as its style says. */
export const closing = 90;

/** Which control the light is on, as menus open and close under it. */
export class Aim<T extends object> {
  /** The control lit. */
  lit: T | null = null;
  /** Since when the hole is closing here, to open on a control too far to slide to. */
  #left: number | null = null;
  /** The step the control was lit for. */
  #step: object | null = null;
  #wanted: T | null = null;
  #since = 0;
  get leaving() { return this.#left !== null; }

  /** Points at the last of `path`, the controls that lead to `step`, and answers whether the light has just moved. */
  at(now: number, step: object, path: readonly T[], near: (control: T) => boolean) {
    const { lit } = this, control = path.at(-1) ?? null;
    if (control !== this.#wanted) { this.#wanted = control; this.#since = now; }
    if (this.#left !== null) {
      if (now - this.#left < closing) return false;
    } else {
      if (control === lit) return false;
      // It goes at once to a new step's control and to the next along a path, and waits out anything else, which a moment later may
      // not be so.
      const from = lit ? path.indexOf(lit) : -1, onward = control !== null && from >= 0 && path.indexOf(control) > from;
      if (lit && this.#step === step && !onward && now - this.#since < (control ? patience : grace)) return false;
      if (lit && control && !near(control)) { this.#left = now; return false; }
    }
    this.lit = control;
    this.#step = step;
    this.#left = null;
    return control !== lit;
  }
  /** Points at nothing. */
  clear() { this.lit = this.#wanted = this.#step = this.#left = null; }
}
