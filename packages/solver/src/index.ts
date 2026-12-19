export type {
  Solver, Engine, Run, RunState, RunUpdate, Progress, ArtifactName, Artifact,
  TimeRange, SolverFile, NamedFile,
} from './solver.js';
export { SolverError, isTerminal } from './solver.js';
export type { ResultReader, RowsQuery, RowsReply } from './results.js';
export { maxReadBytes } from './results.js';
export { sessionStorageBytes } from './storage/memory.js';
export { rowFiles, sessionDirectories, storageUnavailable } from './storage/opfs.js';
export { LiveRows } from './storage/recording.js';
export { RowStore, timeRange, type RowFile } from './storage/rows.js';
export { openReader, serveReader } from './transport/reader.js';
export { answerRequests, Requests, type Answering } from './requests.js';
export { Models, type Model } from './model/models.js';
export { caseReader } from './model/reader.js';
export { studyFormat } from './study/study.js';
export { openSolver } from './open.js';
export { inputOf, parseSolverFile, withInputs } from './study/files.js';
export type { StudyFiles, EventEdit, StudyEvent, StudyIssue, StudyTargets, InputKind, ReadInput } from './study/study.js';

// Shared network data.
export { collections, freezeJson } from './model/case.js';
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

export { readState, stateFields } from './model/state.js';
export type { State } from './model/state.js';

export { caseFields, indexFile, indexedDocument, type CaseIssue, type FileIndex } from './model/case-file.js';
export { readPartition, type Partition } from './model/partition.js';
export { outputIds, recordableOutputs, type Channel, type Monitors, type WantedOutput } from './model/monitors.js';
