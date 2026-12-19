import { type CompiledFile, inputOf, type SolverFile } from 'formats';
import { basename, resolve, type FileSource } from 'library';
import { studyInput, type Inspection, type StudyInput, type StudyInputKind } from '../study/inputs.js';
import { errorMessage } from '../errors.js';

/** One selection owns both the file read and its worker request. */
export class InputSelection<K extends StudyInputKind, T> {
  files = $state.raw<readonly StudyInput<K>[]>([]);
  file = $state.raw<StudyInput<K> | null>(null);
  value = $state.raw<T | null>(null);
  error = $state('');
  #request: AbortController | undefined;
  #pending: Promise<void> | undefined;
  /** The files offered since the case opened and not yet read: one that does not read is no choice. */
  #unread = new Set<StudyInput<K>>();

  constructor(readonly kind: K) {}

  offer(path: string, added: readonly StudyInput<K>[]) {
    const files = new Map<string, StudyInput<K>>();
    for (const file of [...this.files, ...added]) files.set(resolve(path, file.reference), file);
    this.files = [...files.values()];
    for (const file of added) this.#unread.add(file);
    if (this.error) this.#select(null);
  }

  /** Resolve the study reference without reading the file. */
  bind(study: SolverFile, path: string, source: FileSource | undefined) {
    let ref;
    try { ref = inputOf(study, this.kind); }
    catch (cause) { return this.#select(null, errorMessage(cause)); }
    if (ref === undefined) return this.#select(null);
    const target = resolve(path, ref);
    const matches = (item: StudyInput<K>) => resolve(path, item.reference) === target;
    const file = this.files.find(matches) ?? (this.file && matches(this.file) ? this.file : null)
      ?? (source ? studyInput(this.kind, source, target, path) : null);
    return this.#select(file, file ? '' : 'Open ' + ref + ' with the case.');
  }

  #select(file: StudyInput<K> | null, error = '') {
    if (file === this.file && (file !== null || error === this.error)) return false;
    this.cancel();
    this.file = file;
    this.value = null;
    this.error = error;
    return true;
  }

  read(inspect: (file: CompiledFile, signal: AbortSignal) => Promise<Inspection<T>>, loaded?: (value: T) => void) {
    const file = this.file;
    if (!file || this.value !== null || this.error) return;
    if (this.#pending) return this.#pending;
    this.#request = new AbortController();
    const { signal } = this.#request;
    return this.#pending = (async () => {
      try {
        const value = await file.inspect(inspect, signal);
        if (signal.aborted) return;
        this.value ??= value;
        this.#unread.delete(file);
        if (!this.files.includes(file)) this.files = [...this.files, file];
        loaded?.(value);
      } catch (cause) {
        if (signal.aborted) return;
        file.discard();
        if (this.#unread.delete(file)) this.files = this.files.filter(item => item !== file);
        this.error = errorMessage(cause, 'Could not read ' + basename(file.path) + '.');
      } finally {
        if (!signal.aborted) {
          this.#request = undefined;
          this.#pending = undefined;
        }
      }
    })();
  }

  cancel() {
    this.#request?.abort();
    this.#request = undefined;
    this.#pending = undefined;
  }
}
