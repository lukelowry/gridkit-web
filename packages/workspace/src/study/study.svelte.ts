import { freezeJson, record, type SolverApplication, type SolverFile } from 'solver';
import type { OpenCase } from '../case/open-case.js';
import type { StudyCheck } from '../case/protocol.js';
import { errorMessage } from '../errors.js';
import type { Notices } from '../notices.svelte.js';

/** The accepted solver file, its draft text and the engine's assessment of that exact file. */
export class Study {
  #original: SolverFile;
  #value = $state.raw<SolverFile>({});
  #importing: AbortController | undefined;

  constructor(readonly application: SolverApplication, private readonly opened: () => OpenCase | null, private readonly notices: Notices,
    private readonly bind: (study: SolverFile, inspectState: boolean) => void) {
    this.#value = this.#original = freezeJson(application.defaultStudy());
  }

  get events(): unknown[] {
    const events = this.#value[this.application.schedule];
    return Array.isArray(events) ? events : [];
  }

  get value(): Readonly<SolverFile> { return this.#value; }

  open(study: SolverFile) {
    this.cancelImport();
    this.#original = freezeJson(study);
    this.#accept(this.#original, false);
  }

  cancelImport() { this.#importing?.abort(); }

  #accept(study: SolverFile, inspectState = true) {
    this.#value = freezeJson(study);
    this.#typed = null;
    this.bind(this.#value, inspectState);
  }

  /** Called in the session's effect scope, so changing case or models cancels an obsolete check. */
  watch() {
    $effect(() => {
      const request = this.#check;
      if (!request.opened) return;
      const abort = new AbortController();
      request.opened.ask('study', { study: request.study }, abort.signal).then(result => {
        if (!abort.signal.aborted) this.#checked = { request, result };
      }, (error: unknown) => {
        if (!abort.signal.aborted) this.#checked = { request, result: { selected: [], issues: [
          { path: [], message: errorMessage(error, 'Could not validate solver settings.') },
        ] } };
      });
      return () => abort.abort();
    });
  }

  update(study: SolverFile, inspectState = true) {
    if (!this.jsonError) this.#accept($state.snapshot(study), inspectState);
  }
  /** Copy the edited object and its parents. All other values are already frozen. */
  #edit(index: number | undefined, change: (target: Record<string, unknown>) => void) {
    if (this.jsonError) return;
    const next = { ...this.#value };
    if (index === undefined) change(next);
    else {
      const schedule = this.events;
      const event = record(schedule[index]);
      if (!event) return;
      const events = schedule.slice(), edited = { ...event };
      change(edited);
      events[index] = edited;
      next[this.application.schedule] = events;
    }
    this.#accept(next);
  }

  setField(key: string, value: number | string | null | undefined, index?: number) {
    this.#edit(index, target => {
      if (value == null || value === '') delete target[key];
      else target[key] = value;
    });
  }
  addEvent(type: string) {
    const { actions, actionTime, withEvent, editableEvent } = this.application;
    const key = this.check?.[actions[type]!.target];
    const row = key && this.opened()?.document.get(key);
    if (!row || this.jsonError) return;
    const time = actionTime(this.#value), next = withEvent(this.#value, type, row);
    this.#accept(next);
    return this.events.findLastIndex(event => editableEvent(event) && event.type === type && event.time === time);
  }
  removeEvent(index: number) {
    const events = this.events;
    if (this.jsonError || !Array.isArray(events) || index < 0 || index >= events.length) return;
    this.#accept({ ...this.#value, [this.application.schedule]: events.filter((_, i) => i !== index) });
  }
  sortEvents() {
    const events = this.events;
    if (this.jsonError || !Array.isArray(events) || !events.every(this.application.editableEvent)) return;
    this.#accept({ ...this.#value, [this.application.schedule]: [...events].sort((a, b) => a.time - b.time) });
  }
  chooseEventElement(index: number, id: string) {
    const row = this.opened()?.document.get(id);
    if (!row) return;
    if (row.ref.collection === 'buses') this.setField(this.application.targetKeys.bus, Number(row.value.number), index);
    else this.setField(this.application.targetKeys.branch, String(row.value.id), index);
  }
  changeEventType(index: number, oldType: string, type: string) {
    this.#edit(index, event => {
      const { actions, eventFor } = this.application;
      const target = actions[type]!.target;
      const key = (target === actions[oldType]!.target ? this.check?.selected[index] : undefined)
        ?? this.check?.[target];
      const changed = eventFor(type, 0, key ? this.opened()?.document.get(key) : undefined);
      for (const name of Object.keys(eventFor(oldType, 0))) if (!(name in changed)) delete event[name];
      for (const [name, value] of Object.entries(changed)) if (name !== 'time') event[name] = value;
    });
  }
  /** Reads a solver file into Solver: its study is also what Reset restores. */
  async importFile(file: File) {
    this.cancelImport();
    const importing = this.#importing = new AbortController(), opened = this.opened(), { notices } = this;
    try {
      if (file.size > 1 << 20) throw new Error('A solver file must be smaller than 1 MiB.');
      const study = this.application.parseSolverFile(await file.text());
      if (importing.signal.aborted || opened !== this.opened()) return;
      this.#original = freezeJson(study);
      this.#accept(this.#original);
      notices.clear('solver-settings'); void notices.announce('Solver file imported.');
    } catch (cause) {
      if (!importing.signal.aborted && opened === this.opened()) notices.notify(errorMessage(cause), { key: 'solver-settings' });
    }
  }
  /** Restores the study the case opened with, or the solver file imported since. */
  reset() {
    this.cancelImport();
    this.#accept(this.#original);
    this.notices.clear('solver-settings'); void this.notices.announce('Solver settings reset.');
  }
  // The study as the engine last checked it, and what it found.
  readonly #check = $derived.by(() => ({ opened: this.opened(), study: this.#value }));
  #checked = $state.raw<{ request: { opened: OpenCase | null; study: SolverFile }; result: StudyCheck }>();
  /** What the engine finds of the study as it stands: its issues by path, and the elements its events name. Undefined until read. */
  get check() { const checked = this.#checked; return checked?.request === this.#check ? checked.result : undefined; }

  /** Keep typed formatting and invalid drafts separate from the last accepted study. */
  #typed = $state.raw<{ text: string; error: string } | null>(null);

  get json() { return this.#typed?.text ?? JSON.stringify(this.#value, null, 2); }
  get jsonError() { return this.#typed?.error ?? ''; }
  get eventScheduleError() {
    const { schedule, actions } = this.application;
    return !Object.keys(actions).length || Array.isArray(this.#value[schedule])
      ? '' : `Set "${schedule}" to an array in Solver JSON. Use [] for no events.`;
  }
  set json(text: string) {
    try {
      this.#accept(this.application.parseSolverFile(text));
      this.#typed = { text, error: '' };
    } catch (error) {
      this.#typed = { text, error: error instanceof SyntaxError
        ? 'Enter valid JSON. Check quotes, commas, and braces.' : errorMessage(error) };
    }
  }
  format() {
    if (!this.jsonError) this.#typed = null;
  }
}
