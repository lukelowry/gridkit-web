// An engine, and the worker that serves its runs.
export { calls, failureOf, SolverError } from './engine.js';
export type { Engine, EngineEvent, Failure, Files, RecordedFields, SolverOutput, Source } from './engine.js';
export { serveRun } from './serve.js';
export { memoryStorage } from './storage.js';

// A solver, as the page holds it.
export { clearStorage } from './storage.js';
export { isTerminal, workerSolver } from './run.js';
export type { Run, RunTiles, RunUpdate, Solver } from './run.js';
export type { TimeRange } from './rows.js';
export type { Plan, TileLimits } from './tiles.js';
export { referenceRow } from './measure.js';
export type { Basis, Extent, ExtentQuery, RowOf } from './measure.js';

// What a run records, and what is derived of it.
export { blocksOf, columnCount, recordingBytes, recordingFits, type Block } from './fields.js';
export { derivedOutput, derivedOutputs, frequencyOffset, recordedField, type Derived } from './derived.js';
