import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { monitorClasses, withInputs, type Models, type SolverFile, type WantedOutput } from 'formats';
import { blocksOf, type RecordedFields } from 'solver';
import { packed, parseCase } from 'formats/test/files.ts';
import { testDocument } from 'formats/test/inputs.ts';

const at = join(import.meta.dirname, '../../../library/cases');
const json = async (...path: string[]) => JSON.parse(await readFile(join(at, ...path), 'utf8')) as unknown;
export const libraryCase = (name: string) => readFile(join(at, name, `${name}.case.json`), 'utf8');
export const libraryState = (name: string) => json(name, 'states', `${name}.state.json`) as Promise<{ buses: Record<string, { Vr: number; Vi: number }> }>;
export const libraryPartition = (name: string) => json(name, 'partitions', `${name}.partition.json`);

/** The columns a run records of `variable` of each element of a class, by ID. */
export function columnsOf(fields: RecordedFields, kind: string, variable: string) {
  const block = blocksOf(fields).find(block => block.class === kind && block.variable === variable)!;
  return new Map(block.ids.map((id, i) => [id, block.first + i]));
}

/** A run of a case beside its other inputs, recording every advertised monitor unless it picks its own. `columns` counts what it records. */
export function studyOf(text: string, models: Models, settings: SolverFile, { outputs, ...inputs }: { outputs?: readonly WantedOutput[]; state?: unknown; partition?: unknown } = {}) {
  const source = parseCase(text), document = testDocument(source, models);
  const wanted = outputs ?? [...models].flatMap(model => model.monitors.map(({ name }) => ({ collection: 'devices' as const, class: model.class, output: name })));
  const given = Object.entries({ case: source, ...inputs }).map(([kind, value]) => [kind, `study.${kind}.msgpack`, new Blob([packed(value)])] as const);
  const { selection, columns } = monitorClasses(document, wanted, undefined);
  return { document, columns, input: {
    solver: { ...withInputs(settings, Object.fromEntries(given.map(([kind, name]) => [kind, name]))), monitors: selection! } as SolverFile,
    files: Object.fromEntries(given.map(([, name, file]) => [name, file])), baseHz: 60, events: [],
  } };
}
