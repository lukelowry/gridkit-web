import { fileOf, folderOf, LibraryError, resolve, type Item, type LibraryCase, type LibraryFile } from '../library.js';
import { studyIssues, studySchema, studySettings, type Study } from './study.js';

type InputFiles = { readonly case: string; readonly state?: string | undefined };

/**
 * `study` as a solver file to keep beside its case, naming `files` as they are named there: GridKit runs it as it is.
 */
export function studyDownload(study: Study, files: InputFiles) {
  const stem = files.case.replace(/\.case\.json$/, '');
  const settings = { ...solverFile(study, files), output_file: `${stem}.results.csv`, output_format: 'csv' };
  return { file: `${stem}.solver.json` as const, write: JSON.stringify(settings, null, 2) };
}

/**
 * `study` as the solver file of a run of `files`, using the same defaults for execution and download.
 */
export function solverFile(study: Study, files: InputFiles) {
  return { ...studySettings(study), system_model_file: files.case, ...files.state !== undefined && { state_file: files.state } };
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

/** Opens an uploaded solver file against the files selected with it. */
export async function openSolverFile(file: File, items: readonly Item[]):
  Promise<{ readonly entry: LibraryCase; readonly state: LibraryFile | null; readonly study: Study }> {
  const { study, files: { system_model_file: model, state_file: state, ...others } } = parseSolverFile(await file.text());
  const unknown = Object.keys(others);
  if (unknown.length) throw new Error(`${file.name} names files the UI does not run: ${unknown.join(', ')}.`);
  if (model === undefined) throw new Error(`${file.name} names no case.`);
  const casePath = resolve(file.name, model);
  const entry = folderOf('', items).cases.find(entry => entry.path === casePath);
  if (!entry) throw new LibraryError('missing', `${model} was not opened with ${file.name}.`);
  if (state === undefined) return { entry, state: null, study };
  const statePath = resolve(file.name, state), item = items.find(item => item.name === statePath);
  const found = item && fileOf('', item);
  if (found?.kind !== 'state') throw new LibraryError('missing', `${state} is not a state file opened with ${file.name}.`);
  return { entry, state: found, study };
}
