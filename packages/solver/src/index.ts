export type {
  Solver, Engine, CaseFormat, Run, RunId, RunState, RunUpdate, Failure, Progress, ArtifactName, Artifact,
  TimeRange, SolverFile, NamedFile,
} from './solver.js';
export { SolverError, isTerminal } from './solver.js';
export type { ResultReader, RowsQuery, RowsReply } from './results.js';
export { openReader } from './transport/reader.js';
export { Models, type Model } from './model/models.js';
export { caseReader } from './model/reader.js';
export { studyFormat } from './study/study.js';
export { connectWasm } from './wasm/index.js';
export { connectService } from './http/index.js';
export { maxReadBytes } from './transport/protocol.js';
export { sessionStorageBytes } from './storage/memory.js';
export { rowFiles, sessionDirectories, storageUnavailable } from './storage/opfs.js';
export { RowStore, timeRange, type RowFile } from './storage/rows.js';
export { solverConfigSchema, type SolverConfig } from './solver.js';
export { inputOf, parseSolverFile, withInputs } from './study/files.js';
export type { Study, StudyFiles, Schedule, EventEdit, StudyEvent, StudyIssue, StudyTargets, InputKind, ReadInput, Action, Field } from './study/study.js';

// Shared network data.
export { collections, freezeJson, freeze } from './model/case.js';
export type { Bus, Case, Device, ElementRef, JsonObject, Signal } from './model/case.js';

// The immutable case document: indexed elements, stable identities and native connections.
export { CaseDocument, identifierOf, type CaseFields } from './model/document.js';
export type {
  ConnectedDevice, Connection, ElementRecord, Position, Space,
} from './model/document.js';
export { branch, nominalVoltage, portsOf } from './model/connections.js';
export type { NetworkModel, PortDefinition, Ports } from './model/connections.js';

// Each element's fields, by path, and what kinds of values they hold across the case.
export { busDisplayLabel, busName, elementFields, equal, record, targetKey, targetOf } from './model/fields.js';
export type { ElementTarget, FieldInfo } from './model/fields.js';

export { stateFields, stateOf } from './model/state.js';
export type { State, StateIssue } from './model/state.js';

export { openDocument, caseFormat, caseStem, caseModels, caseFields, indexFile, indexedDocument, type CaseReader, type StateReader, type CaseIssue, type ReadinessIssue, type FileIndex, type RowOffsets } from './model/case-file.js';
export type { Partition } from './model/partition.js';
export { outputIds, recordableOutputs, type Channel, type WantedOutput } from './model/recording.js';
