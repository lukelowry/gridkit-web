// An open case, and what its worker reads of it.
export { openCase, type OpenCase, type OpenState } from './open.svelte.js';
export { recordedValue, type RunValues } from './values.js';
export { spreadOf, type Spread } from './spread.js';

// Its elements, as people find them and as latkit's tables hold them.
export { collectionLabel, elementLabel, labelOf, sameReference, type ClassRow } from './entries.js';
export { dataset, refOf, rowsOf, tableOf, targetOfTable } from './tables.js';
export { Views, type TableName } from './views.svelte.js';

// Its signals: how each is named, measured and grouped.
export { grouped, monitorOf, sampledField, sampledName, signalAvailable, signalLabel, signalName, signalsOf, signalSource } from './signals.js';
export { bases, defaultBand, deviates, fieldOf, flowSign, leastSpan, measureOf, measureUnit, outputMeasure, percentable, referenced, referenceField } from './measure.js';
export type { Measure } from './measure.js';
export { measuredOutput, recordingName, referenceName, type RecordedOutput, type SampledField } from './recorded.js';
