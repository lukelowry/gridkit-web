/**
 * @gridkit/library: GridKit's cases and states, and where they are kept. A case is GridKit's network of buses, devices and signals,
 * inspected as an immutable document of elements; a state is where a case starts. A library lists folders and reads files; each
 * case it keeps lists its states and partitions in their respective directories. Each folder beside this file adds a way:
 *   ./http     a library service: the library image's Caddy over a folder, or the R2 Worker over a bucket
 *   ./file     files the user picked or dropped together
 *   ./gridkit  a case as GridKit's DynamicSimulation runs it: its study, its solver, case and state files, and what it records
 */

// The case: GridKit's format, read and written exactly, its values deeply frozen.
export { collections, createCase, detailsOf, freezeJson, parseCase } from './case.js';
export type { Bus, Case, Collection, Details, Device, ElementRef, JsonObject, Signal } from './case.js';

// The immutable case document: indexed elements, stable identities and native connections.
export { CaseDocument } from './document.js';
export type {
  ConnectedDevice, Connection, ElementRecord, Position, Space,
} from './document.js';
export { portsOf } from './connections.js';
export type { PortDefinition } from './connections.js';

// Each element's fields, by path, and what kinds of values they hold across the case.
export { busDisplayLabel, busName, elementFields, equal, record, targetKey, targetOf } from './fields.js';
export type { ElementTarget, FieldInfo, FieldKind } from './fields.js';

// What GridKit needs of a case before it can run it.
export { baseIssues, caseReadiness, elementIssues } from './readiness.js';
export type { CaseIssue, ReadinessIssue } from './readiness.js';

// The state: where a case starts, each element's values as its state file gives them.
export { parseState, stateFields, stateIssues, stateOf } from './state.js';
export type { State, StateIssue } from './state.js';

// Where cases are kept: a library's folders and case files.
export { basename, fileOf, libraryConfigOf, pickedCases, LibraryError, relative, resolve, walk } from './library.js';
export type { Folder, Item, Library, LibraryCase, LibraryFile, Reading } from './library.js';
export { named } from './layout.js';
export type { Kind, LibraryConfig, Named } from './layout.js';
