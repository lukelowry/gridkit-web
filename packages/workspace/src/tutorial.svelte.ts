import { outputIds, studyFormat, targetKey } from 'formats';
import { sampledField } from './domain/signals.js';
import type { IconName } from './icons.js';
import type { RunSession } from './simulation/run.svelte.js';
import type { Host, Workspace } from './workspace.svelte.js';

/** The case a tutorial opens where none is open, by its name in the library. */
export const tutorialCase = 'WECC240';

/**
 * One thing to do, with the control the page marks as `target`, in `view`. It is done once the workspace shows it, as `done`
 * tells; once the page sees it, for `'page'`; or by its button, for `'button'`, on a step that asks only to look or to try.
 */
interface Step {
  readonly target: string;
  readonly view: Workspace['view'];
  /** What to use: the control's name, or the menus that lead to it, in order. */
  readonly path: readonly string[];
  /** What it does, or what to look for. */
  readonly text: string;
  readonly done: ((workspace: Workspace) => boolean) | 'page' | 'button';
}

const shows = (view: Workspace['view']) => (workspace: Workspace) => workspace.view === view;
/** Whether `run` finished, recorded and drew what it recorded. */
const drawn = (run: RunSession | null | undefined): run is RunSession =>
  !!run?.recorded && run.status.state === 'completed' && !!run.plot && !run.plotPending;
const faulted = ({ session }: Workspace) => !!session?.study.events.some(event => event.type === 'fault_on');
/** A run of the solver file, with a fault in it, drawn. */
const ranFault = (workspace: Workspace) =>
  drawn(workspace.session?.simulation.run) && workspace.session!.runSource === null && faulted(workspace);
/** A run of a fault at the bus selected, drawn. */
const faultedHere = ({ session, selected }: Workspace) => {
  const run = session?.simulation.run;
  if (!drawn(run) || selected?.collection !== 'buses') return false;
  const bus = session!.document.number(selected);
  return studyFormat.events(run.study).some(event => event.type === 'fault_on' && event.target === bus);
};
const playing = ({ session }: Workspace) => !!session?.simulation.run?.playhead.playing;

/** The mappings the tutorials make of a run: a property of the buses, and the output it reads. */
const mappings = {
  color: { row: 'buses/color', signal: sampledField(outputIds.angle) },
  elevation: { row: 'buses/elevation', signal: sampledField(outputIds.voltage) },
} as const;
const mapped = (name: keyof typeof mappings) => ({ session }: Workspace) => !!session?.mappings.groups
  .some(group => group.rows.some(row => row.key === mappings[name].row && row.reads.some(read => read.output === mappings[name].signal)));
const plotsAngles = ({ session }: Workspace) => {
  const axes = session?.simulation.run?.trace.axes;
  return !!axes && !axes.x && axes.y?.scope === 'Bus' && axes.y.output === outputIds.angle;
};
const ranges = ({ session }: Workspace) => {
  const run = session?.simulation.run;
  return !!run && run.trace.resolveDisplay(session!.monitor.display).mode === 'range';
};
/** The class the line tutorial shows: lines and transformers. */
const lines = targetKey({ collection: 'devices', class: 'Branch' });

// Tutorials on results start with a fault and a run. Where those are done already, their steps pass at once.
const fault = { target: 'fault', view: 'solver', path: ['Add bus fault'],
  text: 'Faults a bus from 1 s to 1.15 s.', done: faulted } as const satisfies Step;
// A run that fails or is stopped leaves this step open.
const run = { target: 'run', view: 'solver', path: ['Run simulation'],
  text: 'Runs the simulation and plots the voltage magnitude (Vm) of every bus.', done: ranFault } as const satisfies Step;

