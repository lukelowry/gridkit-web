/** GridKit's solver files, named inputs and recorded outputs. */

export { parsePartition, type Partition } from './partition.js';

// The study: GridKit's solver settings and the events it plays.
export { actionTime, defaultStudy, editableEvent, eventFor, faultable, studyIssues, studyTargets, switchable, withEvent, withOnlyEvent } from './study.js';
export type { EventType, SimulationEvent, StudyIssue, StudyTargets } from './study.js';

// What a run records of each element.
export { monitoredOutputs, recordableOutputs } from './recording.js';
export type { Channel, WantedOutput } from './recording.js';

// What GridKit reads: the solver file, which names the case file, written only when a solver asks for it, and the study inputs.
export { fileTag, inputReferences, openSolverFile, parseSolverFile, placeFiles, studyDownload } from './solver-file.js';
export type { NamedFile, SolverFile } from './solver-file.js';
export { compile } from './compile.js';
export type { Compiled } from './compile.js';
export { studyInput } from './study-input.js';
export type { StudyInput } from './study-input.js';
