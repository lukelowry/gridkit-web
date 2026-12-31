import { sampledField } from 'case';
import { outputIds, targetKey } from 'formats';
import { mappingMark } from 'mapping';
import { plotMark } from 'monitor';
import type { RunSession } from 'run';
import { addEventMark } from 'study';
import { classMark } from 'table';
import type { IconName } from 'ui';
import { elementMark } from '../menus.js';
import type { CaseSession } from '../session.svelte.js';
import type { Workspace } from '../workspace.svelte.js';

/** One thing to do. It is done when the page shows it, or where nothing would, when its button is pressed. */
export interface Step {
  /** The controls that lead to it, by what each is marked with. Without any the whole network shows. */
  readonly marks: readonly string[];
  /** What to use: the control's name after what leads to it, its menus, or the Dock button and the control's tab. */
  readonly path: readonly string[];
  /** A gesture or observation that the path alone does not convey. */
  readonly text?: string;
  /** The text where a finger does it. */
  readonly touch?: string;
  readonly done: ((session: CaseSession, workspace: Workspace) => boolean) | 'button';
}
/** Steps in order. Each tutorial ends on a result to look at. */
export interface Tutorial {
  readonly id: string;
  readonly title: string;
  readonly icon: IconName;
  readonly summary: string;
  readonly steps: readonly Step[];
}

const dock = (tab: 'config' | 'results' | 'mappings' | 'model', ...marks: string[]) => ['dock', 'dock:' + tab, ...marks];

/** Whether `run` finished and what it recorded is plotted. */
const plotted = ({ monitor }: CaseSession, run: RunSession | null): run is RunSession =>
  !!run?.recorded && run.status.state === 'completed' && !!monitor.plot && !monitor.pending;
const faulted = ({ study }: CaseSession) => study.events.some(({ type }) => type === 'fault_on');
/** A fault at the bus selected was run, and is plotted. */
function faultedHere(session: CaseSession) {
  const { opened: { document }, ran, simulation: { run }, views: { selected } } = session;
  if (!plotted(session, run) || selected?.collection !== 'buses') return false;
  return !!ran?.events.some(({ type, target }) => type === 'fault_on' && target === document.number(selected));
}

/** Maps a property of the buses to an output of theirs. */
const map = (property: 'color' | 'elevation', output: string, path: readonly string[], text: string): Step => {
  const row = 'buses/' + property, signal = sampledField(output);
  return { marks: dock('mappings', mappingMark(row), mappingMark(row, signal)), path: ['Dock', 'Mappings', ...path, output], text,
    done: ({ network }) => network.groups.some(({ rows }) => rows.some(({ key, reads }) => key === row && reads.some(read => read.output === signal))) };
};
/** Plots an output of the buses against time. */
const plot = (output: string, text: string): Step => ({
  marks: dock('results', plotMark('y'), plotMark('y', 'Bus'), plotMark('y', 'Bus', output)), path: ['Dock', 'Results', 'Y', 'Bus', output], text,
  done: ({ monitor: { plot } }) => !!plot && !plot.x && plot.y?.scope === 'Bus' && plot.y.output === output,
});
const look = (output: string, text: string): Step => ({ marks: dock('results', 'results:plot'), path: ['Dock', 'Results', output], text, done: 'button' });

// Tutorials on results start with a fault and a run. Where those are done already, their steps pass at once.
const fault: Step = { marks: dock('config', addEventMark('fault_on')), path: ['Dock', 'Config', 'Add bus fault'], text: '1.00 to 1.15 s', done: faulted };
// A run that fails or is stopped leaves this step open.
const run: Step = { marks: dock('config', 'run', 'results:running'), path: ['Dock', 'Config', 'Run'], text: 'Plot bus voltages (Vm).',
  done: session => plotted(session, session.simulation.run) && !session.ran?.changed && faulted(session) };
const play: Step = { marks: dock('results', 'results:play'), path: ['Dock', 'Results', 'Play'],
  done: ({ simulation }) => !!simulation.run?.clock.playing };

/** Lines and transformers. */
const branches = targetKey({ collection: 'devices', class: 'Branch' });

/** The tutorials, in the order to take them. */
export const tutorials: readonly Tutorial[] = [
  { id: 'fault', title: 'Simulate a fault', icon: 'fault', summary: 'Bus fault and voltage response', steps: [
    fault,
    run,
    // A run plots what the run before it did: voltages at first, so this step passes at once unless another signal was chosen.
    plot(outputIds.voltage, 'Bus voltage magnitude'),
    look(outputIds.voltage, 'Look for the voltage dip during the fault.'),
  ] },
  { id: 'map', title: 'Map the results', icon: 'mapping', summary: 'Color, elevation and playback', steps: [
    fault,
    run,
    map('color', outputIds.angle, ['Color', 'Signal'], 'Voltage angle'),
    { marks: ['settings'], path: ['Case menu', 'Settings', 'Network', 'Projection', 'Tilt'],
      done: (_, { preferences }) => preferences.value.defaultProjection === 'tilt' },
    map('elevation', outputIds.voltage, ['Add new mapping', 'Elevation'], 'Voltage magnitude'),
    play,
    { marks: dock('results', 'results:seek'), path: ['Dock', 'Results', 'Simulation time'], text: 'Drag to scrub.', done: 'button' },
  ] },
  { id: 'signals', title: 'Plot other signals', icon: 'plot', summary: 'Voltage angles, range and mean', steps: [
    fault,
    run,
    plot(outputIds.angle, 'Bus voltage angle'),
    { marks: dock('results', 'results:options', 'results:range'), path: ['Dock', 'Results', 'Results options', 'Show range and mean'],
      text: 'The band shows the range. The line shows the mean.', done: ({ monitor, simulation }) => !!simulation.run && monitor.display.grouped },
    look(outputIds.angle, 'Check the angle swing after the fault.'),
  ] },
  { id: 'bus', title: 'Fault a bus from the map', icon: 'pointer', summary: 'Fault at a selected bus', steps: [
    // No control does this step, so nothing is lit and the whole map shows.
    { marks: [], path: ['Bus'], text: 'Select a bus on the map.', done: ({ views }) => views.selected?.collection === 'buses' },
    { marks: [elementMark('fault_on')], path: ['Simulate fault'], text: 'Right-click the selected bus.', touch: 'Hold a finger on the selected bus.', done: faultedHere },
    play,
  ] },
  { id: 'line', title: 'Inspect a line', icon: 'parameters', summary: 'Line parameters and state', steps: [
    { marks: dock('model'), path: ['Dock', 'Model'], done: ({ tables }) => tables.shown },
    { marks: dock('model', classMark(), classMark(branches)), path: ['Dock', 'Model', 'Filter by class', 'Branch'], text: 'Lines and transformers',
      done: ({ views }) => views.tableClass === branches },
    { marks: dock('model', 'table:state'), path: ['Dock', 'Model', 'State'], text: 'Current, tap and status', done: ({ tables, views }) => tables.shown && views.table === 'state' },
    { marks: [elementMark('properties')], path: ['Properties'], text: 'Right-click a line.', touch: 'Hold a finger on a line.', done: (_, { dialogs }) => dialogs.showing('element') },
  ] },
];
