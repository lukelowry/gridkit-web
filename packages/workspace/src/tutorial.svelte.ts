import { outputIds, studyFormat, targetKey } from 'formats';
import { sampledField } from './domain/signals.js';
import type { IconName } from './icons.js';
import type { RunSession } from './simulation/run.svelte.js';
import type { Host, Workspace } from './workspace.svelte.js';

/** The case a tutorial opens where none is open, by its name in the library. */
export const tutorialCase = 'WECC240';

/**
 * One thing to do, with the control the page marks as `target`. It is done once the workspace shows it, as `done` tells; once
 * the page sees it, for `'page'`; or by its button, for `'button'`, on a step that asks only to look or to try.
 */
interface Step {
  readonly target: string;
  /** The view its control is in. The header's and the dock's are in every view. */
  readonly view?: Workspace['view'];
  /** What to use: the control's name after what leads to it, in order: its menus, or the Dock button and the control's tab. */
  readonly path: readonly string[];
  /** A gesture or observation that the path alone doesn't convey. */
  readonly text?: string;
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
/** The signals the tutorials plot of a run against time: outputs of its buses. */
const signals = { voltages: outputIds.voltage, angles: outputIds.angle } as const;
const plots = (name: keyof typeof signals) => ({ session }: Workspace) => {
  const axes = session?.simulation.run?.trace.axes;
  return !!axes && !axes.x && axes.y?.scope === 'Bus' && axes.y.output === signals[name];
};
const ranges = ({ session }: Workspace) => {
  const run = session?.simulation.run;
  return !!run && run.trace.resolveDisplay(session!.monitor.display).mode === 'range';
};
/** The class the line tutorial shows: lines and transformers. */
const lines = targetKey({ collection: 'devices', class: 'Branch' });

// Tutorials on results start with a fault and a run. Where those are done already, their steps pass at once.
const fault = { target: 'fault', path: ['Dock', 'Events', 'Add bus fault'],
  text: '1.00 to 1.15 s', done: faulted } as const satisfies Step;
// A run that fails or is stopped leaves this step open.
const run = { target: 'run', path: ['Run simulation'],
  text: 'Plot bus voltages (Vm).', done: ranFault } as const satisfies Step;

/** The tutorials, in the order to take them. Each ends on a result to look at. */
const tutorials = [
  { id: 'fault', title: 'Simulate a fault', icon: 'fault', summary: 'Bus fault and voltage response', steps: [
    fault,
    run,
    // A run plots what the run before it did: voltages at first, so this step passes at once unless another signal was chosen.
    { target: 'voltages', path: ['Dock', 'Results', 'Plot signal', 'Bus', 'Vm'], text: 'Bus voltage magnitude', done: plots('voltages') },
    { target: 'plot', path: ['Dock', 'Results', 'Vm'], text: 'Look for the voltage dip during the fault.', done: 'button' },
  ] },
  { id: 'map', title: 'Map the results', icon: 'mapping', summary: 'Color, elevation and playback', steps: [
    fault,
    run,
    { target: 'network', view: 'network', path: ['Network'], done: shows('network') },
    { target: 'color', view: 'network', path: ['Dock', 'Mappings', 'Add new mapping', 'Color', 'Va'], text: 'Voltage angle', done: mapped('color') },
    { target: 'tilt', view: 'network', path: ['Network options', 'Projection', 'Tilt'], done: 'page' },
    { target: 'elevation', view: 'network', path: ['Dock', 'Mappings', 'Add new mapping', 'Elevation', 'Vm'], text: 'Voltage magnitude', done: mapped('elevation') },
    { target: 'play', view: 'network', path: ['Dock', 'Results', 'Play'], done: playing },
    { target: 'seek', view: 'network', path: ['Dock', 'Results', 'Simulation time'], text: 'Drag to scrub.', done: 'button' },
  ] },
  { id: 'signals', title: 'Plot other signals', icon: 'plot', summary: 'Voltage angles, range and mean', steps: [
    fault,
    run,
    { target: 'angles', path: ['Dock', 'Results', 'Plot signal', 'Bus', 'Va'], text: 'Bus voltage angle', done: plots('angles') },
    { target: 'range', path: ['Dock', 'Results', 'Results options', 'Show range and mean'], text: 'The band shows the range. The line shows the mean.', done: ranges },
    { target: 'plot', path: ['Dock', 'Results', 'Va'], text: 'Check the angle swing after the fault.', done: 'button' },
  ] },
  { id: 'bus', title: 'Fault a bus from the map', icon: 'pointer', summary: 'Fault at a selected bus', steps: [
    { target: 'network', view: 'network', path: ['Network'], done: shows('network') },
    // No control does this step, so nothing is lit and the whole map shows.
    { target: 'bus', view: 'network', path: ['Bus'], text: 'Select a bus on the map.', done: ({ selected }) => selected?.collection === 'buses' },
    { target: 'quick', view: 'network', path: ['Simulate fault'], text: 'Right-click the selected bus.', done: faultedHere },
    { target: 'play', view: 'network', path: ['Dock', 'Results', 'Play'], done: playing },
  ] },
  { id: 'line', title: 'Inspect a line', icon: 'model', summary: 'Line parameters and state', steps: [
    { target: 'model', view: 'model', path: ['Model'], done: shows('model') },
    { target: 'classes', view: 'model', path: ['Filter by class', 'Branch'], text: 'Lines and transformers', done: ({ tableClass }) => tableClass === lines },
    { target: 'state', view: 'model', path: ['State'], text: 'Current, tap and status', done: ({ view, tableName }) => view === 'model' && tableName === 'state' },
    { target: 'properties', view: 'model', path: ['Properties'], text: 'Right-click a line.',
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
/** The tutorials' names for the plot's menu of the signals of `scope`, or for the choice of `output` in it. */
export const signalTargets = (scope: string, output?: string): readonly TutorialTarget[] => scope !== 'Bus' ? []
  : (Object.keys(signals) as (keyof typeof signals)[]).filter(name => output === undefined || signals[name] === output);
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