/** The tutorials, in the order to take them. Each ends on a result to look at. */
const tutorials = [
  { id: 'fault', title: 'Simulate a fault', icon: 'fault', summary: 'Add a bus fault, run the simulation and read the voltage plot.', steps: [
    { target: 'solver', view: 'solver', path: ['Solver'], text: 'Sets up and runs simulations.', done: shows('solver') },
    fault,
    run,
    { target: 'plot', view: 'solver', path: ['Vm'], text: 'Voltages dip during the fault, oscillate after it clears, then settle.', done: 'button' },
  ] },
  { id: 'map', title: 'Map the results', icon: 'mapping', summary: 'Color and raise buses by their results, then play them back.', steps: [
    fault,
    run,
    { target: 'network', view: 'network', path: ['Network'], text: 'Shows the buses colored by voltage magnitude.', done: shows('network') },
    { target: 'color', view: 'network', path: ['Mappings', 'Color', 'Va'], text: 'Colors buses by voltage angle.', done: mapped('color') },
    { target: 'tilt', view: 'network', path: ['Network options', 'Projection', 'Tilt'], text: 'Tilts the map to show height.', done: 'page' },
    { target: 'elevation', view: 'network', path: ['Mappings', 'Elevation', 'Vm'], text: 'Raises buses by voltage magnitude.', done: mapped('elevation') },
    { target: 'play', view: 'network', path: ['Play'], text: 'Plays the results on the map.', done: playing },
    { target: 'seek', view: 'network', path: ['Simulation time'], text: 'Drag to move through the simulation.', done: 'button' },
  ] },
  { id: 'signals', title: 'Plot other signals', icon: 'plot', summary: 'Plot bus voltage angles, then their range and mean.', steps: [
    fault,
    run,
    { target: 'signal', view: 'solver', path: ['Vm', 'Bus', 'Va'], text: 'Plots the voltage angle of every bus.', done: plotsAngles },
    { target: 'range', view: 'solver', path: ['Monitor options', 'Show range and mean'], text: 'Plots the range of all buses as a band and their mean as a line.', done: ranges },
    { target: 'plot', view: 'solver', path: ['Va'], text: 'Angles jump during the fault, then oscillate and settle.', done: 'button' },
  ] },
  { id: 'bus', title: 'Fault a bus from the map', icon: 'pointer', summary: 'Select a bus on the map and simulate a fault there.', steps: [
    { target: 'network', view: 'network', path: ['Network'], text: 'Shows the buses and lines of the case.', done: shows('network') },
    // No control does this step, so nothing is lit and the whole map shows.
    { target: 'bus', view: 'network', path: ['Bus'], text: 'Click a bus on the map to select it.', done: ({ selected }) => selected?.collection === 'buses' },
    { target: 'quick', view: 'network', path: ['Simulate fault'], text: 'Right-click the bus to fault it and run the simulation.', done: faultedHere },
    { target: 'play', view: 'network', path: ['Play'], text: 'Plays the results on the map.', done: playing },
  ] },
  { id: 'line', title: 'Inspect a line', icon: 'model', summary: 'Find a line in the tables and open its properties.', steps: [
    { target: 'model', view: 'model', path: ['Model'], text: 'Lists every element of the case with its parameters.', done: shows('model') },
    { target: 'classes', view: 'model', path: ['Filter by class', 'Branch'], text: 'Shows only lines and transformers.', done: ({ tableClass }) => tableClass === lines },
    { target: 'state', view: 'state', path: ['State'], text: 'Shows the currents, tap and status of each line.', done: shows('state') },
    { target: 'properties', view: 'state', path: ['Properties'], text: 'Right-click a line to open its connections, parameters and state.',
      done: ({ dialogs }) => dialogs.showing('element') },
  ] },
] as const satisfies readonly { id: string; title: string; icon: IconName; summary: string; steps: readonly Step[] }[];

/** A tutorial: its name, the icon it is listed with, what it shows how to do, and its steps in order. */
export type Tutorial = (typeof tutorials)[number];
export type TutorialId = Tutorial['id'];
/** The controls the tutorials point at, by the names the page marks them with. */
export type TutorialTarget = Tutorial['steps'][number]['target'];

