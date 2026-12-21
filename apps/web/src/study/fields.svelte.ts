import { tick } from 'svelte';
import type { CaseSession, Command, Workspace } from 'workspace';

type Study = CaseSession['study'];
/** The dock's panels that edit the solver file. */
type SolverPanel = 'events' | 'monitors';

/** What the dock's Events and Monitors each offer of the solver file they edit. */
export const solverCommands = (workspace: Workspace, session: CaseSession): Command[] => [
  { label: 'Download solver file', icon: 'download', run: () => { void workspace.download(session.solverDownload, 'Solver file'); } },
  { label: 'Reset solver settings', icon: 'undo', run: () => session.study.reset() },
];

/** The id of the control that edits the solver file at `key`: the path of the issues at it, joined by dots. */
export const fieldId = (key: string) => 'solver-' + key;
/** The id of what says the issue at `key`. */
export const issueId = (key: string) => fieldId(key) + '-issue';
export const numberOf = (value: unknown) => typeof value === 'number' ? value : undefined;

/** The solver file's issues, by the control each is at. */
export function fieldIssues(study: Study) {
  const issues = $derived(new Map(study.issues.map(issue => [issue.path.join('.'), issue.message])));
  return {
    has: (key: string) => issues.has(key),
    /** What the issue at `key` says. */
    at: (key: string) => issues.get(key) ?? '',
    /** What describes the control at `key`: the id of what says its issue, where it has one. */
    describes: (key: string) => issues.has(key) ? issueId(key) : undefined,
  };
}

/** The panel and the control an issue at `path` shows at. An event's issue may be at one of its action's fields. */
export function fieldAt(study: Study, path: readonly (string | number)[]): { panel: SolverPanel; key: string } {
  const { fields, schedule } = study.format, [name, index, issue] = path;
  if (name === 'events') {
    const type = study.events[Number(index)]?.type;
    const field = typeof type === 'string' ? schedule.actions[type]?.fields?.find(field => field.issue === issue) : undefined;
    return { panel: 'events', key: field ? `events.${index}.${field.key}` : path.join('.') };
  }
  const monitors = fields.some(field => field.key === name && field.group === 'Monitors');
  return { panel: monitors ? 'monitors' : 'events', key: path.join('.') };
}

/** Moves focus to the control at `key` once it shows, in view within what scrolls it. */
export async function focusField(key: string) {
  await tick();
  const target = document.getElementById(fieldId(key));
  target?.focus();
  target?.scrollIntoView({ block: 'nearest' });
}
