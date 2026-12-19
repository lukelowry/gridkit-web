export type {
  Solver, Engine, CaseFormat, Run, RunState, RunUpdate, Progress, ArtifactName, Artifact,
  TimeRange, SolverFile, NamedFile,
} from './solver.js';
export { SolverError, isTerminal } from './solver.js';
export type { ResultReader, RowsQuery, RowsReply } from './results.js';
export { openReader, serveReader } from './transport/reader.js';
export { Models, type Model } from './model/models.js';
export { caseReader } from './model/reader.js';
export { studyFormat } from './study/study.js';
export { openSolver, type SolverSource } from './open.js';
export { inputOf, parseSolverFile, withInputs } from './study/files.js';
export type { StudyFiles, EventEdit, StudyEvent, StudyIssue, StudyTargets, InputKind, ReadInput } from './study/study.js';

// Shared network data.
export { collections, freezeJson, packCase } from './model/case.js';
export type { Case, ElementRef, JsonObject } from './model/case.js';

// The immutable case document: indexed elements, stable identities and native connections.
export { CaseDocument, identifierOf, type CaseFields } from './model/document.js';
export type {
  ConnectedDevice, Connection, ElementRecord, Position, Space,
} from './model/document.js';
export { branch, nominalVoltage, portsOf } from './model/connections.js';
export type { NetworkModel, PortDefinition } from './model/connections.js';

// Each element's fields, by path, and what kinds of values they hold across the case.
export { busDisplayLabel, busName, elementFields, equal, record, targetKey, targetOf } from './model/fields.js';
export type { ElementTarget, FieldInfo } from './model/fields.js';

export { stateFields, stateOf } from './model/state.js';
export type { State } from './model/state.js';

export { openDocument, caseModels, caseFields, indexFile, indexedDocument, type StateReader, type CaseIssue, type FileIndex } from './model/case-file.js';
export type { Partition } from './model/partition.js';
export { outputIds, recordableOutputs, type Channel, type Recording, type WantedOutput } from './model/recording.js';
