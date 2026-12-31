import { targetOf, type CaseDocument, type ElementRef, type ElementTarget } from 'formats';
import type { Row, Rows } from 'latkit';

/** The dataset a case is drawn from. Its row ids are element identities, so a hit names its element directly. */
export const dataset = 'case';

/** The table that holds the elements of `target`: every bus in one, and each device class its own. */
export function tableOf(target: ElementTarget): string | null {
  if (target.collection === 'signals') return 'Signal';
  if (target.collection === 'buses') return 'Bus';
  return target.class && target.class !== 'Bus' && target.class !== 'Signal' ? target.class : null;
}
/** The elements a table holds, whose fields it writes. */
export const targetOfTable = (table: string): ElementTarget => table === 'Bus' ? { collection: 'buses' } : table === 'Signal' ? { collection: 'signals' }
  : { collection: 'devices', class: table };
export const refOf = (row: Pick<Row, 'table' | 'id'>): ElementRef => ({ collection: targetOfTable(row.table).collection, id: String(row.id) });
export function rowsOf(document: CaseDocument, ref: ElementRef | null): Rows[] {
  const row = ref && document.get(ref), table = row && tableOf(targetOf(row));
  return table ? [{ data: dataset, table, ids: [row.ref.id] }] : [];
}
