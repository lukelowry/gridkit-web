import { inputReferences, type NamedFile } from '@gridkit/solver';
import { resolve, type CaseDocument, type Library } from '@gridkit/library';
import { compile, fileTag, switchable, type SolverFile, type StateFile, type WantedOutput } from '@gridkit/library/gridkit';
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

/** Replace portable references on an execution copy. The solver owns the recording destination. */
export async function prepareStudy(study: SolverFile, caseName: string, file: NamedFile,
  state: StateFile | null, readInput?: ReadInput) {
  const model = study.system_model_file;
  if (model !== undefined && (typeof model !== 'string' || resolve('', model) !== caseName))
    throw new Error(`Open the case named by system_model_file: ${String(model)}.`);
  const settings: SolverFile = { ...study, system_model_file: file.name };
  const files: NamedFile[] = [file];
  for (const [key, reference] of inputReferences(study)) {
    if (key === 'system_model_file') continue;
    if (typeof reference !== 'string' || !reference) throw new Error(`${key} must name an input file.`);
    let input: NamedFile;
    if (key === 'state_file' && state) {
      if (resolve('', reference) !== resolve('', state.reference)) throw new Error(`The selected state does not match ${reference}.`);
      input = { name: await state.name(), open: state.open };
    } else {
      if (!readInput) throw new Error(`Open ${reference} with the solver file.`);
      input = await readInput(reference);
    }
    settings[key] = input.name;
    files.push(input);
  }
  return { settings, files };
}
