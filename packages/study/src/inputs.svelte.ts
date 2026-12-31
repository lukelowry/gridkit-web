import type { OpenState } from 'case';
import {
  inputOf, named, withInputs, type Input, type NamedFile, type Partition, type ReadInput, type StudyFiles,
} from 'formats';
import { pickedFile, type CaseInput, type LibraryCase, type LibraryFile, type Reading } from 'library';
import { untrack } from 'svelte';
import { errorMessage } from 'ui';
import type { StudyEditor } from './editor.svelte.js';

/** An input a solver file names, and the files it may name. */
interface StudyInput<T> {
  /** What is offered: the files beside the case, and those picked since that could be read. */
  readonly files: readonly LibraryFile[];
  /** The one named. */
  readonly file: LibraryFile | null;
  /** What it holds, once read. */
  readonly value: T | null;
  /** Whether it is being read. */
  readonly loading: boolean;
  /** Why it could not be. */
  readonly error: string;
  /** That, or what is wrong with what it holds. */
  readonly issues: readonly string[];
  /** Reads it, once. */
  read(): Promise<void>;
}

/** A file read at most once for whoever opens it: the read ends early only when all of them have given up. */
class SharedFile implements LibraryFile {
  readonly name: string;
  readonly stem: string;
  readonly size: number;
  readonly reference: string;
  readonly is: LibraryFile['is'];
  #bytes = $state.raw<File>();
  #reading: { readonly life: AbortController; readonly bytes: Promise<File>; readers: number } | undefined;

