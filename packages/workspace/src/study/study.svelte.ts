import { freezeJson, parseSolverFile, studyFormat, type EventEdit, type SolverFile } from 'solver';
import type { OpenCase } from '../case/open.svelte.js';
import type { ScheduleCheck } from '../case/protocol.js';
import { errorMessage } from '../errors.js';
import type { Notices } from '../notices.svelte.js';

/** The accepted solver file, its draft text and the engine's assessment of that exact file. */
export class StudyEditor {
  #original: SolverFile;
  #value = $state.raw<SolverFile>({});
  #importing: AbortController | undefined;

  readonly format = studyFormat;
  constructor(private readonly opened: () => OpenCase | null, private readonly notices: Notices,
    private readonly bind: (study: SolverFile, inspectState: boolean) => void) {
    this.#value = this.#original = freezeJson(studyFormat.create());
  }

  readonly events = $derived.by(() => {
    const opened = this.opened();
    return opened ? this.format.events(this.#value) : [];
  });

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

  /** Called in the session's effect scope, so changing the case or study cancels an obsolete check. */
  watch() {
    $effect(() => {
      const request = this.#check;
      if (!request.opened) return;
      const abort = new AbortController();
      request.opened.ask('schedule', { study: request.study }, abort.signal).then(result => {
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
  #edit(change: EventEdit) {
    if (!this.jsonError) this.#accept(this.format.schedule.edit(this.#value, change));
  }

  setField(key: string, value: number | string | null | undefined, index?: number) {
    if (index !== undefined) return this.#edit({ kind: 'field', key, value, index });
    if (this.jsonError) return;
    const next = { ...this.#value };
    if (value == null || value === '') delete next[key];
    else next[key] = value;
    this.#accept(next);
  }
  addEvent(type: string) {
    const { schedule } = this.format;
    const key = this.check?.[schedule.actions[type]!.target];
    const row = key && this.opened()?.document.get(key);
    if (!row || this.jsonError) return;
    const { file, index } = schedule.add(this.#value, type, row, 'insert');
    this.#accept(file);
    return index;
  }
  removeEvent(index: number) { this.#edit({ kind: 'remove', index }); }
  sortEvents() { this.#edit({ kind: 'sort' }); }
  chooseEventElement(index: number, id: string) {
    const row = this.opened()?.document.get(id);
    if (row) this.#edit({ kind: 'target', index, row });
  }
  changeEventType(index: number, oldType: string, type: string) {
    const { actions } = this.format.schedule;
    const target = actions[type]!.target;
    const key = (target === actions[oldType]!.target ? this.check?.selected[index] : undefined) ?? this.check?.[target];
    this.#edit({ kind: 'action', index, type, row: key ? this.opened()?.document.get(key) : undefined });
  }
  /** Reads a solver file into Solver: its study is also what Reset restores. */
  async importFile(file: File) {
    this.cancelImport();
    const importing = this.#importing = new AbortController(), opened = this.opened(), { notices } = this;
    try {
      if (file.size > 1 << 20) throw new Error('A solver file must be smaller than 1 MiB.');
      const study = parseSolverFile(await file.text());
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
  // Settings can be checked immediately. Only event targets need the case worker.
  readonly issues = $derived.by(() => [...this.format.validate(this.#value), ...this.check?.issues ?? []]);
  readonly #check = $derived.by(() => ({ opened: this.opened(), study: this.#value }));
  #checked = $state.raw<{ request: { opened: OpenCase | null; study: SolverFile }; result: ScheduleCheck }>();
  /** Only expose the schedule for this exact study and case. */
  get check() { const checked = this.#checked; return checked?.request === this.#check ? checked.result : undefined; }

  /** Keep typed formatting and invalid drafts separate from the last accepted study. */
  #typed = $state.raw<{ text: string; error: string } | null>(null);

  get json() { return this.#typed?.text ?? JSON.stringify(this.#value, null, 2); }
  get jsonError() { return this.#typed?.error ?? ''; }
  get eventScheduleError() { return this.format.schedule.error(this.#value); }
  set json(text: string) {
    try {
      this.#accept(parseSolverFile(text));
      this.#typed = { text, error: '' };
    } catch (error) {
      this.#typed = { text, error: error instanceof SyntaxError
        ? 'Enter valid JSON. Check quotes, commas, and braces.' : errorMessage(error) };
    }
  }
  formatJson() {
    if (!this.jsonError) this.#typed = null;
  }
}
