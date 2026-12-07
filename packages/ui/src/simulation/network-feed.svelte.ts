import type { CaseDocument } from '@gridkit/library';
import type { Channel } from '@gridkit/library/gridkit';
import { Data, Patch, type Fields, type Source } from 'latkit';
import { measureOf, referenced, referenceField } from '../domain/measure.js';
import { tableOf, tables } from '../rendering/data.js';
import { Feed } from './results.js';
import { Recording, type RecordingOptions } from './recording.js';
import type { Plan } from './results.worker.js';
import { referenceDataset, runDataset, type RecordedOutput, type SampledField } from './sampled.js';

type Wanted = RecordedOutput & { readonly reference: boolean };
/** A case table as the network records it: its rows, and each output's column for each row, or `null` where it records none. */
interface Recorded { readonly ids: readonly string[]; readonly outputs: Map<string, (string | null)[]> }

/** The field of the run's recording that holds `output` of `table`'s rows. */
const nameOf = ({ table, output }: RecordedOutput) => `${table}:${output}`;

export interface NetworkFeedOptions extends RecordingOptions {
  /** The time shown, which an output's field reaches before the network draws it. */
  time(): number;
}

/**
 * Everything the network draws of a run: one recording of every case table it reads, each output its scene reads a field of it,
 * and beside them each output's value at the reference. An output joins the recording when the scene first reads it, recorded
 * from the run's first row, and records to the run's end, so reading it again draws at once. Showing any time, value or change
 * asks the solver nothing; a new reference reads one row.
 */
export class NetworkFeed {
  /** Each installed output's value at the reference, beside it by name (`Vm~from`), on its table's rows. */
  readonly reference = new Data(referenceDataset);
  /** The outputs installed, each once its field and its reference are: the scene reads only these. */
  outputs = $state.raw<readonly RecordedOutput[]>([]);
  /** What the network draws: the run's recording, and the reference. */
  sources = $state.raw<readonly Source[]>([]);
  ready = $state(false);
  /** The outputs the scene reads, by field name. */
  #wanted = new Map<string, Wanted>();
  #tables = new Map<string, Recorded>();
  #at: number | null = null;
  #recording: Promise<Recording> | undefined;
  #opened: Recording | undefined;
  /** Every output the scene has read, by field name, which the recording follows to the run's end. */
  #recorded = new Map<string, Plan>();
  #following: Promise<void> | undefined;
  #feed = new Feed();

  constructor(private document: CaseDocument, private options: NetworkFeedOptions) {}

