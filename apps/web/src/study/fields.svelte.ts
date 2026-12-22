import { tick } from 'svelte';
import type { CaseSession } from 'workspace';

type Study = CaseSession['study'];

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

/** An event issue can refer to a pair of fields. Focus the first one. */
export function fieldAt(study: Study, path: readonly (string | number)[]): string {
  const [name, index, issue] = path;
  if (name === 'events') {
    const type = study.events[Number(index)]?.type;
    const field = typeof type === 'string' && study.format.schedule.actions[type]?.fields?.find(field => field.issue === issue);
    if (field) return `events.${index}.${field.key}`;
  }
  return path.join('.');
}

/** Moves focus to the control at `key` once it shows, in view within what scrolls it. */
export async function focusField(key: string) {
  await tick();
  const target = document.getElementById(fieldId(key));
  target?.focus();
  target?.scrollIntoView({ block: 'nearest' });
}
