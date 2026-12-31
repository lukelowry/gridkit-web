import type { SolverFile } from 'formats';
import { keptCase, type KeptCase } from 'library';
import { traceSchema, usual, type TraceKeys } from 'monitor';
import { mappingsSchema, type Mappings } from 'network';
import { z } from 'zod';
import type { ChosenCase } from './chosen.js';
import type { Workspace } from './workspace.svelte.js';

/** What a case opens again from: the files read of it, and what its user set. What a run recorded is not kept. */
export interface Kept { readonly case: KeptCase; readonly study: SolverFile; readonly mappings: Mappings; readonly plot: TraceKeys }

const file = z.instanceof(File), inputs = z.array(z.object({ reference: z.string(), size: z.number(), file: file.optional() }));
// Another version of the page may have kept it. Mappings and a plot this one does not know are left out.
const schema: z.ZodType<Kept> = z.object({
  case: z.object({ folder: z.string(), file, inputs: z.object({ state: inputs, partition: inputs }) }),
  study: z.record(z.string(), z.unknown()),
  mappings: mappingsSchema.catch({}),
  plot: traceSchema.catch(usual),
});

/** The case `value` keeps, as it was. An input not read by then is found in the library again. */
export function caseKept(value: unknown, find: Workspace['find']): ChosenCase {
  const kept = schema.safeParse(value).data;
  if (!kept) throw new Error('The last case could not be opened again.');
  const { folder, file: { name } } = kept.case;
  return { study: kept.study, mappings: kept.mappings, plot: kept.plot, entry: keptCase(kept.case, async (kind, reference, reading) => {
    const { inputs } = await find(entry => entry.folder === folder && entry.name === name, name);
    const input = inputs[kind].find(input => input.is(reference));
    if (!input) throw new Error(`${reference} is not in the library.`);
    return input.open(reading);
  }) };
}
