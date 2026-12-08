import type { ElementRef } from '@gridkit/library';
import type { Channel } from '@gridkit/library/gridkit';
import type { Row, Rows, View } from 'latkit';
import { refOf } from '../rendering/data.js';
import { tableOfChannel } from './channels.js';
import type { PlotGroup } from './plot.js';
import { runDataset } from './sampled.js';

const key = (ref: ElementRef) => JSON.stringify([ref.collection, ref.id]);
/** The rows a plot draws of the run's recording: each element's, on its case table, or each group's. */
export class PlotElements {
  #channels = new Map<string, Channel>();
  #groups: ReadonlyMap<string, PlotGroup>;
  constructor(private tables: readonly string[], channels: readonly Channel[], groups: readonly PlotGroup[] = []) {
    this.#groups = new Map(groups.map(group => [group.id, group]));
    for (const channel of channels) this.#channels.set(key(channel.element), channel);
  }
  #drawn(row: Row | null): row is Row { return row?.data === runDataset && this.tables.includes(row.table); }
  group(row: Row | null) { return this.#drawn(row) ? this.#groups.get(String(row.id)) : undefined; }
  channel(row: Row | null) { return this.#drawn(row) ? this.#channels.get(key(refOf(row))) : undefined; }
  /** The channel the plot draws of `ref`'s element. */
  of(ref: ElementRef | null) { return ref ? this.#channels.get(key(ref)) : undefined; }
  row(ref: ElementRef | null): Row | null {
    const channel = this.of(ref), table = channel && tableOfChannel(channel);
    return channel && table && this.tables.includes(table) ? { data: runDataset, table, id: channel.element.id } : null;
  }
  rows(ref: ElementRef | null): Rows[] {
    const row = this.row(ref);
    return row ? [{ data: row.data, table: row.table, ids: [row.id] }] : [];
  }
}

export type TraceMenu = (ref: ElementRef, at: { x: number; y: number }) => void;

/** Open the same element menu from either trace renderer, at the pointer or keyboard invocation. */
export function attachTraceMenu(view: View, canvas: HTMLCanvasElement, resolve: (row: Row) => ElementRef | undefined,
  selection: () => ElementRef | null, open: TraceMenu) {
  return view.on('menu', ({ hits, trigger }) => {
    const ref = hits.map(hit => resolve(hit.row)).find(Boolean) ?? (trigger.device === 'keyboard' ? selection() : null);
    if (!ref) return;
    const bounds = canvas.getBoundingClientRect();
    canvas.focus({ preventScroll: true });
    open(ref, { x: bounds.left + trigger.point[0], y: bounds.top + trigger.point[1] });
  });
}
