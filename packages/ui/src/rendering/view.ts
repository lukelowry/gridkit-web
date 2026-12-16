import { Data, View, type Camera, type Gpu, type Source } from 'latkit';
import {
  batchSize, dataset, failuresOf, partitionColumns, sceneFields, targetOfTable, type Diagnostic, type NetworkScene, type OpenCase,
} from '@gridkit/workspace';
import { Pace } from '../ui/pace.js';

/** One immutable case dataset and its independently configurable view. */
export class CaseView {
  readonly data: Data;
  #view: View | undefined;
  #extra: readonly Source[] = [];
  #input: NetworkScene | undefined;
  #state = new Data('state');
  #partition = new Data('partition');
  #membership: NetworkScene['partition'];
  #mapped = new Set<string>();
  #stateId: number | undefined;
  #stateInstalled = new Map<string, Set<string>>();
  #installed = new Map<string, Set<string>>();

  get view(): View { return this.#view!; }
  /** The scene last installed. */
  get input() { return this.#input; }
  /** The mappings latkit draws as if unset, until it can read them and their data fits. */
  get issues(): Diagnostic[] { return this.#input ? failuresOf(this.#input, this.view.failures) : []; }

  constructor(private opened: OpenCase) {
    this.data = new Data(dataset);
  }

  bind(opened: OpenCase) {
    if (opened === this.opened) return;
    for (const [table, names] of this.#installed) {
      const target = targetOfTable(table);
      const before = this.opened.document.ports(target), after = opened.document.ports(target);
      if ([...names].some(name => name.startsWith('ports.') && before[name.slice(6)]?.target !== after[name.slice(6)]?.target))
        this.#installed.delete(table);
    }
    this.opened = opened;
    this.#input = undefined;
  }

  async #prepare(input: NetworkScene, signal: AbortSignal) {
    const wanted = sceneFields(input, this.opened.document);
    if (this.#stateId !== input.stateId) {
      const previous = this.#state;
      this.#state = new Data('state');
      this.#stateId = input.stateId;
      this.#stateInstalled.clear();
      if (this.#view) this.#view.sources = [this.data, this.#state, this.#partition, ...this.#extra];
      previous.destroy();
    }
    const { partition } = input;
    const names = wanted.partition;
    if (partition !== this.#membership || names.size !== this.#mapped.size || [...names].some(name => !this.#mapped.has(name))) {
      if (partition && names.size) this.#partition.replace('Bus', partition.ids, partitionColumns(partition, names));
      else if (this.#mapped.size) this.#partition.replace('Bus', [], {});
      this.#membership = partition;
      this.#mapped = names;
    }
    await this.#write(wanted.case, this.data, this.#installed, signal);
    if (input.stateId !== undefined) await this.#write(wanted.state, this.#state, this.#stateInstalled, signal, input.stateId);
  }

  async #write(tables: Map<string, Set<string>>, data: Data, written: Map<string, Set<string>>, signal: AbortSignal, state?: number) {
    const pace = new Pace();
    for (const [table, names] of tables) {
      const installed = written.get(table);
      if (installed) for (const name of installed) names.delete(name);
      if (installed && !names.size) continue;
      const count = this.opened.summary.counts.get(table);
      if (count === undefined) continue;
      const fields = [...names];
      for (let offset = 0; offset < Math.max(1, count); offset += batchSize) {
        // Let the worker prepare the next batch while the page yields its frame.
        const read = this.opened.ask('columns', { table, names: fields, offset, ...state !== undefined && { state } }, signal);
        const [batch] = await Promise.all([read, pace.ready(signal)]);
        signal.throwIfAborted();
        pace.spend(() => {
          if (!installed && !offset) data.replace(table, batch.ids, batch.fields);
          else data.set(table, batch.ids, batch.fields);
        });
      }
      written.set(table, new Set([...installed ?? [], ...names]));
    }
  }

  /** Opens the view on `canvas` with `input`, which it compiles against the case data and `extra` datasets. */
  async open(canvas: HTMLCanvasElement | null, input: NetworkScene, { camera, extra = [], signal, gpu }: { camera?: Partial<Camera>; extra?: readonly Source[]; signal?: AbortSignal; gpu?: Gpu } = {}) {
    await this.#prepare(input, signal ?? new AbortController().signal);
    signal?.throwIfAborted();
    // Dense networks spend most of a zoom frame filling pixels. Latkit restores the display ratio at rest.
    const interactivePixelRatio = (this.opened.summary.counts.get('Bus') ?? 0) >= 10_000 ? 1 : 1.5;
    this.#view = await View.create(canvas, input.scene, { interactivePixelRatio, sources: [this.data, this.#state, this.#partition, ...extra], ...camera && { camera }, ...signal && { signal }, ...gpu && { gpu } });
    this.#extra = extra; this.#input = input;
  }

  /** Draws `extra` datasets besides the case's, such as borders and samples, from the frame after they change. */
  draw(extra: readonly Source[]) {
    if (extra.length === this.#extra.length && extra.every((source, index) => source === this.#extra[index])) return false;
    this.#extra = extra;
    this.view.sources = [this.data, this.#state, this.#partition, ...extra];
    return true;
  }

  /** Shows `input`: latkit changes nothing for a scene it already has. */
  async show(input: NetworkScene, signal: AbortSignal) {
    await this.#prepare(input, signal);
    signal.throwIfAborted();
    this.view.scene = input.scene;
    this.#input = input;
  }

  destroy() {
    this.#view?.destroy();
    this.#state.destroy();
    this.#partition.destroy();
    this.data.destroy();
  }
}
