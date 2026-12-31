import type { Reading } from 'library';
import type { Workspace } from '../workspace.svelte.js';
import { tutorials, type Step, type Tutorial } from './steps.js';

/** The case a tutorial opens where none is open, by its name in the library. */
export const tutorialCase = 'WECC240';

/** Where the browser keeps the tutorials it has finished, by id. */
const completedKey = 'gridkit.tutorials';
function stored(storage: Pick<Storage, 'getItem'>): ReadonlySet<string> {
  try {
    const ids: unknown = JSON.parse(storage.getItem(completedKey) ?? '[]');
    return new Set(Array.isArray(ids) ? ids.filter(id => tutorials.some(tutorial => tutorial.id === id)) : []);
  } catch { return new Set(); }
}

/** The tutorial running and its step to do, the one just finished, and those this browser has finished. */
export class Tutorials {
  #running = $state.raw<{ readonly tutorial: Tutorial; readonly at: number } | null>(null);
  #finished = $state.raw<Tutorial | null>(null);
  /** The ids of the tutorials finished in this browser. */
  completed = $state.raw<ReadonlySet<string>>(new Set());

  constructor(private readonly workspace: Workspace) { this.completed = stored(workspace.host.storage); }

  /** The step to do and where it comes, and the label of the button that passes it, on a step with one. */
  readonly current = $derived.by(() => {
    if (!this.#running) return null;
    const { tutorial, at } = this.#running, step = tutorial.steps[at]!;
    const button = step.done !== 'button' ? undefined : at + 1 < tutorial.steps.length ? 'Next' : 'Done';
    return { kind: 'step', tutorial, at, step, button } as const;
  });
  /** The tutorial just finished, and the next not yet finished after it: shown until another starts or it is put away. */
  readonly finished = $derived.by(() => {
    const tutorial = this.#finished;
    if (!tutorial) return null;
    const at = tutorials.indexOf(tutorial), after = [...tutorials.slice(at + 1), ...tutorials.slice(0, at)];
    return { kind: 'finished', tutorial, next: after.find(other => !this.completed.has(other.id)) ?? null } as const;
  });

  /** Starts `tutorial` on the case open, or on the tutorials' own case, opened from the library as `reading` follows. */
  start = async (tutorial: Tutorial, reading: Reading = {}) => {
    const { workspace } = this;
    if (workspace.session) workspace.dialogs.close('tutorials');
    else if (!await workspace.openCase(() => this.#find(), reading)) return;
    this.#finished = null;
    this.#running = { tutorial, at: 0 };
  };
  async #find() {
    const { cases, notices } = this.workspace;
    if (!cases) throw new Error('Library unavailable.');
    if (!cases.catalog) {
      void notices.announce('Reading library…');
      await cases.refresh();
    }
    const entry = cases.catalog?.cases.find(entry => entry.stem === tutorialCase);
    if (!entry) throw new Error(cases.error || `${tutorialCase} is not in the library.`);
    return { entry };
  }
  /** Ends the tutorial running, or puts away the one just finished. */
  stop = () => { this.#running = null; this.#finished = null; };
  /** Passes `step`, as the page sees it done or its button is pressed. */
  pass(step: Step) {
    if (this.current?.step !== step) return;
    const { tutorial, at } = this.#running!;
    if (at + 1 < tutorial.steps.length) { this.#running = { tutorial, at: at + 1 }; return; }
    this.#running = null;
    this.#finished = tutorial;
    this.completed = new Set([...this.completed, tutorial.id]);
    // Where storage is refused, the tutorial stays finished while the page is open.
    try { this.workspace.host.storage.setItem(completedKey, JSON.stringify([...this.completed])); } catch { /* kept in the page */ }
  }

  /** Passes each step the page shows done, and ends with the case. Called in an effect. */
  follow() {
    const { session } = this.workspace, step = this.current?.step;
    if (!session) this.stop();
    else if (step && step.done !== 'button' && step.done(session, this.workspace)) this.pass(step);
  }
}
