import { fileOf, folderOf, LibraryError, parentOf, resolve, type Library, type LibraryCase, type LibraryFile } from '../library.js';
import { runDefaults, studyIssues, studySchema, type Study } from './study.js';

/**
 * `study` as a solver file to keep beside its case, naming `files` as they are named there: GridKit runs it as it is, and the
 * library opens it again.
 */
export function studyDownload(study: Study, files: { readonly case: string; readonly state?: string | undefined }) {
  const stem = files.case.replace(/\.case\.json$/, '');
  return { file: `${stem}.solver.json` as const, text: JSON.stringify({ system_model_file: files.case,
    ...files.state !== undefined && { state_file: files.state }, output_file: `${stem}.results.csv`, ...study }, null, 2) };
}

/**
 * `study` as the solver file of a run of `files`, each by name: its case, and the state it starts from where it has one. GridKit's
 * own defaults stand where the study leaves them blank.
 */
export function solverFile(study: Study, files: { readonly case: string; readonly state?: string | undefined }) {
  // IDA's own limit is 500 steps between outputs; unless the study sets one, it takes what it needs.
  return { events: [], ...structuredClone(study),
    rel_tol: study.rel_tol ?? runDefaults.rel_tol, abs_tol: study.abs_tol ?? runDefaults.abs_tol, max_steps: study.max_steps ?? runDefaults.max_steps,
    system_model_file: files.case, ...files.state !== undefined && { state_file: files.state } };
}

/** A solver file as the UI takes it: the study it edits, and the files it names, by key. Output location and format belong to the engine. */
export function parseSolverFile(text: string): { readonly study: Study; readonly files: Readonly<Record<string, string>> } {
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a solver file object.');
  const files: Record<string, string> = {}, settings: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === 'output_file' || key === 'output_format') continue;
    if (key.endsWith('_file') && typeof item === 'string') files[key] = item; else settings[key] = item;
  }
  const issues = studyIssues(settings);
  if (issues.length) throw new Error(issues.map(issue => `${issue.path.join('.') || 'solver file'}: ${issue.message}`).join('\n'));
  return { study: studySchema.parse(settings), files };
}

/** What the solver file `file` runs, found beside it in `library`: the case it names, the state it starts from, and its study. */
export async function openSolverFile(library: Library, file: LibraryFile, signal?: AbortSignal):
  Promise<{ readonly case: LibraryCase; readonly state: LibraryFile | null; readonly study: Study }> {
  const { study, files: { system_model_file: model, state_file: state, ...others } } = parseSolverFile(await (await library.read(file.path, { signal })).text());
  const unknown = Object.keys(others);
  if (unknown.length) throw new Error(`${file.stem} names files the UI does not run: ${unknown.join(', ')}.`);
  if (model === undefined) throw new Error(`${file.stem} names no case.`);
  const casePath = resolve(file.path, model), folder = parentOf(casePath), items = await library.list(folder, signal);
  const entry = folderOf(folder, items).cases.find(entry => entry.path === casePath);
  if (!entry) throw new LibraryError('missing', `${file.stem} names ${model}, which is not a case beside it.`);
  if (state === undefined) return { case: entry, state: null, study };
  const statePath = resolve(file.path, state), at = parentOf(statePath);
  const found = (at === folder ? items : await library.list(at, signal))
    .map(item => fileOf(at, item)).find(item => item?.path === statePath && item.kind === 'state');
  if (!found) throw new LibraryError('missing', `${file.stem} names ${state}, which is not a state beside it.`);
  const { path, stem, size, modified } = found;
  return { case: entry, state: { path, stem, size, modified }, study };
}
