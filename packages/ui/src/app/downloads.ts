import { serializeCase } from '@gridkit/library';
import { studyDownload, type StateFile } from '@gridkit/library/gridkit';
import { errorMessage } from '../ui/errors.js';
import { save, saveLink, write, type Download, type FileName } from '../ui/files.js';
import { announce, notify } from '../ui/toasts.svelte.js';
import type { CaseSession } from './session.svelte.js';

/** The open case, unchanged. */
export const caseDownload = (session: CaseSession): Download =>
  ({ file: session.file as FileName, write: output => write(output, new TextEncoder().encode(serializeCase(session.document.export()))) });

/** A state, byte for byte. */
export const stateDownload = (state: StateFile): Download =>
  ({ file: `${state.stem}.state.json`, write: async output => { await (await state.open()).stream().pipeTo(output); } });

/** The open case's study as a solver file naming its case and state by their own names, to keep beside them. */
export const solverDownload = (session: CaseSession): Download =>
  studyDownload(session.study, { case: session.file, state: session.state?.reference });

/**
 * Downloads `item`, which `what` names: says so once it is saved, and why not when it fails. Call it from the click that asks,
 * before any other await: the save picker needs that click.
 */
export async function download(item: Download, what: string) {
  try {
    if ('href' in item) saveLink(item.href, item.file);
    else if (!await save(item.file, item.write)) return;
    void announce(`${what} downloaded.`);
  } catch (cause) {
    notify(errorMessage(cause, `Could not download the ${what.toLowerCase()}.`));
  }
}
