/** How narrow and wide a column may be sized, and how wide one gets by itself to show what it holds. */
export const columnWidth = { min: 60, max: 600, fit: 220 } as const;

export interface TableSort {
  /** The column's key, or `id` for the row's own label. */
  readonly key: string;
  readonly dir: 'asc' | 'desc';
}

export interface TableColumn {
  readonly key: string;
  readonly label: string;
  /** The least it takes until its user sizes it. */
  readonly width: number;
  readonly group?: string;
  readonly numeric?: boolean;
  /** Significant digits for display only; cells retain exact values. */
  readonly precision?: number;
  /** Whether a number shows every one of those digits, so one that changes keeps its place. */
  readonly steady?: boolean;
  /** Whether the column has a menu of its own, which its header opens. */
  readonly menu?: boolean;
}

interface TableRow {
  readonly key: string;
  readonly label: string;
  readonly cells: readonly string[];
}

/** The rows of a table, each known by its place before any search or sort, and read at once. */
export interface TableRows {
  /** The places a search leaves, sorted; null while what they are sorted by is still being read. */
  order(query: string, sort: TableSort | null, signal: AbortSignal): Uint32Array | Promise<Uint32Array> | null;
  /** Where the row `key` is, or undefined where there is none. */
  place(key: string): number | undefined;
  /** The row at `place`, and what it holds in `columns`. */
  row(place: number, columns: readonly string[]): TableRow;
  /** What the column `key` is sized to show. */
  texts(key: string): Iterable<string>;
}

/** Compact numeric display without changing the values used for sorting, editing or exporting. */
export function displayCell(value: string, { precision, steady }: Pick<TableColumn, 'precision' | 'steady'>): string {
  const number = Number(value);
  if (!precision || value === '' || !Number.isFinite(number)) return value;
  if (!steady) return String(Number(number.toPrecision(precision)));
  // The 0 before the point counts as a digit, so a value that passes 1 keeps its width.
  const size = Math.abs(number);
  return size < 1 && (size >= 1e-3 || !size) ? number.toFixed(precision - 1) : number.toPrecision(precision);
}
