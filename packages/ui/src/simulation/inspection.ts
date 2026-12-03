import type { ElementRef } from '@gridkit/library';
import type { Channel } from '@gridkit/library/gridkit';
import type { Row, Rows } from 'latkit';
import { plotDataset, type PlotGroup } from './plot.js';

const key = (ref: ElementRef) => JSON.stringify([ref.collection, ref.id]);
/** Plot rows are the run's columns, or groups of them; interactions elsewhere name case elements. */
export class PlotElements {
  #columns = new Map<string, Channel>();
  #elements = new Map<string, Channel[]>();
  #groups: ReadonlyMap<string, PlotGroup>;
  constructor(channels: readonly Channel[], groups: readonly PlotGroup[] = []) {
    this.#groups = new Map(groups.map(group => [group.id, group]));
    for (const channel of channels) {
      this.#columns.set(String(channel.column), channel);
      const id = key(channel.element), group = this.#elements.get(id) ?? [];
      group.push(channel); this.#elements.set(id, group);
    }
  }
  group(row: Row | null) {
    return row?.data === plotDataset && row.table === 'Group' ? this.#groups.get(String(row.id)) : undefined;
  }
  channel(row: Row | null) {
    return row?.data === plotDataset && row.table === 'Trace' ? this.#columns.get(String(row.id)) : undefined;
  }
  channels(ref: ElementRef | null): readonly Channel[] { return ref ? this.#elements.get(key(ref)) ?? [] : []; }
  rows(ref: ElementRef | null): Rows[] {
    const channels = this.channels(ref);
    return channels.length ? [{ data: plotDataset, table: 'Trace', ids: channels.map(channel => channel.column) }] : [];
  }
}
