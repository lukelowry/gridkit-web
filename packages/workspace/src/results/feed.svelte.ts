import type { MonitoredTables } from '../case/protocol.js';
import type { Channel, ElementRef } from 'formats';
import { Data, Patch, type Fields, type Source, type Tiles } from 'latkit';
import { measureOf, referenced, referenceField } from '../domain/measure.js';
import { tableOf } from '../domain/data.js';
import { byElement, tableOfChannel, type Quantity } from '../simulation/channels.js';
import { recordedField } from '../domain/derived.js';
import { groupTables } from '../plot/plot.js';
import { Feed } from './client.js';
import { referenceRow } from './protocol.js';
import { RunTiles, type TileOptions } from './tiles.js';
import type { Plan } from './protocol.js';
import { referenceName, type RecordedOutput, type SampledField } from '../simulation/sampled.js';

/** An output a view reads: whether a deviation of it reads its reference too, and whether the network reads it. */
type Wanted = RecordedOutput & { readonly reference: boolean; readonly network: boolean };
/** A case table as the run records it: its rows, and each output's column for each row, or `null` where it records none. */
interface Recorded { readonly ids: readonly string[]; readonly outputs: Map<string, (string | null)[]> }
const placements = new WeakMap<readonly Channel[], Map<string, Recorded>>();
/** A plot's groups as one measure: a field of their table for each of their least, greatest and mean. */
interface Band { readonly name: string; readonly plan: Extract<Plan, { kind: 'band' }> }

/** The field of the run's recording that holds `output` of `table`'s rows. */
const nameOf = ({ table, output }: RecordedOutput) => `${table}:${output}`;

/** The outputs `fields` read, by field name, added to `into`; `network` marks them as the network's. */
function outputsOf(fields: readonly SampledField[], network: boolean, into = new Map<string, Wanted>()) {
  for (const { field, ...target } of fields) {
    const table = tableOf(target);
    if (!table) continue;
    const measure = measureOf(field), output = { table, output: recordedField(measure.output) }, name = nameOf(output), before = into.get(name);
    into.set(name, { ...output, reference: referenced(measure.basis) || before?.reference === true, network: network || before?.network === true });
  }
  return into;
}

/**
 * Everything the views draw of a run: one recording of every case table they read, each output a field of it, beside the groups
 * a plot draws as bands, and each output's value at the reference. The network and the plot draw the same recording, so they
 * share what latkit fetched and decoded of it. An output joins when a view first reads it, recorded from the run's first row, and
 * resumes where it stopped if asked for again. Showing any time, value or change
 * asks the solver nothing; a new reference reads one row.
 */
export class RunFeed {
  /** Each installed output's value at the reference, beside it by name (`Vm~from`), on its table's rows. */
  readonly reference: Data;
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
  #references = new Map<string, { at: number | null; outputs: readonly RecordedOutput[] }>();
  #recording: Promise<RunTiles> | undefined;
  #opened: RunTiles | undefined;
  /** Fields in the current read, by name. */
  #recorded = new Map<string, Plan>();
  #following: Promise<void> | undefined;
  /** Each installed field by name, and whether its value at the reference is read. */
  #installed: ReadonlyMap<string, boolean> = new Map();
  #feed = new Feed();

  constructor(private tables: MonitoredTables, private options: TileOptions, private data: string) {
    this.reference = new Data(referenceName(data));
  }

  /** The hovered frame and the channel both belong to this recording. */
  valueAt = async (quantity: Quantity, ref: ElementRef, frame: number, signal: AbortSignal) => {
    const channel = byElement(quantity).get(ref.id);
    if (channel?.element.collection !== ref.collection) return null;
    const [value] = await this.options.results.valuesAt([channel.column], { row: frame }, signal);
    return value !== undefined && Number.isFinite(value) ? value : null;
  };

