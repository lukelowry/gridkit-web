import type { NamedFile, SolverFile } from './solver.js';
import type { CaseDocument, ElementRecord } from './model/document.js';
import type { CaseReader } from './model/case-file.js';

export interface Formats {
  readonly reader: CaseReader;
  readonly study: Study;
}

export type InputKind = 'case' | 'state' | 'partition';
export type StudyFiles = Partial<Record<InputKind, string | null | undefined>>;
export type ReadInput = (kind: InputKind | 'other', reference: string) => Promise<NamedFile>;

export interface StudyIssue {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

export interface StudyTargets {
  buses: ReadonlyMap<number, ElementRecord<'buses'>>;
  branches: ReadonlyMap<string, ElementRecord<'devices'>>;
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

/** One event in the editor. Unknown events keep their place and stay editable as JSON. */
export interface StudyEvent {
  readonly type: string;
  readonly time: number | undefined;
  readonly target: unknown;
  readonly fields: Readonly<Record<string, unknown>>;
  readonly editable: boolean;
  readonly switching?: { readonly device: string; readonly online: boolean };
}

export type StudyEdit =
  | { kind: 'field'; index?: number | undefined; key: string; value: number | string | null | undefined }
  | { kind: 'action'; index: number; type: string; row: ElementRecord | undefined }
  | { kind: 'target'; index: number; row: ElementRecord }
  | { kind: 'remove'; index: number }
  | { kind: 'sort' };

export interface Study {
  readonly fields: readonly Field[];
  readonly initialization?: { key: string; label: string; options: readonly string[] };
  readonly actions: Readonly<Record<string, Action>>;
  create(inputs?: StudyFiles): SolverFile;
  parse(text: string): SolverFile;
  input(file: SolverFile, kind: InputKind): string | undefined;
  withInputs(file: SolverFile, changes: StudyFiles): SolverFile;
  prepare(file: SolverFile, read: ReadInput): Promise<{ settings: SolverFile; files: NamedFile[] }>;
  duration(file: SolverFile): number | undefined;
  events(file: SolverFile): StudyEvent[];
  scheduleError(file: SolverFile): string;
  edit(file: SolverFile, change: StudyEdit): SolverFile;
  targets(document: CaseDocument): StudyTargets;
  validate(file: SolverFile, targets: StudyTargets): { issues: StudyIssue[]; selected: (string | undefined)[] };
  issueLabel(issue: StudyIssue): string;
  quickAction(row: ElementRecord): string | null;
  switchable(row: ElementRecord): boolean;
  add(file: SolverFile, type: string, row: ElementRecord, mode: 'insert' | 'replace'): { file: SolverFile; index: number };
}
