import { Data, View, type Camera, type Gpu, type Source } from 'latkit';
import type { CaseDocument } from '@gridkit/library';
import type { Diagnostic } from '../domain/views.js';
import { dataset, targetOfTable } from './data.js';
import { sceneFields, failuresOf, type NetworkScene } from './scene.js';
import { batchSize, queries } from '../app/case-queries.js';
import { Pace } from '../ui/pace.js';

/** One immutable case dataset and its independently configurable view. */
export class CaseView {
  readonly data: Data;
  #view: View | undefined;
  #extra: readonly Source[] = [];
  #input: NetworkScene | undefined;
  #state = new Data('state');
  #stateId: number | undefined;
  #stateInstalled = new Map<string, Set<string>>();
  #installed = new Map<string, Set<string>>();

  get view(): View { return this.#view!; }
  /** The scene last asked for. */
  get input() { return this.#input; }
  /** The mappings latkit draws as if unset, until it can read them and their data fits. */
  get issues(): Diagnostic[] { return this.#input ? failuresOf(this.#input, this.view.failures) : []; }

  constructor(private document: CaseDocument) {
    this.data = new Data(dataset);
  }

  bind(document: CaseDocument) {
    if (document === this.document) return;
    for (const [table, names] of this.#installed) {
      const target = targetOfTable(table);
      const before = this.document.ports(target), after = document.ports(target);
      if ([...names].some(name => name.startsWith('ports.') && before[name.slice(6)]?.target !== after[name.slice(6)]?.target))
        this.#installed.delete(table);
    }
    this.document = document;
    this.#input = undefined;
  }

  async #prepare(input: NetworkScene, signal: AbortSignal) {
    const wanted = sceneFields(input, this.document);
    if (this.#stateId !== input.stateId) {
      const previous = this.#state;
      this.#state = new Data('state');
      this.#stateId = input.stateId;
      this.#stateInstalled.clear();
      if (this.#view) this.#view.sources = [this.data, this.#state, ...this.#extra];
      previous.destroy();
    }
    await this.#write(wanted.case, this.data, this.#installed, signal);
    if (input.stateId !== undefined) await this.#write(wanted.state, this.#state, this.#stateInstalled, signal, input.stateId);
  }

  async #write(tables: Map<string, Set<string>>, data: Data, written: Map<string, Set<string>>, signal: AbortSignal, state?: number) {
    const source = queries.get(this.document)!, pace = new Pace();
    for (const [table, names] of tables) {
      const installed = written.get(table);
      if (installed) for (const name of installed) names.delete(name);
      if (installed && !names.size) continue;
      const count = source.summary.counts.get(table);
      if (count === undefined) continue;
      const fields = [...names];
      for (let offset = 0; offset < Math.max(1, count); offset += batchSize) {
        await pace.ready(signal);
        const batch = await source.ask('columns', { table, names: fields, offset, ...state !== undefined && { state } }, signal);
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
    this.#view = await View.create(canvas, input.scene, { sources: [this.data, this.#state, ...extra], ...camera && { camera }, ...signal && { signal }, ...gpu && { gpu } });
    this.#extra = extra; this.#input = input;
  }

  /** Draws `extra` datasets besides the case's, such as borders and samples, from the frame after they change. */
  draw(extra: readonly Source[]) {
    if (extra.length === this.#extra.length && extra.every((source, index) => source === this.#extra[index])) return;
    this.#extra = extra;
    this.view.sources = [this.data, this.#state, ...extra];
  }

  /** Shows `input`: latkit changes nothing for a scene it already has. */
  async show(input: NetworkScene, signal: AbortSignal) {
    if (input === this.#input) return;
    await this.#prepare(input, signal);
    signal.throwIfAborted();
    this.view.scene = input.scene;
    this.#input = input;
  }

  destroy() {
    this.#view?.destroy();
    this.#state.destroy();
    this.data.destroy();
  }
}
