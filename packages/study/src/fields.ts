import { eventTypes } from 'formats';
import { tick } from 'svelte';
import type { StudyEditor } from './editor.svelte.js';

/** What the button that schedules an event of `type` is marked with. */
export const addEventMark = (type: string) => 'config:' + type;

/** The id of the control that edits the solver file at `key`: the path of the issues at it, joined by dots. */
export const fieldId = (key: string) => 'solver-' + key;
/** The id of what says the issue at `key`. */
export const issueId = (key: string) => fieldId(key) + '-issue';
export const eventKey = (index: number, field: string) => `events.${index}.${field}`;

/** What describes a control: the ids of the issues there are at `keys`. */
export const describing = (study: StudyEditor, ...keys: readonly string[]) =>
  keys.filter(key => study.issueAt(key)).map(issueId).join(' ') || undefined;

/** The key of the control an issue is at. One about several fields of an event is at the first. */
export function fieldAt({ events }: Pick<StudyEditor, 'events'>, path: readonly (string | number)[]): string {
  const [name, index, issue] = path;
  if (name === 'events') {
    const type = eventTypes[events[Number(index)]?.type ?? ''], field = type?.issue === issue ? type?.fields?.[0] : undefined;
    if (field) return eventKey(Number(index), field.key);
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
