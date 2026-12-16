export type {
  Solver, Engine, Run, RunId, RunState, RunUpdate, Failure, Progress, ArtifactName, Artifact,
  TimeRange, SolverFile, NamedFile,
} from './solver.js';
export { SolverError, isTerminal, runStates } from './solver.js';
export type { ResultReader, RowsQuery, RowsReply } from './results.js';
export { openReader } from './transport/reader.js';
export { connectService } from './http/index.js';
export { client } from './transport/client.js';
export { serve, inThread, type Backend, type Report } from './transport/server.js';
export { answer } from './transport/reply.js';
export { checkRows, maxReadBytes, type RunStatus, type Reply, type SampleWindow } from './transport/protocol.js';
export { sessionStorageBytes } from './storage/memory.js';
export { rowFiles, sessionDirectories, storageUnavailable } from './storage/opfs.js';
export { RowStore, expired, timeRange, type Blocks, type RowFile } from './storage/rows.js';
export { solverConfigSchema, type SolverConfig } from './solver.js';
export type { Formats, Study, StudyFiles, StudyEdit, StudyEvent, StudyIssue, StudyTargets, InputKind, ReadInput, Action, Field } from './study.js';

// Shared network data.
export { collections, freezeJson, freeze } from './model/case.js';
export type { Bus, Case, Device, ElementRef, JsonObject, Signal } from './model/case.js';

// The immutable case document: indexed elements, stable identities and native connections.
export { CaseDocument, identifierOf } from './model/document.js';
export type {
  CaseFields, ConnectedDevice, Connection, ElementRecord, Position, Space,
} from './model/document.js';
export { branch, nominalVoltage, portsOf } from './model/connections.js';
export type { NetworkModel, PortDefinition, Ports } from './model/connections.js';

// Each element's fields, by path, and what kinds of values they hold across the case.
export { busDisplayLabel, busName, elementFields, equal, record, targetKey, targetOf } from './model/fields.js';
export type { ElementTarget, FieldInfo } from './model/fields.js';

export { stateFields, stateOf } from './model/state.js';
export type { State, StateIssue } from './model/state.js';

export { indexFile, indexedDocument, caseFields, type CaseReader, type CaseIssue, type ReadinessIssue, type FileIndex, type RowOffsets } from './model/case-file.js';
export { Models, solverInfoSchema, type Model } from './model/models.js';
export type { Partition } from './model/partition.js';
export { outputIds, recordableOutputs, type Channel, type WantedOutput } from './model/recording.js';
