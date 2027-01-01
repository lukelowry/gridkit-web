import type { OpenCase } from 'case';
import { openTestCase, smallCase } from 'case/test/case.ts';
import { defaultStudy, type Models, type SolverFile, type WantedOutput } from 'formats';
import { packedFile } from 'formats/test/files.ts';
import { pickedCases, type LibraryCase } from 'library';
import { onTestFinished } from 'vitest';
import { MonitorPlan, StudyEditor, StudyInputs } from 'study';

export const stateFile = (name: string, buses: object = { 1: { Vr: 1, Vi: 0 } }) => packedFile(name, { header: {}, buses });
export const partitionFile = (name: string, leaf = 'All') => packedFile(name, { name: leaf, internal: [1, 2] });

/** The small case, as it is listed beside `files`. */
export const listed = (...files: File[]) => pickedCases([smallCase(), ...files])[0]!;

interface Options {
  readonly source?: LibraryCase; readonly file?: SolverFile; readonly opened?: OpenCase; readonly value?: unknown; readonly models?: Models;
  readonly mapped?: () => readonly WantedOutput[];
}
/** The small case open with the study its solver file `file` holds, closed with the test. */
export async function openStudy({ source = listed(), file = defaultStudy({ case: source.name, state: source.inputs.state[0]?.reference }), value, models, mapped = () => [], ...options }: Options = {}) {
  const opened = options.opened ?? await openTestCase(value, models);
  const study = new StudyEditor(opened, file), inputs = new StudyInputs(study, source);
  const plan = new MonitorPlan(study, mapped);
  onTestFinished(() => inputs.close());
  return { opened, study, inputs, plan, source };
}
