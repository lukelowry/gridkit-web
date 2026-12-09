import type { CaseDocument } from '@gridkit/library';
import type { Channel } from '@gridkit/library/gridkit';
import { Data, Patch, type Fields, type Source, type Tiles } from 'latkit';
import { measureOf, referenced, referenceField } from '../domain/measure.js';
import { tableOf, tables } from '../rendering/data.js';
import { tableOfChannel, type Quantity } from './channels.js';
import { groupings, groupsOf, groupTable } from './plot.js';
import { Feed, referenceRow } from './results.js';
import { Recording, type RecordingOptions } from './recording.js';
import type { Plan } from './results.worker.js';
import { referenceDataset, runDataset, type RecordedOutput, type SampledField } from './sampled.js';

/** An output a view reads: whether a deviation of it reads its reference too, and whether the network reads it. */
type Wanted = RecordedOutput & { readonly reference: boolean; readonly network: boolean };
/** A case table as the run records it: its rows, and each output's column for each row, or `null` where it records none. */
interface Recorded { readonly ids: readonly string[]; readonly outputs: Map<string, (string | null)[]> }
/** A plot's groups as one measure: a field of their table for each of their least, greatest and mean. */
export interface Band { readonly name: string; readonly plan: Extract<Plan, { kind: 'band' }> }

/** The field of the run's recording that holds `output` of `table`'s rows. */
export const nameOf = ({ table, output }: RecordedOutput) => `${table}:${output}`;

/** The outputs `fields` read, by field name, added to `into`; `network` marks them as the network's. */
function outputsOf(fields: readonly SampledField[], network: boolean, into = new Map<string, Wanted>()) {
  for (const { field, ...target } of fields) {
    const table = tableOf(target);
    if (!table) continue;
    const measure = measureOf(field), output = { table, output: measure.output }, name = nameOf(output), before = into.get(name);
    into.set(name, { ...output, reference: referenced(measure.basis) || before?.reference === true, network: network || before?.network === true });
  }
  return into;
}

/**
 * Everything the views draw of a run: one recording of every case table they read, each output a field of it, beside the groups
 * a plot draws as bands, and each output's value at the reference. The network and the plot draw the same recording, so they
 * share what latkit fetched and decoded of it. An output joins when a view first reads it, recorded from the run's first row, and
 * records to the run's end, so reading it again draws at once; only the band shown records on. Showing any time, value or change
 * asks the solver nothing; a new reference reads one row.
 */
export class RunFeed {
  /** Each installed output's value at the reference, beside it by name (`Vm~from`), on its table's rows. */
  readonly reference = new Data(referenceDataset);
  /** The outputs the network reads, each once its field and its reference are installed: its scene reads only these. */
  outputs = $state.raw<readonly RecordedOutput[]>([]);
  /** The run's recording, once the first outputs are installed. */
  source = $state.raw<Tiles>();
  ready = $state(false);
  #network: readonly SampledField[] = [];
  #plot: readonly SampledField[] = [];
  #band: Band | null = null;
  #wanted = new Map<string, Wanted>();
  #tables = new Map<string, Recorded>();
  #at: number | null = null;
  #recording: Promise<Recording> | undefined;
  #opened: Recording | undefined;
  /** Every field the recording follows, by name: each output read so far, and the band shown. */
  #recorded = new Map<string, Plan>();
  #following: Promise<void> | undefined;
  /** Each installed field by name, and whether its value at the reference is read. */
  #installed: ReadonlyMap<string, boolean> = new Map();
  #feed = new Feed();

  constructor(private document: CaseDocument, private options: RecordingOptions) {}

