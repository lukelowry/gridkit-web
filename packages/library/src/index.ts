/**
 * GridKit cases, states and partitions. A library lists files and reads their contents on demand.
 *   ./http     a library service or indexed static directory
 *   ./file     files picked or dropped together
 *   ./gridkit  studies, solver files and recordings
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
export { basename, casesIn, fileOf, libraryConfigOf, pickedCases, LibraryError, relative, resolve } from './library.js';
export type { Library, LibraryCase, LibraryFile, Reading } from './library.js';
export { named } from './layout.js';
export type { LibraryEntry } from './catalog.js';
export type { LibraryConfig } from './config.js';
export type { Kind, Named } from './layout.js';
