import type { ElementRef } from 'formats';
import type { Row, Rows } from 'latkit';
import { refOf } from '../domain/data.js';
import { byElement, type Quantity } from '../simulation/channels.js';
import type { PlotGroup } from './plot.js';

/** The rows a plot draws of the run's recording: each element's, on its case table, or each group's. */
export class PlotElements {
  #groups: ReadonlyMap<string, PlotGroup>;
  constructor(readonly data: string, private table: string, private quantity: Quantity, groups: readonly PlotGroup[] = []) {
    this.#groups = new Map(groups.map(group => [group.id, group]));
  }
  #drawn(row: Row | null): row is Row { return row?.data === this.data && this.table === row.table; }
  group(row: Row | null) { return this.#drawn(row) ? this.#groups.get(String(row.id)) : undefined; }
  channel(row: Row | null) { return this.#drawn(row) ? this.of(refOf(row)) : undefined; }
  /** The channel the plot draws of `ref`'s element. */
  of(ref: ElementRef | null) {
    if (!ref || this.#groups.size || ref.collection !== this.quantity.channels[0]?.element.collection) return;
    if (this.table === this.quantity.scope) return byElement(this.quantity).get(ref.id);
  }
  row(ref: ElementRef | null): Row | null {
    const channel = this.of(ref);
    return channel ? { data: this.data, table: this.table, id: channel.element.id } : null;
  }
  rows(ref: ElementRef | null): Rows[] {
    const row = this.row(ref);
    return row ? [{ data: row.data, table: row.table, ids: [row.id] }] : [];
  }
}
