import { resolve, type CaseDocument, type Library } from '@gridkit/library';
import { compile, fileTag, switchable, type NamedFile, type StateFile, type WantedOutput } from '@gridkit/library/gridkit';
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

export type ReadInput = (reference: string) => Promise<NamedFile>;

/** Resolve other inputs beside this case. Their content names and bytes are shared by repeat runs. */
export function caseInputs(library: Library, casePath: string): ReadInput {
  const inputs = new Map<string, Promise<NamedFile>>();
  return reference => {
    const path = resolve(casePath, reference);
    let input = inputs.get(path);
    if (!input) {
      input = library.read(path).then(async file => ({ name: `${await fileTag(file)}.json`, open: () => file }));
      inputs.set(path, input);
      void input.catch(() => inputs.delete(path));
    }
    return input;
  };
}

/**
 * Where a run of the case `caseName` finds each file its solver file names: `file`, the case as compiled for the run; the state
 * chosen; and any other input beside the case.
 */
export function runFiles(caseName: string, file: NamedFile, state: StateFile | null, readInput?: ReadInput) {
  return async (key: string, reference: string): Promise<NamedFile> => {
    if (key === 'system_model_file') {
      if (resolve('', reference) !== caseName) throw new Error(`Open the case named by system_model_file: ${reference}.`);
      return file;
    }
    if (key === 'state_file' && state) {
      if (resolve('', reference) !== resolve('', state.reference)) throw new Error(`The selected state does not match ${reference}.`);
      return { name: await state.name(), open: state.open };
    }
    if (!readInput) throw new Error(`Open ${reference} with the solver file.`);
    return readInput(reference);
  };
}
