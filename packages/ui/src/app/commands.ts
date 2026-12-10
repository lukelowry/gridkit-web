import { targetOf, type ElementRef } from '@gridkit/library';
import { representation } from '../domain/views.js';
import { stateName } from '../library/choices.js';
import { eventActions } from '../simulation/solver-fields.js';
import { faultable, switchable, type EventType, type StateFile } from '@gridkit/library/gridkit';
import type { Command, MenuGroups, Submenu } from '../ui/menu.js';
import { announce } from '../ui/toasts.svelte.js';
import { download, stateDownload } from './downloads.js';
import type { CaseSession } from './session.svelte.js';
import { matchesShortcut, shortcutHint } from './shortcuts.js';
import { isTable, viewLabels, elementViews, type ElementViewName, type Workspace } from './workspace.svelte.js';

/** Add this action to the schedule and open it in the editor. */
function scheduleEvent(workspace: Workspace, ref: ElementRef, type: EventType) {
  const row = workspace.document.get(ref);
  if (!row) return;
  workspace.openSolver(workspace.actionStudy(type, row));
}
/** Adds `type` at `ref` and runs the resulting study, so Solver shows what ran. */
function simulateNow(workspace: Workspace, ref: ElementRef, type: EventType) {
  const row = workspace.document.get(ref);
  if (!row) return;
  const study = workspace.actionStudy(type, row);
  if (workspace.runStudy(study)) void announce('Simulation started.');
}
/** Run the edited schedule immediately or open it for further edits. */
const simulationCommands = (workspace: Workspace, ref: ElementRef, type: 'fault_on' | 'out_of_service'): Command[] => {
  const events = workspace.caseSession.study.events;
  const canAdd = events === undefined || Array.isArray(events);
  return [
    { label: type === 'fault_on' ? 'Simulate fault' : 'Simulate line opening', icon: eventActions[type].icon,
      disabled: !canAdd || !workspace.canRun || workspace.solverInvalid, run: () => simulateNow(workspace, ref, type) },
    { label: 'More…', icon: 'solver', disabled: !canAdd, run: () => scheduleEvent(workspace, ref, type) },
  ];
};

type MenuOrigin = ElementViewName | 'monitor';

/** Element commands share the same property, navigation, and simulation actions as the dialogs. */
function commandsOf(workspace: Workspace, ref: ElementRef, from: MenuOrigin): readonly (readonly Command[])[] {
  const row = workspace.document.get(ref)!;
  const draws: Record<ElementViewName, unknown> = { network: representation(targetOf(row)), model: true, state: row.ref.collection !== 'signals' };
  return [
    faultable(row) ? simulationCommands(workspace, ref, 'fault_on') : switchable(row) ? simulationCommands(workspace, ref, 'out_of_service') : [],
    elementViews.filter(other => other !== from && draws[other]).map(other => ({ label: `Show in ${viewLabels[other]}`, icon: other, run: () => workspace.showInView(other, ref) })),
    [{ label: 'Properties', icon: 'settings', keys: shortcutHint('open'), run: () => workspace.openElement(ref) }],
  ];
}

/** Selects what a menu is about, as a click would, and offers its commands; a menu about nothing offers the view's own. */
export function openMenu(workspace: Workspace, ref: ElementRef | null, at: { x: number; y: number }, from: MenuOrigin, local: readonly Command[] = []) {
  if (!workspace.interactive) return;
  if (from !== 'monitor' && isTable(from)) workspace.choose(ref);
  else workspace.chooseOnCanvas(ref);
  const entry = workspace.lookup(workspace.selected), groups = entry ? commandsOf(workspace, entry, from) : [local];
  if (groups.some(group => group.length)) workspace.menu = { at, label: entry ? `${entry.class} ${entry.label}` : from === 'monitor' ? 'Monitor' : viewLabels[from], groups };
}

/**
 * The open case's menu: `opening` another, the case itself, the state its runs start from, and closing it. While a case is read or
 * closed it offers none, its trigger still holding focus for what asks.
 */
export function caseCommands(workspace: Workspace, opening: readonly Command[]): MenuGroups {
  const disabled = workspace.busy;
  return [
    opening,
    [
      { label: 'Case information', icon: 'info', popup: 'dialog', disabled, run: () => workspace.open({ kind: 'case' }) },
      { label: 'Download case', icon: 'download', disabled, run: workspace.downloadCase },
      { ...stateCommands(workspace.caseSession), disabled },
    ],
    [{ label: 'Close case', icon: 'close', disabled, run: workspace.closeCase }],
  ];
}

/** Saved starting states and the download for the selected state. */
export function stateCommands(session: CaseSession): Submenu {
  const { state: chosen, stem, stateIssues } = session;
  const choose = (state: StateFile): Command =>
    ({ label: stateName(state, stem), checked: state === chosen, run: () => session.chooseState(state) });
  return {
    label: 'State', icon: stateIssues.length ? 'warning' : 'state', ...chosen && { detail: stateName(chosen, stem) },
    description: stateIssues.join('\n') || undefined,
    groups: [
      session.states.map(choose),
      [{ label: 'Download state', icon: 'download', disabled: !chosen, run: () => { if (chosen) void download(stateDownload(chosen), 'State'); } }],
    ],
  };
}

/** Keys that act on the workspace rather than on a control. */
export function shortcutKey(workspace: Workspace, event: KeyboardEvent) {
  if (workspace.view === 'solver') return;
  if (!workspace.caseSession.opened || !workspace.interactive || event.defaultPrevented || event.isComposing || document.querySelector('[popover="auto"]:popover-open')) return;
  const target = event.target;
  if (target instanceof Element && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), dialog, [role="dialog"], [role="separator"]')) return;
  if (!(target instanceof Element) || !target.closest('.view-pane:not([hidden])') || event.repeat) return;
  if (matchesShortcut(event, 'cancel')) {
    if (target instanceof HTMLCanvasElement) return;
    event.preventDefault(); event.stopPropagation();
    workspace.choose(null);
    void workspace.focusView();
  } else if (matchesShortcut(event, 'open') && target instanceof HTMLCanvasElement) {
    event.preventDefault(); event.stopPropagation();
    if (workspace.selected) workspace.openElement(workspace.selected);
  }
}