  constructor(private readonly source: LibraryFile) {
    ({ name: this.name, stem: this.stem, size: this.size, reference: this.reference, is: this.is } = source);
  }
  get file() { return this.#bytes ?? this.source.file; }
  async open({ signal }: Reading = {}) {
    signal?.throwIfAborted();
    if (this.#bytes) return this.#bytes;
    if (!this.#reading) {
      const life = new AbortController();
      this.#reading = { life, bytes: this.source.open({ signal: life.signal }), readers: 0 };
    }
    const reading = this.#reading, over = () => { if (this.#reading === reading) this.#reading = undefined; };
    const leave = () => { if (!--reading.readers) { over(); reading.life.abort(); } };
    reading.readers++;
    signal?.addEventListener('abort', leave, { once: true });
    try {
      const bytes = await reading.bytes;
      signal?.throwIfAborted();
      return this.#bytes = bytes;
    } finally {
      signal?.removeEventListener('abort', leave);
      over();
    }
  }
  /** Has the next to open it read it again. */
  forget() { this.#bytes = undefined; }
}

/** The input of one kind that a solver file names, read again as it names another. */
class Selection<T> implements StudyInput<T> {
  files = $state.raw<readonly SharedFile[]>([]);
  /** How the last read ended. */
  #read = $state.raw<{ readonly file: SharedFile; readonly input?: Input<T>; readonly error?: string }>();
  #reading = $state.raw<{ readonly file: SharedFile; readonly life: AbortController; readonly done: Promise<void> }>();
  /** Files picked and not yet read: one that cannot be is no choice. */
  readonly #picked = new Set<SharedFile>();

  readonly #name = $derived.by((): { readonly reference?: string | undefined; readonly error?: string } => {
    try { return { reference: inputOf(this.study.value, this.kind) }; }
    catch (cause) { return { error: errorMessage(cause) }; }
  });
  readonly file = $derived.by(() => {
    const { reference } = this.#name, last = this.#read?.file;
    if (reference === undefined) return null;
    return this.files.find(file => file.is(reference)) ?? (last?.is(reference) ? last : null);
  });
  readonly #held = $derived(this.#read && this.#read.file === this.file ? this.#read : undefined);
  readonly value = $derived(this.#held?.input?.value ?? null);
  readonly loading = $derived(!!this.#reading && this.#reading.file === this.file);
  readonly error = $derived.by(() => {
    const { reference, error } = this.#name;
    return error ?? (reference !== undefined && !this.file ? `Open ${reference} with the case.` : this.#held?.error ?? '');
  });
  readonly issues = $derived.by(() => this.error ? [this.error] : this.value === null ? [] : this.issuesOf(this.value));
  /** It as a solver is given it, named by its content. */
  get given(): NamedFile | null {
    const { input } = this.#held ?? {};
    return input ? { name: `${input.digest}.${this.kind}.msgpack`, open: () => input.data } : null;
  }

  constructor(private readonly study: StudyEditor, private readonly kind: CaseInput, beside: readonly LibraryFile[],
    private readonly inspect: (file: File, signal: AbortSignal) => Promise<Input<T>>, private readonly issuesOf: (value: T) => readonly string[]) {
    this.files = beside.map(file => new SharedFile(file));
  }

  /** Reads each file named, in an effect scope, but for `waiting`, which something else asks for first. */
  follow(waiting: LibraryFile | null) {
    $effect(() => {
      const { file } = this;
      untrack(() => {
        if (this.#reading?.file !== file) this.stop();
        if (file === waiting) return;
        waiting = null;
        void this.read();
      });
    });
  }
  read = () => untrack(() => {
    const { file } = this;
    if (!file || this.#held) return Promise.resolve();
    if (this.#reading?.file === file) return this.#reading.done;
    this.stop();
    this.#read = undefined;
    const life = new AbortController(), reading = { file, life, done: this.#open(file, life.signal) };
    return (this.#reading = reading).done;
  });
  async #open(file: SharedFile, signal: AbortSignal) {
    let read;
    try {
      read = { file, input: await this.inspect(await file.open({ signal }), signal) };
    } catch (cause) {
      read = { file, error: errorMessage(cause, `Could not read ${file.name}.`) };
    }
    if (signal.aborted) return;
    this.#read = read;
    this.#reading = undefined;
    const picked = this.#picked.delete(file);
    if (!read.error) return;
    file.forget();
    if (picked) this.files = this.files.filter(item => item !== file);
  }
  stop() {
    this.#reading?.life.abort();
    this.#reading = undefined;
  }

  /** Offers `picked`, each in place of a file named as it is. */
  offer(picked: readonly SharedFile[]) {
    const files = [...this.files];
    for (const file of picked) {
      const at = files.findIndex(other => other.is(file.reference));
      files.splice(at < 0 ? files.length : at, 1, file);
      this.#picked.add(file);
    }
    this.files = files;
  }
  /** Reads `file` again, where it is the one that could not be. */
  retry(file: LibraryFile) {
    const last = this.#read;
    if (last?.file !== file || last.error === undefined) return;
    if (!this.files.includes(last.file)) this.offer([last.file]);
    this.#read = undefined;
    void this.read();
  }
}

/** The state and partition a solver file names, from the files beside its case and those picked since. */
export class StudyInputs {
  readonly #inputs: { readonly state: Selection<OpenState>; readonly partition: Selection<Partition> };
  readonly #stop: () => void;

  /** The state named first waits until it is asked for; any named later, and a partition, is read at once. */
  constructor(private readonly study: StudyEditor, /** The case's file, and the inputs beside it. */ readonly source: LibraryCase) {
    const { opened } = study, { state, partition } = source.inputs;
    const inputs = this.#inputs = {
      state: new Selection(study, 'state', state, (file, signal) => opened.openState(file, signal), value => value.issues),
      partition: new Selection(study, 'partition', partition, (file, signal) => opened.openPartition(file, signal), () => []),
    };
    this.#stop = $effect.root(() => {
      inputs.state.follow(inputs.state.file);
      inputs.partition.follow(null);
    });
  }
  /** What its runs start from; none starts them flat. */
  get state(): StudyInput<OpenState> { return this.#inputs.state; }
  get partition(): StudyInput<Partition> { return this.#inputs.partition; }

  /** Why no run can start from them. */
  readonly blocker = $derived.by(() => {
    const { state, partition } = this;
    return state.error || (state.file && !state.value ? 'Reading the starting state…' : '')
      || partition.error || (partition.file && !partition.value ? 'Reading the partition…' : '');
  });

  /** Offers the states and partitions among `files`, all of them or none, and names the first of each. A picker takes only its own kind. */
  offer(files: readonly File[], expected?: CaseInput) {
    const picked: Record<CaseInput, SharedFile[]> = { state: [], partition: [] }, changes: StudyFiles = {};
    for (const file of files) {
      const kind = named(file.name)?.kind;
      if (expected && kind !== expected) throw new Error(`Choose .${expected}.json or .${expected}.msgpack files.`);
      if (kind !== 'state' && kind !== 'partition') throw new Error('Choose state or partition files.');
      picked[kind].push(new SharedFile(pickedFile(file)));
    }
    for (const kind of ['state', 'partition'] as const) if (picked[kind].length) {
      this.#inputs[kind].offer(picked[kind]);
      changes[kind] = picked[kind][0]!.reference;
    }
    this.study.update(withInputs(this.study.value, changes));
  }
  /** Names `file`, one of those offered, or none. One that could not be read is read again. */
  select(kind: CaseInput, file: LibraryFile | null) {
    this.study.update(withInputs(this.study.value, { [kind]: file && file.reference }));
    if (file) this.#inputs[kind].retry(file);
  }

  /** Gives a solver the files named now, whatever is named later. */
  given(): ReadInput {
    const { opened } = this.study, { source } = this, { state, partition } = this.#inputs;
    const files = { state: state.given, partition: partition.given };
    return async (kind, reference) => {
      if (kind !== 'case') return files[kind] ?? Promise.reject(new Error(`Open ${reference} with the case.`));
      if (!source.is(reference)) throw new Error(`Open the case named in the solver file: ${reference}.`);
      return opened.input;
    };
  }

  close() {
    this.#stop();
    this.#inputs.state.stop();
    this.#inputs.partition.stop();
  }
}
