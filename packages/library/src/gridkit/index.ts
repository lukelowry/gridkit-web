/**
 * @gridkit/library/gridkit: a case as GridKit's DynamicSimulation runs it. A study says how long, how finely, and what happens
 * when; a solver file holds a study and names the case and state it runs, which can be uploaded together.
 * solverFile makes a study the solver file of a run; compile makes the case file, and names the column each element's outputs
 * are recorded in; stateFile names a state as runs start from it.
 */

// The study: GridKit's solver settings and the events it plays.
export { actionTime, defaultStudy, studySettings, eventFor, faultable, studyIssues, studySchema, studyTargets, switchable, withEvent } from './study.js';
export type { EventType, SimulationEvent, Study, StudyIssue, StudyTargets } from './study.js';

// What a run records of each element.
export { monitoredOutputs, recordableOutputs } from './recording.js';
export type { Channel, WantedOutput } from './recording.js';

// What GridKit reads: the solver file, which names the case file, written only when a solver asks for it, and the state file.
export { openSolverFile, parseSolverFile, solverFile, studyDownload } from './solver-file.js';
export { compile } from './compile.js';
export type { CaseFile, Compiled } from './compile.js';
export { stateFile } from './state-file.js';
export type { StateFile } from './state-file.js';