  /** What the network draws: the run's recording, and the reference. */
  get sources(): readonly Source[] { return this.source ? [this.source, this.reference] : []; }
  /** The last time every field of `names` is recorded through. */
  through(names: Iterable<string>) {
    let least = Infinity;
    for (const name of names) least = Math.min(least, this.#opened?.through(name) ?? Infinity);
    return least;
  }
  /** The last time every output the network reads is recorded through. */
  get networkThrough() { return this.through(this.outputs.map(nameOf)); }
  /** Whether every field of `names` is installed, with its value at the reference where a view measures it from there. */
  holds(names: readonly string[]) {
    return names.every(name => {
      const read = this.#installed.get(name);
      return read !== undefined && (read || !this.#wanted.get(name)?.reference);
    });
  }

  /** Starts on `channels`, the run's outputs, and the groups of `quantities`, measuring deviations from `reference`. */
  start(channels: readonly Channel[], quantities: readonly Quantity[], reference: number | null) {
    this.#place(channels);
    const base = new Patch(runDataset).axis('Time', 's'), places = new Map<string, number>();
    // Each element's place among its collection's colors its series, the same in every plot.
    for (const [table, rows] of tables(this.document)) {
      const collection = rows[0]?.ref.collection;
      if (!collection) continue;
      const first = places.get(collection) ?? 0, recorded = this.#tables.get(table);
      places.set(collection, first + rows.length);
      if (recorded) base.replace(table, recorded.ids, { series: Float32Array.from(recorded.ids, (_, index) => first + index) });
    }
    for (const quantity of quantities) for (const by of groupings) {
      const groups = groupsOf(quantity, by);
      base.replace(groupTable(quantity, by), groups.map(group => group.id), { series: Float32Array.from(groups, (_, index) => index) });
    }
    const recording = this.#recording = Recording.open(base, this.options);
    recording.then(opened => { this.#opened = opened; }, () => {});
    this.#at = reference;
    this.#install();
  }
  /** Adds `channels` to the outputs the run offers, as the frequencies it derives once it has ended. */
  add(channels: readonly Channel[]) {
    this.#place(channels);
    if (this.#recording) this.#install();
  }
  /** Places each of `channels` on its element's row of its case table. */
  #place(channels: readonly Channel[]) {
    const rows = tables(this.document), places = new Map<string, ReadonlyMap<string, number>>();
    for (const channel of channels) {
      const table = tableOfChannel(channel), all = table ? rows.get(table) : undefined;
      if (!table || !all) continue;
      let place = places.get(table), recorded = this.#tables.get(table);
      if (!place) places.set(table, place = new Map(all.map((row, index) => [row.ref.id, index])));
      if (!recorded) this.#tables.set(table, recorded = { ids: all.map(row => row.ref.id), outputs: new Map() });
      const index = place.get(channel.element.id);
      if (index === undefined) continue;
      let columns = recorded.outputs.get(channel.output);
      if (!columns) recorded.outputs.set(channel.output, columns = new Array<string | null>(all.length).fill(null));
      columns[index] = channel.column;
    }
  }
  #records = ({ table, output }: RecordedOutput) => !!this.#tables.get(table)?.outputs.has(output);

  /** Installs the outputs the network's scene reads. */
  want(fields: readonly SampledField[]) { this.#network = fields; this.#ask(false); }
  /**
   * Installs what the plot reads beside them: `fields`, or `band`. Returns the names of the fields of the recording that hold
   * them, none where the run records none.
   */
  plot(fields: readonly SampledField[], band: Band | null): string[] {
    const moved = band?.name !== this.#band?.name;
    this.#plot = fields; this.#band = band;
    this.#ask(moved);
    return band ? [band.name] : [...outputsOf(fields, false).values()].filter(this.#records).map(nameOf);
  }
  #ask(moved: boolean) {
    const wanted = outputsOf(this.#plot, false, outputsOf(this.#network, true));
    if (!moved && wanted.size === this.#wanted.size && [...wanted].every(([name, { reference, network }]) => {
      const before = this.#wanted.get(name);
      return before?.reference === reference && before.network === network;
    })) return;
    this.#wanted = wanted;
    if (this.#recording) this.#install();
  }
  /** Measures deviations from the selected time or each output's starting reference, from what is recorded. */
  measureFrom(reference: number | null) {
    this.#at = reference;
    if (![...this.#wanted.values()].some(output => output.reference) || !this.#recording) return;
    // A view measuring from the reference waits for its values there.
    this.#installed = new Map([...this.#installed.keys()].map(name => [name, false]));
    this.#install();
  }
  /** Records each of `outputs` and `band` in one read of the run: every output read records on to its end, only the band shown does. */
  #follow(recording: Recording, outputs: readonly RecordedOutput[], band: Band | null): Promise<void> {
    const plans = new Map([...this.#recorded].filter(([, plan]) => plan.kind === 'value'));
    for (const output of outputs) if (!plans.has(nameOf(output))) plans.set(nameOf(output),
      { kind: 'value', table: output.table, field: output.output, columns: this.#tables.get(output.table)!.outputs.get(output.output)! });
    if (band) plans.set(band.name, band.plan);
    if (this.#following && plans.size === this.#recorded.size && [...plans.keys()].every(name => this.#recorded.has(name))) return this.#following;
    this.#recorded = plans;
    const following = this.#following = recording.follow(plans);
    following.catch(() => { if (this.#following === following) this.#following = undefined; });
    return following;
  }
  /**
   * Installs what the views want of what the run records: each output's field and the band shown, and each table's reference
   * fields read as one row, written together once all are ready. The reference then holds exactly the installed outputs. Asked
   * again after a failure, it installs anew.
   */
  #install() {
    const wanted = [...this.#wanted.values()].filter(this.#records), at = this.#at, band = this.#band;
    const grouped = new Map<string, RecordedOutput[]>();
    for (const output of wanted) if (output.reference) {
      const group = grouped.get(output.table);
      if (group) group.push(output); else grouped.set(output.table, [output]);
    }
    this.ready = false;
    this.#feed.start(async signal => {
      const recording = await this.#recording!;
      const [, references] = await Promise.all([this.#follow(recording, wanted, band),
        Promise.all([...grouped].map(([table, outputs]) => {
          const recorded = this.#tables.get(table)!;
          return this.options.results.valuesAt(outputs.flatMap(({ output }) => recorded.outputs.get(output)!), referenceRow(at), signal);
        }))]);
      signal.throwIfAborted();
      const read = new Map([...grouped.keys()].map((table, index) => [table, references[index]!]));
      for (const table of new Set([...this.reference.describe().tables.map(({ name }) => name), ...grouped.keys()])) {
        const { ids } = this.#tables.get(table)!, values = read.get(table), fields: Record<string, Fields[string]> = {};
        grouped.get(table)?.forEach(({ output }, index) => { fields[referenceField(output)] = values!.subarray(index * ids.length, (index + 1) * ids.length); });
        this.reference.replace(table, ids, fields);
      }
      const installed = wanted.filter(output => recording.through(nameOf(output)) !== null);
      const outputs = installed.filter(output => output.network);
      if (outputs.length !== this.outputs.length || outputs.some((output, index) => nameOf(output) !== nameOf(this.outputs[index]!)))
        this.outputs = outputs.map(({ table, output }) => ({ table, output }));
      this.#installed = new Map([...installed.map(output => [nameOf(output), output.reference] as const),
        ...band && recording.through(band.name) !== null ? [[band.name, true] as const] : []]);
      this.source ??= recording.source;
      this.ready = true;
      this.options.updated();
    }, cause => {
      this.#wanted = new Map();
      this.options.failed(cause);
    });
  }
  close() {
    this.#feed.stop();
    void this.#recording?.then(recording => recording.close(), () => {});
    this.reference.destroy();
  }
}
