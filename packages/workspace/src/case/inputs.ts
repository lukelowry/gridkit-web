import { studyInput, type StudyInput } from '../study/inputs.js';
import { resolve, type Library } from 'library';
import type { SolverFile, Study } from 'solver';

type Kind = 'state' | 'partition';

/** A newly offered file replaces an earlier one at the same resolved path. */
export function choices<K extends Kind>(
  path: string, known: readonly StudyInput<K>[], added: readonly StudyInput<K>[],
) {
  if (!added.length) return known;
  const files = new Map<string, StudyInput<K>>();
  for (const file of [...known, ...added]) files.set(resolve(path, file.reference), file);
  return [...files.values()];
}

/** Resolve only metadata here. Inspection and submission share the same lazy file read. */
export function bindInput<K extends Kind>(
  format: Study, kind: K, study: SolverFile, path: string, library: Library | undefined,
  files: readonly StudyInput<K>[], current: StudyInput<K> | null,
) {
  let ref;
  try { ref = format.input(study, kind); }
  catch (cause) { return { file: null, error: (cause as Error).message }; }
  if (ref === undefined) return { file: null, error: '' };
  const target = resolve(path, ref);
  const matches = (item: StudyInput<K>) => resolve(path, item.reference) === target;
  const file = files.find(matches) ?? (current && matches(current) ? current : null)
    ?? (library ? studyInput(kind, library, target, path) : null);
  return { file, error: file ? '' : 'Open ' + ref + ' with the case.' };
}
