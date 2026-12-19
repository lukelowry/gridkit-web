import { inputOf, studyFormat, withInputs, type Solver, type SolverFile, type WantedOutput } from 'solver';
import { basename } from 'library';
import { caseFile, type OpenCase } from '../case/open.svelte.js';
import { compilation, runFiles, type ReadFile } from './compile.js';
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

export async function prepare(client: Solver, endpoint: string, { opened, wanted, study, casePath, initial, partition, readInput }: RunRequest) {
  const { name, ...recording } = await opened.compile(endpoint, compilation(opened, client, wanted(endpoint)));
  const inputs = await studyFormat.prepare(
    inputOf(study, 'case') === undefined ? withInputs(study, { case: basename(casePath) }) : study,
    runFiles(casePath, caseFile(opened, name), initial?.file ?? null, partition ?? null, readInput));
  return { ...recording, ...inputs };
}