/** The tutorials' name for mapping `row`, a property of a mark, or for mapping it to `signal`. */
export function mappingTarget(row: string, signal?: string): TutorialTarget | undefined {
  for (const [name, mapping] of Object.entries(mappings))
    if (mapping.row === row && (signal === undefined || mapping.signal === signal)) return name as keyof typeof mappings;
  return undefined;
}
/** The tutorials' name for the choice of the class `key` in a table. */
export const classTarget = (key: string): TutorialTarget | undefined => key === lines ? 'classes' : undefined;

/** Where the browser keeps the tutorials it has finished, by id. */
const completedKey = 'gridkit.tutorials';
function stored(storage: Host['storage']): ReadonlySet<TutorialId> {
  try {
    const ids: unknown = JSON.parse(storage.getItem(completedKey) ?? '[]');
    return new Set(Array.isArray(ids) ? ids.filter((id): id is TutorialId => tutorials.some(tutorial => tutorial.id === id)) : []);
  } catch { return new Set(); }
}

/** The tutorials: the one running and its step to do, the one just finished, and those this browser has finished. */
export class Tutorials {
  /** Every tutorial, in the order to take them. */
  readonly list: readonly Tutorial[] = tutorials;
  #running = $state.raw<{ readonly tutorial: Tutorial; readonly at: number } | null>(null);
  #finished = $state.raw<Tutorial | null>(null);
  #completed = $state.raw<ReadonlySet<TutorialId>>(new Set());
  readonly #workspace: Workspace;
  readonly #storage: Host['storage'];

  constructor(workspace: Workspace, storage: Host['storage']) {
    this.#workspace = workspace; this.#storage = storage;
    this.#completed = stored(storage);
  }

  /** The tutorials finished in this browser. */
  get completed() { return this.#completed; }
  /** The tutorial running, its step to do and where that comes, and the label of the button that passes it, on a step with one. */
  readonly current = $derived.by(() => {
    if (!this.#running) return null;
    const { tutorial, at } = this.#running, step: Tutorial['steps'][number] = tutorial.steps[at]!;
    const button = step.done !== 'button' ? undefined : at + 1 < tutorial.steps.length ? 'Next' : 'Done';
    return { kind: 'step', tutorial, at, step, button } as const;
  });
  /** The tutorial just finished, and the next not yet finished after it: shown until another starts or it is put away. */
  readonly finished = $derived.by(() => {
    const tutorial = this.#finished, completed = this.#completed;
    if (!tutorial) return null;
    const at = this.list.indexOf(tutorial), after = [...this.list.slice(at + 1), ...this.list.slice(0, at)];
    return { kind: 'finished', tutorial, next: after.find(other => !completed.has(other.id)) ?? null } as const;
  });

  start(id: TutorialId) {
    this.#finished = null;
    this.#running = { tutorial: this.list.find(tutorial => tutorial.id === id)!, at: 0 };
  }
  /** Ends the tutorial running, or puts away the one just finished. */
  stop = () => { this.#running = null; this.#finished = null; };
  /** Passes the step done with `target`, as the page sees it done or its button is pressed. */
  pass(target: TutorialTarget) { if (this.current?.step.target === target) this.#next(); }
  #next() {
    const { tutorial, at } = this.#running!;
    if (at + 1 < tutorial.steps.length) { this.#running = { tutorial, at: at + 1 }; return; }
    this.#running = null;
    this.#finished = tutorial;
    this.#completed = new Set([...this.#completed, tutorial.id]);
    // Where storage is refused, the tutorial stays finished while the page is open.
    try { this.#storage.setItem(completedKey, JSON.stringify([...this.#completed])); } catch { /* kept in the page */ }
  }

  /** Called in the workspace's effect scope: passes each step the workspace shows done, and ends with the case. */
  watch() {
    $effect(() => {
      if (!this.#workspace.session) { this.stop(); return; }
      const done = this.current?.step.done;
      if (typeof done === 'function' && done(this.#workspace)) this.#next();
    });
  }
}
