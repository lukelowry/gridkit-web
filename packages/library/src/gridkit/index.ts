/**
 * @gridkit/library/gridkit: a case as GridKit's DynamicSimulation runs it. A study says how long, how finely, and what happens
 * when; solverFile makes it the solver file of a run, which names its case and the state it starts from; compile makes the case
 * file, and names the column each element's outputs are recorded in.
 */

// The study: GridKit's solver settings and the events it plays.
export { actionTime, defaultStudy, runDefaults, eventFor, faultable, importStudy, studyIssues, studySchema, studyTargets, switchable, withEvent } from './study.js';
export type { EventType, SimulationEvent, Study, StudyIssue, StudyTargets } from './study.js';

// What a run records of each element.
export { recordableOutputs } from './recording.js';
export type { Channel, WantedOutput } from './recording.js';

// What GridKit reads: the case file, written only when a solver asks for it, and the solver file that names it.
export { compile, solverFile } from './compile.js';
export type { CaseFile, Compiled } from './compile.js';
