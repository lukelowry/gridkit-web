import type { ElementRef } from './case.js';
import type { CaseDocument } from './document.js';
import type { ElementTarget } from './fields.js';

/** Shared output IDs. An engine's column names are independent of these IDs. */
export const outputIds = {
  voltage: 'Vm',
  angle: 'Va',
  speedDeviation: 'omega',
} as const;

/** An output of the elements `target` names that a view reads: a run records it beside what it always records. */
export interface WantedOutput extends ElementTarget { readonly output: string }

/** One output of one element, and the column containing its samples. */
export interface Channel {
  readonly column: string;
  readonly element: ElementRef;
  readonly output: string;
  readonly label: string;
  readonly description?: string;
  readonly unit: string;
  readonly class?: string | undefined;
}

export function recordableOutputs(document: CaseDocument, target: ElementTarget) {
  if (target.collection === 'buses') return document.network.busMonitors;
  return target.collection === 'devices' && target.class ? document.models?.get(target.class)?.monitors ?? [] : [];
}