  /** What the network draws: the run's recording, and the reference. */
  get sources(): readonly Source[] { return this.source ? [this.source, this.reference] : []; }
  /** The last time every field of `names` is recorded through. */
  through(names: Iterable<string>) {
    let least = Infinity;
    for (const name of names) least = Math.min(least, this.#opened?.through(name) ?? Infinity);
    return least;
  }
  /** The last time every output the network reads is recorded through. */
  networkThrough = $state(Infinity);
  #updated = () => {
    this.networkThrough = this.through(this.outputs.map(nameOf));
    this.options.updated();
  };
  /** Whether every field of `names` is installed, with its value at the reference where a view measures it from there. */
  holds(names: readonly string[]) {
    return names.every(name => {
      const read = this.#installed.get(name);
      return read !== undefined && (read || !this.#wanted.get(name)?.reference);
    });
  }

  /** Starts on `channels`, the run's outputs, and the groups of `quantities`, measuring deviations from `reference`. */
  start(channels: readonly Channel[], quantities: readonly Quantity[], reference: number | null) {
    let placed = placements.get(channels);
    if (!placed) {
      placed = this.#place(channels);
      placements.set(channels, placed);
    }
    for (const [table, { ids, outputs }] of placed) this.#tables.set(table, { ids, outputs: new Map(outputs) });
    const base = new Patch(this.data).axis('Time', 's');
    for (const [table, { ids, first }] of this.tables)
      base.replace(table, ids, { series: Float32Array.from(ids, (_, i) => first + i) });
    for (const { table, ids } of groupTables(quantities))
      base.replace(table, ids, { series: Float32Array.from(ids, (_, i) => i) });
    const recording = this.#recording = RunTiles.open(base, { ...this.options, updated: this.#updated });
    // A recording that did not open is not one to install into: what was asked of it has already heard why.
    recording.then(opened => { this.#opened = opened; }, () => { if (this.#recording === recording) this.#recording = undefined; });
    this.#at = reference;
    this.#install();
  }
  /** Adds `channels` to the outputs the run offers, as the frequencies it derives once it has ended. */
  add(channels: readonly Channel[]) {
    for (const [table, recorded] of this.#place(channels)) {
      const current = this.#tables.get(table);
      if (current) for (const [name, columns] of recorded.outputs) current.outputs.set(name, columns);
      else this.#tables.set(table, recorded);
    }
    if (this.#recording && [...this.#wanted.values()].some(output => this.#records(output) && !this.#recorded.has(nameOf(output))))
      this.#install();
  }
  /** Places each of `channels` on its element's row of its case table. */
  #place(channels: readonly Channel[]) {
    const placed = new Map<string, Recorded>();
    for (const channel of channels) {
      if (recordedField(channel.output) !== channel.output) continue;
      const table = tableOfChannel(channel);
      if (!table) continue;
      let recorded = placed.get(table);
      if (!recorded) {
        const rows = this.tables.get(table);
        if (!rows) continue;
        const { ids } = rows;
        recorded = { ids, outputs: new Map() };
        placed.set(table, recorded);
      }
      let columns = recorded.outputs.get(channel.output);
      if (!columns) recorded.outputs.set(channel.output, columns = new Array<string | null>(recorded.ids.length).fill(null));
      columns[channel.row] = channel.column;
    }
    return placed;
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
  /** Follow only the current views. An abandoned switch must not hold up the next one. */
  #follow(recording: RunTiles, outputs: readonly RecordedOutput[], band: Band | null): Promise<void> {
    const plans = new Map<string, Plan>();
    for (const output of outputs) plans.set(nameOf(output),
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
    // Reuse unchanged tables when a plot or network mapping changes independently.
    const changed = [...grouped].filter(([table, outputs]) => {
      const held = this.#references.get(table);
      return held?.at !== at || held.outputs.length !== outputs.length || outputs.some((o, i) => o.output !== held.outputs[i]!.output);
    });
    this.ready = false;
    this.#feed.start(async signal => {
      const recording = await this.#recording!;
      signal.throwIfAborted();
      const [, references] = await Promise.all([this.#follow(recording, wanted, band),
        Promise.all(changed.map(([table, outputs]) => {
          const recorded = this.#tables.get(table)!;
          const columns = outputs.length === 1 ? recorded.outputs.get(outputs[0]!.output)! :
            outputs.flatMap(({ output }) => recorded.outputs.get(output)!);
          return this.options.results.valuesAt(columns, referenceRow(at), signal);
        }))]);
      signal.throwIfAborted();
      for (const table of this.#references.keys()) if (!grouped.has(table)) {
        this.reference.replace(table, [], {});
        this.#references.delete(table);
      }
      changed.forEach(([table, outputs], i) => {
        const { ids } = this.#tables.get(table)!, values = references[i]!, fields: Record<string, Fields[string]> = {};
        outputs.forEach(({ output }, index) => { fields[referenceField(output)] = values.subarray(index * ids.length, (index + 1) * ids.length); });
        this.reference.replace(table, ids, fields);
        this.#references.set(table, { at, outputs });
      });
      const installed = wanted.filter(output => recording.through(nameOf(output)) !== null);
      const outputs = installed.filter(output => output.network);
      if (outputs.length !== this.outputs.length || outputs.some((output, index) => nameOf(output) !== nameOf(this.outputs[index]!)))
        this.outputs = outputs.map(({ table, output }) => ({ table, output }));
      this.#installed = new Map([...installed.map(output => [nameOf(output), output.reference] as const),
        ...band && recording.through(band.name) !== null ? [[band.name, true] as const] : []]);
      this.source ??= recording.source;
      this.ready = true;
      this.#updated();
    }, cause => {
      this.#wanted = new Map();
      this.options.failed(cause);
    });
  }
  close() {
    this.#feed.stop();
    this.reference.destroy();
    return this.#recording?.then(recording => recording.close(), () => {});
  }
}
