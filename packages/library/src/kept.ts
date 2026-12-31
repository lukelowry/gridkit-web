import { caseEntry, libraryFile, type CaseInput, type LibraryCase, type Reading } from './library.ts';

/** A case read, as a page can store it: with the files of those inputs it has read too. */
export interface KeptCase {
  readonly folder: string;
  readonly file: File;
  readonly inputs: Readonly<Record<CaseInput, readonly KeptInput[]>>;
}
interface KeptInput { readonly reference: string; readonly size: number; readonly file?: File | undefined }

/** `entry`, read from `file`, as a page can store it, with its inputs as they are now. */
export function keepCase({ folder }: LibraryCase, file: File, { state, partition }: LibraryCase['inputs']): KeptCase {
  const kept = (files: LibraryCase['inputs'][CaseInput]) => files.map(({ reference, size, file }) => ({ reference, size, file }));
  return { folder, file, inputs: { state: kept(state), partition: kept(partition) } };
}
/** The case `kept` holds. `read` finds an input whose file it does not. */
export function keptCase({ folder, file, inputs: { state, partition } }: KeptCase,
  read: (kind: CaseInput, reference: string, reading?: Reading) => Promise<File>): LibraryCase {
  const listed = (kind: CaseInput, files: readonly KeptInput[]) => files.map(({ reference, size, file }) =>
    libraryFile(reference, size, async reading => file ?? read(kind, reference, reading), file));
  return { ...caseEntry(libraryFile(file.name, file.size, async () => file, file), folder),
    inputs: { state: listed('state', state), partition: listed('partition', partition) } };
}
