// A case: its elements, their fields and connections.
export { indexCase, type Case, type FileIndex } from './case-file.js';
export { CaseDocument, type RowAddress } from './document.js';
export { collections, identifierOf, portsOf, targetKey, targetOf } from './elements.js';
export type { Connection, ElementRecord, ElementRef, ElementTarget, Space } from './elements.js';
export type { FieldInfo } from './fields.js';
export { branch, nominalVoltage, outputIds } from './network.js';
export { Models, modelsSchema, type Model } from './models.js';

// The other input files, and how any is named and read.
export { indexState, stateFields, stateRow, type State, type StateRows } from './state.js';
export { indexPartition, type Partition } from './partition.js';
export { readInput, unpack, type Input } from './messagepack.js';
export { inputs, named, type InputKind } from './filenames.js';

// Solver files: what they name, set, schedule and record.
export { inputFiles, inputOf, parseSolverFile, placeFiles, withInputs, withoutOutputs } from './solver-file.js';
export type { ReadInput, SolverFile, StudyFiles } from './solver-file.js';
export { defaultStudy, durationOf, intervalOf, issueLabel, settingsIssues, solverFields } from './settings.js';
export type { StudyIssue } from './settings.js';
export { checkEvents, commandFor, editEvent, eventsError, eventsOf, eventTypes, withEvent } from './events.js';
export type { EventEdit, StudyEvent } from './events.js';
export { monitorClasses, monitorsOf, recordableOutputs } from './monitors.js';
export type { Monitors, WantedOutput } from './monitors.js';

// What GridKit says of a solve, where its solver file asks: its timing summary, and IDA's diagnostics.
export type { Timing } from './timing.js';
export { readIdaDiagnostics, type IdaDiagnostics } from './ida.js';

export { equal, freezeJson, record, type JsonObject } from './json.js';
