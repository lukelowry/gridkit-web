export type {
  Solver, Engine, Run, RunId, RunState, RunUpdate, Failure, Progress, ArtifactName, Artifact,
  ResultReader, RowsQuery, RowsReply, TimeRange, SolverFile, NamedFile,
} from './types.js';
export { SolverError, isTerminal, runStates, openReader } from './types.js';
export { client } from './client.js';
export { serve, inThread, type Backend, type Report } from './serve.js';
export { answer } from './reply.js';
export { checkRows, maxReadBytes, type RunStatus, type Reply, type SampleWindow } from './protocol.js';
export { RowStore, expired, rowFiles, timeRange, sessionStorageBytes, storageUnavailable, type Blocks, type RowFile } from './store.js';
export { solverConfigSchema } from './application.js';
export type { SolverApplication, SolverConfig, CaseIssue, ReadinessIssue, StudyIssue, StudyTargets, SimulationEvent, Action, Field } from './application.js';

// Shared network data.
export { collections, freezeJson, freeze } from './model/case.js';
export type { Bus, Case, Device, ElementRef, JsonObject, Signal } from './model/case.js';

// The immutable case document: indexed elements, stable identities and native connections.
export { CaseDocument, identifierOf } from './model/document.js';
export type {
  ConnectedDevice, Connection, ElementRecord, Position, Space,
} from './model/document.js';
export { portsOf } from './model/connections.js';
export type { NetworkModel, PortDefinition, Ports } from './model/connections.js';

// Each element's fields, by path, and what kinds of values they hold across the case.
export { busDisplayLabel, busName, elementFields, equal, record, targetKey, targetOf } from './model/fields.js';
export type { ElementTarget, FieldInfo } from './model/fields.js';

export { stateFields, stateOf } from './model/state.js';
export type { State, StateIssue } from './model/state.js';

export { indexFile, indexedDocument, catalogOf, type Catalog, type FileIndex, type RowOffsets } from './model/case-file.js';
export { Models, solverInfoSchema, type Model } from './model/models.js';
export type { Partition } from './model/partition.js';
export { recordableOutputs, type Channel, type WantedOutput } from './model/recording.js';
