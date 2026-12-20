import { outputIds } from 'formats';
import { sampledField } from './domain/signals.js';
import type { Workspace } from './workspace.svelte.js';

/** The case the tutorial opens, by its name in the library. */
export const tutorialCase = 'WECC240';

interface Step {
  /** The controls the step is done with, by the name the page marks them with. */
  readonly target: string;
  /** What to use: a control's name, or the menus that lead to it, in order. */
  readonly path: readonly string[];
  /** What it does, or what to look for. */
  readonly text: string;
  /** Whether the workspace shows it done. A step without one is passed by the page, which sees what the workspace does not. */
  readonly done?: (workspace: Workspace) => boolean;
  /** The button that passes a step neither the workspace nor the page sees done: one to read, or to try. */
  readonly button?: 'Next' | 'Done';
}

/** The mappings the tutorial makes of a run: a property of the buses, and the output it reads. */
const mappings = {
  color: { row: 'buses/color', signal: sampledField(outputIds.angle) },
  elevation: { row: 'buses/elevation', signal: sampledField(outputIds.voltage) },
} as const;
const mapped = (name: keyof typeof mappings) => ({ session }: Workspace) => !!session?.mappings.groups
  .some(group => group.rows.some(row => row.key === mappings[name].row && row.reads.some(read => read.output === mappings[name].signal)));

/** A first study, then its results on the network: each part in the view its controls are in, each step one whose result shows. */
const parts = [
  { title: 'Simulate a fault', view: 'solver', steps: [
    { target: 'solver', path: ['Solver'], text: 'See how a short circuit at one bus affects voltages across the grid.',
      done: workspace => workspace.view === 'solver' },
    { target: 'fault', path: ['Add bus fault'], text: 'Short-circuits a bus at 1 s and clears the fault at 1.15 s.',
      done: workspace => !!workspace.session?.study.events.some(event => event.type === 'fault_on') },
    // A run that fails or is stopped leaves the step on Run.
    { target: 'run', path: ['Run simulation'], text: 'Plots the voltage magnitude (Vm) at every bus as the simulation runs.',
      done: ({ session }) => {
        const run = session?.simulation.run;
        return !!run?.recorded && run.status.state === 'completed' && session?.runSource === null &&
          session.study.events.some(event => event.type === 'fault_on');
      } },
    { target: 'plot', path: ['Vm'], text: 'Voltages drop when the fault starts at 1 s, then swing as the grid recovers.', button: 'Next' },
  ] },
  { title: 'Map the results', view: 'network', steps: [
    { target: 'network', path: ['Network'], text: 'Each bus is colored by its voltage magnitude.',
      done: workspace => workspace.view === 'network' },
    { target: 'color', path: ['Mappings', 'Color', 'Va'], text: 'Colors each bus by its voltage angle instead.', done: mapped('color') },
    { target: 'tilt', path: ['Network options', 'Projection', 'Tilt'], text: 'Tilts the map so buses can show height.' },
    { target: 'elevation', path: ['Mappings', 'Elevation', 'Vm'], text: 'Raises each bus by its voltage magnitude.', done: mapped('elevation') },
  ] },
  { title: 'Play it back', view: 'network', steps: [
    { target: 'play', path: ['Play'], text: 'Watch buses near the fault drop at 1 s, then the angles swing across the grid.',
      done: workspace => !!workspace.session?.simulation.run?.playhead.playing },
    { target: 'seek', path: ['Simulation time'], text: 'Drag it across 1 s to step through the fault.', button: 'Done' },
  ] },
] as const satisfies readonly { title: string; view: Workspace['view']; steps: readonly Step[] }[];
export type TutorialTarget = (typeof parts)[number]['steps'][number]['target'];
const steps = parts.flatMap(({ title, view, steps }) => steps.map(
  (step): Step & { readonly target: TutorialTarget; readonly title: string; readonly view: Workspace['view'] } => ({ ...step, title, view })));
/** How many steps each part has. */
const sizes = parts.map(part => part.steps.length);

/** The step of the tutorial that maps `row`, a property of a mark, or that maps it to `signal`. */
export function mappingStep(row: string, signal?: string): TutorialTarget | undefined {
  for (const [name, mapping] of Object.entries(mappings))
    if (mapping.row === row && (signal === undefined || mapping.signal === signal)) return name as keyof typeof mappings;
  return undefined;
}

/** Where the tutorial stands: the step to do next, passed as each one is done. */
export class Tutorial {
  #at = $state<number | null>(null);
  constructor(private readonly workspace: Workspace) {}

  /** The step to do, the part it belongs to, and where it comes among all of them; null while no tutorial runs. */
  readonly step = $derived.by(() => {
    const at = this.#at;
    if (at === null) return null;
    const { target, path, text, button, title, view } = steps[at]!;
    return { target, path, text, button, title, view, at, sizes };
  });
  start() { this.#at = 0; }
  stop = () => { this.#at = null; };
  /** Passes the step done with `target`, where the page saw it done. */
  pass(target: TutorialTarget) { if (this.step?.target === target) this.#next(); }
  #next() { this.#at = this.#at! + 1 < steps.length ? this.#at! + 1 : null; }

  /** Called in the workspace's effect scope: passes each step the workspace shows done, and ends with the case. */
  watch() {
    $effect(() => {
      const at = this.#at;
      if (at === null) return;
      if (!this.workspace.session) this.#at = null;
      else if (steps[at]!.done?.(this.workspace)) this.#next();
    });
  }
}
