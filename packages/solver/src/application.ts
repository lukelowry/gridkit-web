import { z } from 'zod';
import type { Solver, SolverFile, NamedFile } from './types.js';
import type { CaseDocument, ElementRecord } from './model/document.js';
import type { Channel, WantedOutput } from './model/recording.js';
import type { CaseReader } from './model/case-file.js';
import type { ElementRef } from './model/case.js';
import type { State, StateIssue } from './model/state.js';
import type { Partition } from './model/partition.js';

export interface ReadinessIssue { readonly field: string; readonly message: string }
export interface CaseIssue extends ReadinessIssue { readonly ref: ElementRef | null }

const location = z.string().trim().min(1);
export const solverConfigSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('service'), base: location }),
  z.strictObject({ kind: z.literal('wasm'), module: location }),
]);
export type SolverConfig = z.infer<typeof solverConfigSchema>;

export interface StudyIssue {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

export interface StudyTargets {
  buses: ReadonlyMap<number, ElementRecord<'buses'>>;
  branches: ReadonlyMap<string, ElementRecord<'devices'>>;
}

export interface SimulationEvent {
  [key: string]: unknown;
  type: string;
  time: number;
}

export interface Field {
  key: string;
  label: string;
  unit: string;
  group: string;
  min?: number | undefined;
  max?: number;
  step: string;
}

export interface Action {
  label: string;
  icon: 'fault' | 'undo' | 'line-open' | 'line-close' | 'solver';
  target: 'bus' | 'branch';
  add?: string;
  command?: string;
  fields?: readonly { key: string; label: string; unit: string; issue: string }[];
}

/** An application translates its files and engine protocol into the shared network and run model. */
export interface SolverApplication extends CaseReader {
  connect(config: SolverConfig, base: URL, signal: AbortSignal): Promise<Solver | null>;
  parseState(text: string): State;
  stateIssues(document: CaseDocument, state: State): StateIssue[];
  offlineDevices(state: State): readonly string[];
  parsePartition(text: string, document: CaseDocument): Partition;
  caseReadiness(document: CaseDocument): CaseIssue[];
  monitoredOutputs(document: CaseDocument): ReadonlyMap<string, ReadonlySet<string>>;
  compile(document: CaseDocument, wanted: readonly WantedOutput[]): { channels: readonly Channel[]; file: NamedFile };
  readonly inputs: Record<'case' | 'state' | 'partition', string>;
  readonly fields: readonly Field[];
  readonly initialization?: { key: string; label: string; options: readonly string[] };
  readonly actions: Readonly<Record<string, Action>>;
  readonly targetKeys: Record<Action['target'], string>;
  readonly schedule: string;
  duration(study: SolverFile): number | undefined;
  defaultStudy(file?: string, state?: string, partition?: string): SolverFile;
  parseSolverFile(text: string): SolverFile;
  placeFiles(study: SolverFile, read: (key: string, reference: string) => Promise<NamedFile>):
    Promise<{ settings: SolverFile; files: NamedFile[] }>;
  studyTargets(document: CaseDocument): StudyTargets;
  studyIssues(study: SolverFile, targets: StudyTargets): StudyIssue[];
  issueLabel(issue: StudyIssue): string;
  editableEvent(value: unknown): value is SimulationEvent;
  targetOf(event: SimulationEvent, targets: StudyTargets): string | undefined;
  quickAction(row: ElementRecord): string | null;
  switchable(row: ElementRecord): boolean;
  switching(event: SimulationEvent): { device: string; online: boolean } | null;
  eventFor(type: string, time: number, row?: ElementRecord): SimulationEvent;
  actionTime(study: SolverFile): number;
  withEvent(study: SolverFile, type: string, row: ElementRecord): SolverFile;
  withOnlyEvent(study: SolverFile, type: string, row: ElementRecord): SolverFile;
}
