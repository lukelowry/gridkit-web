/**
 * @gridkit/library: GridKit's cases and states, and where they are kept. A case is GridKit's network of buses, devices and signals,
 * inspected as an immutable document of elements; a state is where a case starts. A library lists folders and reads files; each
 * case it keeps brings the states and solver files written for it, found by their names. Each folder beside this file adds a way:
 *   ./http     a library service: the library image's Caddy over a folder, or the R2 Worker over a bucket
 *   ./file     files on this computer: a folder the user picks, or files picked together
 *   ./gridkit  a case as GridKit's DynamicSimulation runs it: its study, its solver, case and state files, and what it records
 */

// The case: GridKit's format, read and written exactly, its values deeply frozen.
export { collections, createCase, detailsOf, freezeJson, parseCase, serializeCase, serializeCaseRow } from './case.js';
export type { Bus, Case, Collection, Details, Device, ElementRef, JsonObject, Signal } from './case.js';

// GridKit's models: each one's parameters, state, connections and outputs.
export { elementCatalog, models, parameterIssues } from './catalog.js';
export type { ElementDefinition, Model, PortDefinition } from './catalog.js';
export { required } from './manifest.js';
export type { Requirement } from './manifest.js';

// The immutable case document: indexed elements, stable identities, native connections and saved views.
export { CaseDocument, readSavedViews } from './document.js';
export type {
  ConnectedDevice, Connection, ElementRecord, Position, SavedViews, Space,
} from './document.js';
export { portsOf } from './connections.js';

// Each element's fields, by path, and what kinds of values they hold across the case.
export { busDisplayLabel, busName, elementFields, equal, fieldGroup, record, targetKey, targetOf } from './fields.js';
export type { ElementTarget, FieldInfo, FieldKind } from './fields.js';

// What GridKit needs of a case before it can run it.
export { baseIssues, caseReadiness, elementIssues } from './readiness.js';
export type { CaseIssue, ReadinessIssue } from './readiness.js';

// The state: where a case starts, each element's values as its state file gives them.
export { parseState, stateFields, stateIssues, stateOf } from './state.js';
export type { State, StateIssue } from './state.js';

// Where cases are kept: a library's folders, and each case with its states and solver files.
export { favoritesOf, fileOf, folderOf, isFor, LibraryError, named, parentOf, resolve, walk } from './library.js';
export type { Folder, Item, Kind, Library, LibraryCase, LibraryFile, Named, Reading } from './library.js';
