import { readFile } from 'node:fs/promises';

const at = new URL('../../../library/IEEE39/', import.meta.url);
/** IEEE39 as GridKit keeps it, recording each bus's voltage as the UI's compile asks of every bus. */
export const model = (await readFile(new URL('IEEE39.case.json', at), 'utf8')).replaceAll('"mon": []', '"mon": ["Va", "Vm"]');
/** The state it starts from. */
export const state = JSON.parse(await readFile(new URL('IEEE39.state.json', at), 'utf8')) as { buses: Record<string, { Vr: number; Vi: number }> };
