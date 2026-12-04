import type { CaseDocument } from '@gridkit/library';
import type { Channel } from '@gridkit/library/gridkit';
import { Data, type Fields, type Source } from 'latkit';
import { measureOf, referenced, referenceField } from '../domain/measure.js';
import { tableOf, tables } from '../rendering/data.js';
import { Feed } from './results.js';
import { record, type Recording, type RecordingOptions } from './recording.js';
import { outputDataset, recordedOf, referenceDataset, type RecordedOutput, type SampledField } from './sampled.js';

type Wanted = RecordedOutput & { readonly reference: boolean };
/** A case table as the network records it: its rows, and each output's column for each row, or `null` where it records none. */
interface Recorded { readonly ids: readonly string[]; readonly outputs: Map<string, (string | null)[]> }

/**
 * Everything the network draws of a run: each output its scene reads, recorded whole of every row of its table, and beside each
 * its value at the reference, or its rate recorded of its own. The scene says what it reads once the views draw the run, and
 * `want` installs it. Showing any time, value or change asks the solver nothing; a new reference reads one row.
 */
export class NetworkFeed {
  /** Each installed output's value at the reference, beside it by name (`Vm~from`), on its table's rows. */
  readonly reference = new Data(referenceDataset);
  /** The outputs installed, each once its recording and its reference are: the scene reads only these. */
  outputs = $state.raw<readonly RecordedOutput[]>([]);
  /** What the network draws: each installed output's recording, and the reference. */
  sources = $state.raw<readonly Source[]>([]);
  /** The outputs the scene reads, by dataset name. */
  #wanted = new Map<string, Wanted>();
  #installed: Recording[] = [];
  ready = $state(false);
  get through() { return this.#installed.reduce((end, entry) => Math.min(end, entry.through!), Infinity); }
  #tables = new Map<string, Recorded>();
  #at: number | null = null;
  #recordings = new Map<string, Recording>();
  #feed = new Feed();

  constructor(private document: CaseDocument, private options: RecordingOptions) {}

  /** Starts on `channels`, the run's outputs, once it has recorded some, measuring deviations from `reference`. */
  start(channels: readonly Channel[], reference: number | null) {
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
    this.#at = reference;
    this.#install();
  }
  /** Installs the outputs the network's scene reads; each of their measures shares the one recording. */
  want(fields: readonly SampledField[]) {
    const wanted = new Map<string, Wanted>();
    for (const { field, ...target } of fields) {
      const table = tableOf(target);
      if (!table) continue;
      const measure = measureOf(field), output = recordedOf(measure), name = outputDataset({ table, output });
      wanted.set(name, { table, output, reference: referenced(measure.basis) || wanted.get(name)?.reference === true });
    }
    if (wanted.size === this.#wanted.size && [...wanted].every(([name, output]) => this.#wanted.get(name)?.reference === output.reference)) return;
    this.#wanted = wanted;
    if (this.#tables.size) this.#install();
  }
  /** Measures deviations from `reference`, or the first row without one: the recordings stay, and only the reference is read. */
  measureFrom(reference: number | null) {
    this.#at = reference;
    if ([...this.#wanted.values()].some(output => output.reference) && this.#tables.size) this.#install();
  }
  #recordingOf({ table, output }: RecordedOutput): Recording {
    const name = outputDataset({ table, output });
    const existing = this.#recordings.get(name);
    if (existing) return existing;
    const { ids, outputs } = this.#tables.get(table)!, measure = measureOf(output);
    const recording = record(name, { kind: 'value', table, field: output, columns: outputs.get(measure.output)!, basis: measure.basis, reference: null },
      ids, {}, this.options);
    this.#recordings.set(name, recording);
    recording.ready.catch(() => { if (this.#recordings.get(name) === recording) this.#recordings.delete(name); });
    return recording;
  }
  /**
   * Installs what the scene wants of what the run records: each output's recording, and each table's reference fields read as one
   * row, written together once all are ready. The reference then holds exactly the installed outputs, and recordings no longer
   * wanted go.
   */
  #install() {
    const wanted = [...this.#wanted.values()].filter(({ table, output }) => this.#tables.get(table)?.outputs.has(measureOf(output).output)), at = this.#at;
    const grouped = new Map<string, RecordedOutput[]>();
    for (const output of wanted) if (output.reference) {
      const group = grouped.get(output.table);
      if (group) group.push(output); else grouped.set(output.table, [output]);
    }
    this.ready = false;
    this.#feed.start(async signal => {
      const recordings = wanted.map(output => this.#recordingOf(output));
      const [tiles, references] = await Promise.all([Promise.all(recordings.map(recording => recording.ready)),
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
      const sources: Source[] = tiles.filter(source => source !== null);
      if (grouped.size) sources.push(this.reference);
      if (this.sources.length !== sources.length || sources.some((source, i) => source !== this.sources[i])) {
        this.outputs = wanted.flatMap(({ table, output }, i) => tiles[i] ? [{ table, output }] : []);
        this.sources = sources;
      }
      this.#installed = recordings.filter((_, i) => tiles[i]);
      this.ready = true;
      this.options.updated();
      const kept = new Set(wanted.map(outputDataset));
      for (const [name, recording] of this.#recordings) if (!kept.has(name)) {
        this.#recordings.delete(name);
        recording.close();
      }
    }, this.options.failed);
  }
  close() {
    this.#feed.stop();
    for (const recording of this.#recordings.values()) recording.close();
    this.#recordings.clear();
    this.reference.destroy();
  }
}
