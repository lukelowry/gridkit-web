import { basename } from '@gridkit/library';
import type { StudyInput } from '@gridkit/library/gridkit';

/** Makes a file into `output` and closes it; on failure, whoever gave `output` aborts it. */
export type Make = (output: WritableStream<Uint8Array>) => Promise<void>;
/** A file to download, as a run's artifacts are: written as it is saved, or served at `href`. */
export type Download = { readonly file: string } & ({ readonly write: string | Make } | { readonly href: string });

/** The original state or partition, byte for byte. */
export const inputDownload = (file: StudyInput<'state' | 'partition'>): Download =>
  ({ file: basename(file.path), write: async output => { await (await file.open()).stream().pipeTo(output); } });

/** `name` as any file system takes it. */
export const fileName = (name: string) => (name.trim() || 'untitled').replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_');
