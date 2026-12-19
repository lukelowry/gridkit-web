import { caseModels, type Solver, branch, type CaseDocument, type NamedFile, caseReader, type WantedOutput, type ReadInput } from 'solver';
import { checkCase } from './files.js';
import { fileTag, type StudyInput } from './inputs.js';
import { resolve, type FileSource } from 'library';
import { tableCounts, tableRows, targetOfTable } from '../domain/data.js';
import { tableOfChannel } from '../simulation/channels.js';

import type { OpenCase } from '../case/open.svelte.js';
import type { Compilation } from '../case/protocol.js';

/** Why the solver cannot simulate the models of the open case. Empty when it can. */
export function unsupportedReason({ format, summary }: OpenCase, client: Solver): string {
  const offer = client.formats.get(format);
  if (!offer) return 'This solver cannot read this case format.';
  if (offer.positiveBusNumbers && !summary.positiveBusNumbers) return 'Bus numbers must be positive integers.';
  if (offer.synchronousReference) {
    if (summary.infiniteBus) return 'This solver needs a synchronous reference machine instead of an infinite bus.';
    if (!summary.parameters.has('Genrou') && !summary.parameters.has('Gensal')) return 'This solver needs a Genrou or Gensal reference machine.';
  }
  const models = caseModels(format, offer.models);
  for (const [kind, ranges] of summary.parameters) {
    const model = models.get(kind);
    if (!model) return `Unsupported model: ${kind}.`;
    for (const { name, only, positive } of model.parameters) {
      const range = ranges.get(name);
      if (!range) continue;
      if (only !== undefined && range.some(value => value !== only)) return `${kind} needs ${name} = ${only}.`;
      if (positive && range[0] <= 0) return `${kind} needs ${name} > 0.`;
    }
  }
  return '';
}

/** Reuse the inspection document when possible. Other registries interpret the same case rows. */
export function compilation(opened: OpenCase, client: Solver, wanted: readonly WantedOutput[]): Compilation {
  const format = client.formats.get(opened.format);
  if (!format) throw new Error('This solver cannot read this case format.');
  const { models } = format;
  if (opened.document.models.equals(models)) return { wanted };
  return { wanted, registry: { revision: client.revision, models: [...caseModels(opened.format, models)] } };
}

export type RecordingTables = ReadonlyMap<string, { readonly ids: readonly string[]; readonly first: number }>;

/** The solver input and the row identities the views need to display its recording. */
export function compileRun(document: CaseDocument, wanted: readonly WantedOutput[]) {
  const { channels, file } = caseReader.compile(document, wanted);
  const recorded = new Set(channels.map(tableOfChannel));
  const tables = new Map<string, { ids: string[]; first: number }>();
  const places = new Map<string, number>();
  for (const [table, count] of tableCounts(document)) {
    const collection = targetOfTable(table).collection, first = places.get(collection) ?? 0;
    places.set(collection, first + count);
    if (recorded.has(table)) tables.set(table, { first, ids: tableRows(document, table).map(row => row.ref.id) });
  }
  const branches = new Map(document.rows('devices').filter(branch.matches).map(row => [String(row.value.id), row.ref.id]));
  return { channels, file, branches, tables };
}

export type ReadFile = (path: string) => Promise<NamedFile>;

/** Cache input files by resolved path across runs of the same case. */
export function caseInputs(source: FileSource, signal?: AbortSignal): ReadFile {
  const inputs = new Map<string, Promise<NamedFile>>();
  return path => {
    let input = inputs.get(path);
    if (!input) {
      input = source.read(path, { signal }).then(async file => ({ name: `${await fileTag(file)}.json`, open: () => file }));
      inputs.set(path, input);
      void input.catch(() => inputs.delete(path));
    }
    return input;
  };
}

/** Resolve solver inputs beside the open case. Use its compiled bytes and the selected inputs' bytes. */
export function runFiles(casePath: string, file: NamedFile, state: StudyInput<'state'> | null, partition: StudyInput<'partition'> | null, readInput?: ReadFile): ReadInput {
  return async (key, reference) => {
    if (key === 'case') {
      checkCase(casePath, reference);
      return file;
    }
    const path = resolve(casePath, reference);
    if (key !== 'other') {
      const input = key === 'state' ? state : partition;
      if (!input || path !== resolve(casePath, input.reference))
        throw new Error(`The selected ${key} does not match ${reference}.`);
      return { name: await input.name(), open: input.open };
    }
    if (!readInput) throw new Error(`Open ${reference} with the solver file.`);
    return readInput(path);
  };
}
