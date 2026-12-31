import { targetKey, targetOf, type ElementRef, type ElementTarget } from 'formats';
import { labelOf, sameReference } from './entries.js';
import type { OpenCase } from './open.svelte.js';
import { tableQuery } from './rows.js';

/** The tables of a case. Parameters lists what the case gives each element. State lists what its state gives it, and what a run records of it. */
export type TableName = 'parameters' | 'state';

/** What the views of an open case share: the table listed, and the element selected or under the pointer. Each case has its own. */
export class Views {
  table = $state<TableName>('parameters');
  /** The class both tables list, by its key; '' lists every class. */
  tableClass = $state('');
  query = $state('');
  selected = $state.raw<ElementRef | null>(null);
  hovered = $state.raw<ElementRef | null>(null);
  #hoverer: string | undefined;
  readonly target: ElementTarget | null = $derived.by(() =>
    this.opened.document.targets.find(target => targetKey(target) === this.tableClass) ?? null);

  constructor(private opened: OpenCase) {
    const buses = { collection: 'buses', class: 'Bus' } as const;
    this.tableClass = opened.document.count(buses) ? targetKey(buses) : '';
  }

  #row(ref: ElementRef | null) { return ref ? this.opened.document.get(ref) : undefined; }
  /** The selected element, as people find it. */
  readonly entry = $derived.by(() => { const row = this.#row(this.selected); return row && labelOf(row); });
  /** The tables that list elements of `collection`. */
  listing({ collection }: Pick<ElementTarget, 'collection'>): readonly TableName[] { return collection === 'signals' ? ['parameters'] : ['parameters', 'state']; }

  /** Selects an element, or nothing. Tables that list one class turn to the element's. */
  select = (ref: ElementRef | null) => {
    const row = this.#row(ref);
    this.selected = row?.ref ?? null;
    if (row && this.tableClass) this.tableClass = targetKey(targetOf(row));
  };
  /** Selects an element and lists it with its class in `table`, past a search that hides it. Both tables share their class and search. */
  reveal = (table: TableName, ref: ElementRef) => {
    const row = this.#row(ref);
    if (!row) return;
    if (this.query && !tableQuery(this.query)(labelOf(row))) this.query = '';
    this.select(ref);
    this.tableClass = targetKey(targetOf(row));
    this.table = table;
  };

  /** What the pointer is over in `source`. Leaving it takes nothing from another. */
  hover = (source: string, ref: ElementRef | null) => {
    if (this.#row(ref)) { this.#hoverer = source; if (!sameReference(this.hovered, ref)) this.hovered = ref; }
    else if (this.#hoverer === source) { this.#hoverer = undefined; this.hovered = null; }
  };
}
