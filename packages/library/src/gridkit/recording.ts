import { elementCatalog } from '../catalog.js';
import type { ElementRef } from '../case.js';
import type { CaseDocument, ElementRecord } from '../document.js';
import type { ElementTarget } from '../fields.js';

/** An output of the elements `target` names that a view reads: a run records it beside what it always records. */
export interface WantedOutput extends ElementTarget { readonly output: string }

/** One output of one element, and the column GridKit records it in. */
export interface Channel {
  readonly column: string;
  readonly element: ElementRef;
  readonly output: string;
  readonly label: string;
  readonly unit: string;
  readonly class?: string | undefined;
}

/** What a run records of a case: the outputs GridKit monitors of each element, and the column each is recorded in. */
export interface Recording {
  readonly channels: readonly Channel[];
  /** Each element's monitored outputs, by its identity: what GridKit reads as its `mon`. */
  readonly monitored: ReadonlyMap<string, readonly string[]>;
}

/** What a run can record of `row`: every output of its model. */
export const recordableOutputs = (row: ElementRecord) => elementCatalog.get(String(row.value.class))?.model.outputs ?? [];

/** What a run records of `row`: a bus's voltage, a device's speed and whatever its case monitors, and what `wanted` reads of it. */
function recordedOutputs(row: ElementRecord, wanted: readonly WantedOutput[]) {
  const requested = row.ref.collection === 'buses' ? ['Vm', 'Va'] : [...Array.isArray(row.value.mon) ? row.value.mon : [], 'omega'];
  for (const want of wanted)
    if (want.collection === row.ref.collection && (!want.class || want.class === String(row.value.class))) requested.push(want.output);
  return recordableOutputs(row).filter(output => requested.some(name => String(name).toLowerCase() === output.id.toLowerCase()));
}

/** What GridKit records of `document` for views that read `wanted`. Refuses a case whose columns it could not tell apart. */
export function recordingOf(document: CaseDocument, wanted: readonly WantedOutput[]): Recording {
  const channels: Channel[] = [], monitored = new Map<string, readonly string[]>();
  for (const collection of ['buses', 'devices'] as const) for (const row of document.rows(collection)) {
    const label = String(collection === 'buses' ? row.value.number : row.value.id);
    if (/[,\r\n]/.test(label)) throw new Error(`GridKit cannot record ${label}: identifiers cannot contain commas or newlines.`);
    const outputs = [...recordedOutputs(row, wanted)].sort((a, b) => a.id < b.id ? -1 : 1);
    monitored.set(row.ref.id, outputs.map(output => output.id));
    // GridKit writes every bus class's columns under Bus.
    const scope = collection === 'buses' ? 'Bus' : String(row.value.class);
    for (const { id, unit } of outputs) channels.push({ column: `${scope}_${label}_${id}`, element: row.ref, output: id, unit: unit ?? '', class: String(row.value.class), label });
  }
  if (new Set(channels.map(channel => channel.column)).size !== channels.length) throw new Error('GridKit cannot record two elements under one identifier.');
  return { channels, monitored };
}
