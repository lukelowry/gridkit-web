import type { ElementTarget } from 'formats';
import type { Quantity } from '../simulation/channels.js';
import type { Encoding } from '../network/encoding.js';
import type { ScaleDescription } from '../network/scales.js';
import type { Measure } from './measure.js';

export interface MappingGroup {
  id: string;
  name: string;
  rows: readonly MappingRow[];
}

export interface MappingSignal {
  id: string;
  label: string;
  unit?: string | undefined;
  description?: string | undefined;
  disabled?: boolean;
  later?: boolean;
}

/** The same choices drive the add menu and the expanded signal selector. */
export interface MappingRow {
  key: string;
  path: string;
  name: string;
  label: string;
  range: [number, number];
  source: ElementTarget | Quantity | 'time' | 'series';
  reads: readonly Measure[];
  nextRun: readonly string[];
  signalLabel(id: string): string;
  choices(): { label: string; items: MappingSignal[] }[];
  scale: ScaleDescription | null;
  choose(id: string): void;
  set(encoding: Encoding): void;
}

export type ScaledMapping = MappingRow & { scale: ScaleDescription };
export function hasScale(row: MappingRow): row is ScaledMapping { return row.scale !== null; }
