import { defaultTable, tableSchema, type TablePreferences } from '../preferences/definitions.js';

const changes = tableSchema.partial();

/** One table's column choices, sizes and sort for each element class. */
export class TableSettings {
  classes = $state.raw<Readonly<Record<string, TablePreferences>>>({});
  constructor(initial: Readonly<Record<string, TablePreferences>> = {}, private saved?: () => void) {
    this.classes = initial;
  }

  get(key: string) { return this.classes[key] ?? defaultTable; }
  set(key: string, next: Partial<TablePreferences>) {
    const previous = this.get(key), { columns, widths, sort } = changes.parse(next);
    this.classes = { ...this.classes, [key]: {
      columns: columns ?? previous.columns, widths: widths ?? previous.widths, sort: sort === undefined ? previous.sort : sort,
    } };
    this.saved?.();
  }
}
