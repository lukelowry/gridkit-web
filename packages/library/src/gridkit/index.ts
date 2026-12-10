/** GridKit's solver files, named inputs and recorded outputs. */

// The study: GridKit's solver settings and the events it plays.
export { actionTime, defaultStudy, editableEvent, eventFor, faultable, studyIssues, studyTargets, switchable, withEvent } from './study.js';
export type { EventType, SimulationEvent, StudyIssue, StudyTargets } from './study.js';

// What a run records of each element.
export { monitoredOutputs, recordableOutputs } from './recording.js';
export type { Channel, WantedOutput } from './recording.js';

// What GridKit reads: the solver file, which names the case file, written only when a solver asks for it, and the state file.
export { openSolverFile, parseSolverFile, studyDownload, type SolverFile } from './solver-file.js';
export { compile } from './compile.js';
export type { CaseFile, Compiled } from './compile.js';
export { fileTag, stateFile } from './state-file.js';
export type { StateFile } from './state-file.js';
