import type { CaseDocument } from '@gridkit/library';
import { compile, switchable, type WantedOutput } from '@gridkit/library/gridkit';
import { tableCounts, tableRows, targetOfTable } from '../rendering/data.js';
import { tableOfChannel } from './channels.js';

export type RecordingTables = ReadonlyMap<string, { readonly ids: readonly string[]; readonly first: number }>;

/** The solver input and the row identities the views need to display its recording. */
export function compileRun(document: CaseDocument, wanted: readonly WantedOutput[]) {
  const { channels, file } = compile(document, wanted);
  const recorded = new Set(channels.map(tableOfChannel));
  const tables = new Map<string, { ids: string[]; first: number }>();
  const places = new Map<string, number>();
  for (const [table, count] of tableCounts(document)) {
    const collection = targetOfTable(table).collection, first = places.get(collection) ?? 0;
    places.set(collection, first + count);
    if (recorded.has(table)) tables.set(table, { first, ids: tableRows(document, table).map(row => row.ref.id) });
  }
  const branches = new Map(document.rows('devices').filter(switchable).map(row => [String(row.value.id), row.ref.id]));
  return { channels, file, branches, tables };
}
