// The run shown, what it records, and the time of it.
export { Simulation } from './simulation.svelte.js';
export type { Download, RunSession } from './run.svelte.js';
export { speeds, type Clock } from './clock.svelte.js';
export type { Band, HeldBand, Reader } from './recording.svelte.js';
export { switchingName, switchingTable } from './switching.js';
export { sampleRecording } from './sample.js';

// What it records: an output of a class's elements each, and the groups a view can draw them by.
export { columnOf, groupings, isRecorded, overlap, recordableOf, type Grouping, type Quantity, type Recordable } from './quantities.js';
// What it holds of each step IDA took, once it has ended.
export { isStep, stepOutputs, stepsName, stepsTable, type StepOutput } from './steps.js';
