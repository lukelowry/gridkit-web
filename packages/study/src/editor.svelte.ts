import type { OpenCase } from 'case';
import {
  checkEvents, editEvent, eventsError, eventsOf, eventTypes, freezeJson, settingsIssues, withEvent,
  type ElementRecord, type EventEdit, type SolverFile, type StudyIssue,
} from 'formats';

/** The solver file the next run is given. Each edit makes another, so the one a run was given never changes. */
export class StudyEditor {
  #value = $state.raw<SolverFile>({});
  readonly events = $derived(eventsOf(this.#value));
  /** Why its events cannot be read at all. */
  readonly eventsIssue = $derived(eventsError(this.#value));
  readonly #check = $derived.by(() => checkEvents(this.#value, this.opened.document));
  /** What GridKit cannot read of it: its settings, then its events. */
  readonly issues = $derived.by((): readonly StudyIssue[] => [...settingsIssues(this.#value), ...this.#check.issues]);
  readonly #messages = $derived(new Map(this.issues.map(({ path, message }) => [path.join('.'), message])));

  constructor(readonly opened: OpenCase, file: SolverFile) { this.update(file); }

  get value(): Readonly<SolverFile> { return this.#value; }
  /** Takes a copy of `file` in place of the one held. */
  update(file: SolverFile) { this.#value = freezeJson($state.snapshot(file)); }
  #edit(change: EventEdit) { this.#value = freezeJson(editEvent(this.#value, change)); }

  /** What is wrong at `key`, the path of an issue joined by dots. */
  issueAt(key: string) { return this.#messages.get(key) ?? ''; }

  /** Sets `key` of the file, or of the event at `index`. No value removes it. */
  setField(key: string, value: number | string | null | undefined, index?: number) {
    if (index !== undefined) return this.#edit({ kind: 'field', key, value, index });
    const next = { ...this.#value };
    if (value == null || value === '') delete next[key];
    else next[key] = value;
    this.#value = freezeJson(next);
  }

  /** The element the event at `index` acts on, where the case has it. */
  target(index: number): ElementRecord | undefined {
    const id = this.#check.selected[index];
    return id === undefined ? undefined : this.opened.document.get(id);
  }
  /** The first element an event of `type` can act on. */
  #first(type: string): ElementRecord | undefined {
    const { document } = this.opened, { of } = eventTypes[type]!.on, [index] = [...document.indices(of, 0, 1)];
    return index === undefined ? undefined : document.rowAt(of.collection, index);
  }
  canAdd(type: string) { return !this.eventsIssue && !!this.#first(type); }
  /** Schedules an event of `type`, with the event that ends it, and answers where it is. */
  addEvent(type: string) {
    const row = this.canAdd(type) ? this.#first(type) : undefined;
    if (!row) return;
    const { file, index } = withEvent(this.#value, type, row, 'insert');
    this.#value = freezeJson(file);
    return index;
  }
  removeEvent(index: number) { this.#edit({ kind: 'remove', index }); }
  sortEvents() { this.#edit({ kind: 'sort' }); }
  setTarget(index: number, id: string) {
    const row = this.opened.document.get(id);
    if (row) this.#edit({ kind: 'target', index, row });
  }
  /** Makes the event at `index` one of `type`, at the same element where it can act on it. */
  setType(index: number, type: string) {
    const kept = eventTypes[this.events[index]?.type ?? '']?.on === eventTypes[type]!.on ? this.target(index) : undefined;
    this.#edit({ kind: 'type', index, type, row: kept ?? this.#first(type) });
  }
}
