// What a case's monitor plots of the run shown, and how.
export { Monitor } from './monitor.svelte.js';
export { monitorFields, monitorOptions, type MonitorSettings } from './options.js';
// What it plots, as it is kept.
export { traceSchema, usual, type TraceKeys } from './trace.js';
// What draws a plot, for one of a recording made to warm the GPU.
export { plotScene } from './scene.js';
// What its pickers are marked with.
export { plotMark } from './trace.js';