  /** The last time every output the scene reads is recorded through. */
  get through() { return Math.min(...this.outputs.map(output => this.#opened?.through(nameOf(output)) ?? Infinity)); }

  /** Starts on `channels`, the run's outputs, once it has recorded some, measuring deviations from `reference`. */
  start(channels: readonly Channel[], reference: number | null) {
    this.#place(channels);
    const base = new Patch(runDataset).axis('Time', 's');
    for (const [table, { ids }] of this.#tables) base.replace(table, ids);
    const recording = this.#recording = Recording.open(base, this.options);
    recording.then(opened => { this.#opened = opened; }, () => {});
    this.#at = reference;
    this.#install();
  }
  /** Adds `channels` to the outputs the run offers the scene, as the frequencies it derives once it has ended. */
  add(channels: readonly Channel[]) {
    this.#place(channels);
    if (this.#recording) this.#install();
  }
  /** Places each of `channels` on its element's row of its case table. */
  #place(channels: readonly Channel[]) {
    const rows = tables(this.document), places = new Map<string, ReadonlyMap<string, number>>();
    for (const { element, class: type, output, column } of channels) {
      const table = tableOf({ collection: element.collection, ...type && { class: type } }), all = table ? rows.get(table) : undefined;
      if (!table || !all) continue;
      let place = places.get(table), recorded = this.#tables.get(table);
      if (!place) places.set(table, place = new Map(all.map((row, index) => [row.ref.id, index])));
      if (!recorded) this.#tables.set(table, recorded = { ids: all.map(row => row.ref.id), outputs: new Map() });
      const index = place.get(element.id);
      if (index === undefined) continue;
      let columns = recorded.outputs.get(output);
      if (!columns) recorded.outputs.set(output, columns = new Array<string | null>(all.length).fill(null));
      columns[index] = column;
    }
  }
  /** Installs the outputs the network's scene reads; each of their measures shares the output's field. */
  want(fields: readonly SampledField[]) {
    const wanted = new Map<string, Wanted>();
    for (const { field, ...target } of fields) {
      const table = tableOf(target);
      if (!table) continue;
      const measure = measureOf(field), output = { table, output: measure.output }, name = nameOf(output);
      wanted.set(name, { ...output, reference: referenced(measure.basis) || wanted.get(name)?.reference === true });
    }
    if (wanted.size === this.#wanted.size && [...wanted].every(([name, output]) => this.#wanted.get(name)?.reference === output.reference)) return;
    this.#wanted = wanted;
    if (this.#recording) this.#install();
  }
  /** Measures deviations from the selected time or each output's starting reference, from what is recorded. */
  measureFrom(reference: number | null) {
    this.#at = reference;
    if ([...this.#wanted.values()].some(output => output.reference) && this.#recording) this.#install();
  }
  /** Records each of `outputs` as a field of the run's recording beside every one before: anew only once there are more. */
  #follow(recording: Recording, outputs: readonly RecordedOutput[]): Promise<void> {
    const before = this.#recorded.size;
    for (const output of outputs) {
      const name = nameOf(output);
      if (this.#recorded.has(name)) continue;
      const columns = this.#tables.get(output.table)!.outputs.get(output.output)!;
      this.#recorded.set(name, { kind: 'value', table: output.table, field: output.output, columns, basis: 'value', reference: null });
    }
    if (this.#following && this.#recorded.size === before) return this.#following;
    const following = this.#following = recording.follow(this.#recorded, this.options.time());
    following.catch(() => { if (this.#following === following) this.#following = undefined; });
    return following;
  }
  /**
   * Installs what the scene wants of what the run records: each output's field, and each table's reference fields read as one row,
   * written together once all are ready. The reference then holds exactly the installed outputs.
   */
  #install() {
    const wanted = [...this.#wanted.values()].filter(({ table, output }) => this.#tables.get(table)?.outputs.has(output)), at = this.#at;
    const grouped = new Map<string, RecordedOutput[]>();
    for (const output of wanted) if (output.reference) {
      const group = grouped.get(output.table);
      if (group) group.push(output); else grouped.set(output.table, [output]);
    }
    this.ready = false;
    this.#feed.start(async signal => {
      const recording = await this.#recording!;
      const [, references] = await Promise.all([this.#follow(recording, wanted),
        Promise.all([...grouped].map(([table, outputs]) => {
          const recorded = this.#tables.get(table)!;
          return this.options.results.valuesAt(outputs.flatMap(({ output }) => recorded.outputs.get(output)!), at, signal);
        }))]);
      signal.throwIfAborted();
      const read = new Map([...grouped.keys()].map((table, index) => [table, references[index]!]));
      for (const table of new Set([...this.reference.describe().tables.map(({ name }) => name), ...grouped.keys()])) {
        const { ids } = this.#tables.get(table)!, values = read.get(table), fields: Record<string, Fields[string]> = {};
        grouped.get(table)?.forEach(({ output }, index) => { fields[referenceField(output)] = values!.subarray(index * ids.length, (index + 1) * ids.length); });
        this.reference.replace(table, ids, fields);
      }
      const outputs = wanted.filter(output => recording.through(nameOf(output)) !== null);
      if (outputs.length !== this.outputs.length || outputs.some((output, index) => nameOf(output) !== nameOf(this.outputs[index]!)))
        this.outputs = outputs.map(({ table, output }) => ({ table, output }));
      if (!this.sources.length) this.sources = [recording.source, this.reference];
      this.ready = true;
      this.options.updated();
    }, this.options.failed);
  }
  close() {
    this.#feed.stop();
    void this.#recording?.then(recording => recording.close(), () => {});
    this.reference.destroy();
  }
}
