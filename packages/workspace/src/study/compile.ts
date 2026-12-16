import type { CaseDocument, NamedFile, SolverApplication, WantedOutput } from 'solver';
import { fileTag, resolve, type Library, type StudyInput } from 'library';
import { tableCounts, tableRows, targetOfTable } from '../domain/data.js';
import { tableOfChannel } from '../simulation/channels.js';

export type RecordingTables = ReadonlyMap<string, { readonly ids: readonly string[]; readonly first: number }>;

/** The solver input and the row identities the views need to display its recording. */
export function compileRun({ compile, switchable }: SolverApplication, document: CaseDocument, wanted: readonly WantedOutput[]) {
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

export type ReadInput = (path: string) => Promise<NamedFile>;

/** Cache library files by resolved path across runs of the same case. */
export function caseInputs(library: Library): ReadInput {
  const inputs = new Map<string, Promise<NamedFile>>();
  return path => {
    let input = inputs.get(path);
    if (!input) {
      input = library.read(path).then(async file => ({ name: `${await fileTag(file)}.json`, open: () => file }));
      inputs.set(path, input);
      void input.catch(() => inputs.delete(path));
    }
    return input;
  };
}

/** Resolve solver inputs beside the open case. Use its compiled bytes and the selected inputs' bytes. */
export function runFiles({ inputs }: SolverApplication, casePath: string, file: NamedFile, state: StudyInput<'state'> | null, partition: StudyInput<'partition'> | null, readInput?: ReadInput) {
  return async (key: string, reference: string): Promise<NamedFile> => {
    const path = resolve(casePath, reference);
    if (key === inputs.case) {
      if (path !== casePath) throw new Error(`Open the case named by ${key}: ${reference}.`);
      return file;
    }
    if (key === inputs.state || key === inputs.partition) {
      const input = key === inputs.state ? state : partition;
      if (!input || path !== resolve(casePath, input.reference))
        throw new Error(`The selected ${key === inputs.state ? 'state' : 'partition'} does not match ${reference}.`);
      return { name: await input.name(), open: input.open };
    }
    if (!readInput) throw new Error(`Open ${reference} with the solver file.`);
    return readInput(path);
  };
}
