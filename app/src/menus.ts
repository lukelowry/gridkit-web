import { elementLabel, type TableName } from 'case';
import { commandFor, eventTypes, withEvent, type ElementRef } from 'formats';
import type { CaseInput } from 'library';
import { shortcutHint, type Command, type MenuGroups, type Submenu } from 'ui';
import { inputLabels, inputName } from './library/choices.js';
import type { CaseSession } from './session.svelte.js';
import type { Workspace } from './workspace.svelte.js';

/** What an element's commands are marked with: the event one runs, or its properties. */
export const elementMark = (command: string) => 'element:' + command;

/** The inputs offered for the case, and the one its next run is given. */
function inputMenu({ inputs }: CaseSession, { download }: Workspace, kind: CaseInput, pick: (kind: CaseInput) => void): Submenu {
  const { file: chosen, files, value, error, issues } = inputs[kind], label = inputLabels[kind];
  const names = (chosen && !files.includes(chosen) ? [...files, chosen] : files).map(file => ({ file, name: inputName(file, inputs.source.stem, kind) }));
  const choices: Command[] = names.map(({ file, name }) => ({
    // A picked file and one beside the case may share a short name: each is then told by what a solver file calls it.
    label: name === 'None' || names.some(other => other.file !== file && other.name === name) ? file.reference : name,
    description: file.reference, checked: file === chosen, run: () => inputs.select(kind, file),
  }));
  // A state is read once something needs it. A partition is read as it is chosen.
  const waiting = kind === 'partition' && !!chosen && !value;
  return {
    label, icon: issues.length ? 'warning' : kind, description: issues.join('\n') || undefined,
    detail: error ? 'Check file' : waiting ? 'Loading…' : choices.find(({ checked }) => checked)?.label ?? 'None',
    groups: [
      [{ label: 'None', checked: !chosen && !error, run: () => inputs.select(kind, null) }, ...choices],
      [
        { label: `Open ${kind}…`, icon: 'open', run: () => pick(kind) },
        { label: `Download ${kind}`, icon: 'download', disabled: !chosen || !!error || waiting,
          run: () => { if (chosen) void download(label, chosen.name, () => chosen.open()); } },
      ],
    ],
  };
}

/** What the side bar offers: the case's inputs, the case, and the app's own commands. `pick` asks for files of a kind. */
export function caseMenu(workspace: Workspace, session: CaseSession, exportable: boolean, pick: (kind: CaseInput) => void): MenuGroups {
  const { dialogs } = workspace;
  return [
    [inputMenu(session, workspace, 'state', pick), inputMenu(session, workspace, 'partition', pick)],
    [
      { label: 'Case information', icon: 'info', popup: 'dialog', run: () => dialogs.open({ kind: 'case' }) },
      { label: 'Download case', icon: 'download', run: session.download },
      { label: 'Close case', icon: 'close', run: workspace.closeCase },
    ],
    [
      { label: 'Export', icon: 'export', popup: 'dialog', disabled: !exportable, run: () => dialogs.open({ kind: 'export' }) },
      { label: 'Tutorials', icon: 'tutorial', popup: 'dialog', run: () => dialogs.open({ kind: 'tutorials' }) },
      { label: 'Settings', icon: 'settings', popup: 'dialog', mark: 'settings', run: () => dialogs.open({ kind: 'preferences' }) },
    ],
  ];
}

/** What an element can run alone, in place of whatever was scheduled: at once, or shown in Config first. */
function eventCommands({ opened, study, blocker, run }: CaseSession, { host }: Workspace, ref: ElementRef): Command[] {
  const row = opened.document.get(ref)!, type = commandFor(row);
  if (!type) return [];
  const next = withEvent(study.value, type, row, 'replace').file, { command, icon } = eventTypes[type]!;
  return [
    { label: command!, icon, disabled: !!blocker(next), mark: elementMark(type), run: () => { run(next); } },
    { label: 'More…', icon: 'solver', run: () => { study.update(next); host.focus('config'); } },
  ];
}

const tableCommands: Readonly<Record<TableName, string>> = { parameters: 'Show parameters', state: 'Show state' };
/** An element's menu: what it runs alone, the tables that list it besides the one it opened `from`, and its properties. */
export function elementMenu(workspace: Workspace, session: CaseSession, ref: ElementRef, from: TableName | null) {
  const { views, opened } = session, row = opened.document.get(ref)!;
  const groups: Command[][] = [
    eventCommands(session, workspace, ref),
    views.listing(ref).filter(table => table !== from).map(table => ({ label: tableCommands[table], icon: table, run: () => {
      views.reveal(table, ref);
      workspace.host.focus('model');
    } })),
    [{ label: 'Properties', icon: 'settings', keys: shortcutHint('open'), mark: elementMark('properties'), run: () => session.open(ref) }],
  ];
  return { label: elementLabel(row), groups };
}

/** What a run made, as its commands name each. */
const kept = { results: 'results', log: 'log', ida: 'IDA diagnostics' } as const;
/** What can be kept of the run shown: what it recorded, its log, IDA's diagnostics where it wrote any, and the solver file it was given, to keep beside the case. */
export function runDownloads({ simulation: { run }, ran }: CaseSession, { download }: Workspace): Command[] {
  if (!run || !ran) return [];
  const partial = run.status.state !== 'completed', saved = ran.solverFile();
  return [
    ...run.downloads.map(({ name, file, blob }): Command => {
      const part = partial && name === 'results', what = kept[name];
      return { label: `Download ${part ? 'partial ' : ''}${what}`, icon: 'download',
        run: () => { void download(what[0]!.toUpperCase() + what.slice(1), part ? 'partial-' + file : file, blob); } };
    }),
    { label: "Download run's solver file", icon: 'download', run: () => { void download('Solver file', saved.file, () => saved.blob); } },
  ];
}
