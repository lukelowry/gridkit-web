import { caseModels, inputOf, studyFormat, withInputs, type NamedFile, type ReadInput, type Solver, type SolverFile, type WantedOutput } from 'solver';
import { basename, resolve, type FileSource } from 'library';
import type { OpenCase } from '../case/open.svelte.js';
import { checkCase } from './files.js';
import { fileTag, type StudyInput } from './inputs.js';

/** The state a run starts from: its file, which the solver is given, and its values, which the views read. */
export interface InitialState { readonly file: StudyInput<'state'>; readonly offline: readonly string[] }
/** A run of the open case's `study`, from `initial` or what the case itself holds, recording what the views read of it (`wanted`). */
export interface RunRequest {
  readonly opened: OpenCase;
  /** The open case's full path within its library. */
  readonly casePath: string;
  readonly initial: InitialState | null;
  readonly partition?: StudyInput<'partition'> | null;
  readonly study: SolverFile;
  wanted(endpoint: string): readonly WantedOutput[];
  /** Where it reads the inputs beside its case, when it was opened from a library. */
  readonly readInput?: ReadFile | undefined;
}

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

/** Resolve solver inputs beside the open case. Keep the original case and selected inputs. */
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

export async function prepare(client: Solver, endpoint: string, { opened, wanted, study, casePath, initial, partition, readInput }: RunRequest) {
  const format = client.formats.get(opened.format);
  if (!format) throw new Error('This solver cannot read this case format.');
  const selection = study.monitored_variables;
  const [{ monitored_variables, ...recording }, inputs] = await Promise.all([
    opened.recording(endpoint, {
      selection, wanted: selection === undefined ? wanted(endpoint) : [],
      ...!opened.document.models.equals(format.models) && {
        registry: { revision: client.revision, models: [...caseModels(opened.format, format.models)] },
      },
    }),
    studyFormat.prepare(
      inputOf(study, 'case') === undefined ? withInputs(study, { case: basename(casePath) }) : study,
      runFiles(casePath, opened.file, initial?.file ?? null, partition ?? null, readInput)),
  ]);
  inputs.settings.monitored_variables = monitored_variables;
  return { ...recording, ...inputs };
}
