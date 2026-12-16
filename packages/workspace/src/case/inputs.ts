import { resolve, studyInput, type Library, type StudyInput } from 'library';
import { type SolverFile } from 'solver';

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
  inputs: Record<Kind, string>, kind: K, study: SolverFile, path: string, library: Library | undefined,
  files: readonly StudyInput<K>[], current: StudyInput<K> | null,
) {
  const key = inputs[kind], ref = study[key];
  if (!Object.hasOwn(study, key)) return { file: null, error: '' };
  if (typeof ref !== 'string' || !ref.trim())
    return { file: null, error: key + ' must name a file.' };

  const target = resolve(path, ref);
  const matches = (item: StudyInput<K>) => resolve(path, item.reference) === target;
  const file = files.find(matches) ?? (current && matches(current) ? current : null)
    ?? (library ? studyInput(kind, library, target, path) : null);
  return { file, error: file ? '' : 'Open ' + ref + ' with the case.' };
}
