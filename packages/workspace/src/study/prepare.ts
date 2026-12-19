import { inputOf, studyFormat, withInputs, type NamedFile, type ReadInput, type Solver, type SolverFile, type WantedOutput } from 'solver';
import { basename, resolve, type FileSource } from 'library';
import type { OpenCase } from '../case/open.svelte.js';
import { checkCase } from './files.js';
import { digest } from 'solver/messagepack';
import type { StudyInput } from './inputs.js';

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

export type ReadFile = (path: string) => Promise<NamedFile>;

/** Cache input files by resolved path across runs of the same case. */
export function caseInputs(source: FileSource, signal?: AbortSignal): ReadFile {
  const inputs = new Map<string, Promise<NamedFile>>();
  return path => {
    let input = inputs.get(path);
    if (!input) {
      input = source.read(path, { signal }).then(async file => {
        if ('data' in file) throw new Error('Expected a JSON input for ' + path + '.');
        return { name: `${await digest(new Uint8Array(await file.arrayBuffer()))}.json`, open: () => file };
      });
      inputs.set(path, input);
      void input.catch(() => inputs.delete(path));
    }
    return input;
  };
}

/** Resolve solver inputs beside the open case. Keep the original case and selected inputs. */
export function runFiles(casePath: string, opened: OpenCase, state: StudyInput<'state'> | null, partition: StudyInput<'partition'> | null, readInput?: ReadFile): ReadInput {
  return async (key, reference) => {
    if (key === 'case') {
      checkCase(casePath, reference);
      return opened.input;
    }
    const path = resolve(casePath, reference);
    if (key !== 'other') {
      const input = key === 'state' ? state : partition;
      if (!input || path !== resolve(casePath, input.reference))
        throw new Error(`The selected ${key} does not match ${reference}.`);
      return input.solverFile();
    }
    if (!readInput) throw new Error(`Open ${reference} with the solver file.`);
    return readInput(path);
  };
}

export async function prepare(client: Solver, endpoint: string, { opened, wanted, study, casePath, initial, partition, readInput }: RunRequest) {
  const selection = study.monitored_variables;
  const layout = opened.recording(endpoint, {
    selection, wanted: selection === undefined ? wanted(endpoint) : [],
    models: client.models,
  });
  const inputs = await studyFormat.prepare(
    inputOf(study, 'case') === undefined ? withInputs(study, { case: basename(casePath) }) : study,
    runFiles(casePath, opened, initial?.file ?? null, partition ?? null, readInput));
  inputs.settings.monitored_variables = layout.recording.monitored_variables;
  return { ...layout, ...inputs };
}
