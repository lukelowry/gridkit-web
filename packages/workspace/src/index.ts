// The workspace
export { Workspace, isTable, viewLabels, views } from './workspace.svelte.js';
export type { Focus, Host, Services } from './workspace.svelte.js';
export type { Dock, ExportRequest } from './dialogs.svelte.js';
export type { Notice } from './notices.svelte.js';
export { shortcuts, type Command, type MenuGroups, type MenuItem, type ShortcutId } from './menu.js';
export type { IconName } from './icons.js';
export { fileName, type Make } from './downloads.js';
export { errorMessage } from './errors.js';

// The case. Its session loads with the first case, so only its types are exported.
export type { CaseSession } from './case/session.svelte.js';
export type { OpenCase } from './case/open-case.js';
export { batchSize } from './case/protocol.js';

// Runs
export type { RunSession } from './simulation/run.svelte.js';
export { Playhead, speeds } from './simulation/playhead.svelte.js';
export { channelLabel, tablesOf, type Quantity } from './simulation/channels.js';
export { derivedInput, derivedOutput, frequencyOffset, type Derived } from './domain/derived.js';
export { PlotElements } from './plot/inspection.js';
export {
  bandField, colorDomain, traceColormap, traceColors, traceColorSource, traceScaleKey,
  type MonitorOptions, type PlotAxis, type PlotData, type PlotViewport, type TraceColorScale,
} from './plot/plot.js';
export { measuredOutput, runDataset } from './simulation/sampled.js';
export { eventActions, initialization, issueLabel, solverFields } from './study/solver-fields.js';

// The network
export { mergeTheme, type Diagnostic, type MarkDefinition } from './network/marks.js';
export { partitionColumns } from './network/partition.js';
export { failuresOf, networkScene, sceneFields, sceneTables, spaceOf, themeOf, type NetworkScene } from './network/scene.js';
export { dataset, refOf, rowsOf, targetOfTable } from './domain/data.js';
export { controlsOf, focusOf, resolveControls } from './network/controls.js';
export type { Domain, Encoding } from './network/encoding.js';
export { earthSpace } from './network/defaults.js';
export { categoryMap, drawnColormap, isVoltage, voltagePalette } from './network/scales.js';
export { basisIcons, type PropertyRow, type ScaledProperty } from './network/properties.js';
export { signalChoices } from './domain/signal-choices.js';

// Preferences
export { createPreferences, type PreferencesState } from './preferences/state.svelte.js';
export {
  applies, categories, pictureSizes, preferenceFields, preferenceKeys,
  type PreferenceField, type PreferenceKey, type Preferences, type TableName,
} from './preferences/definitions.js';
export { rendererSchema, renderSignal, type RendererSettings } from './preferences/renderer.js';
export { networkThemes, type NetworkThemeName } from './preferences/themes.js';
export { parseAppearanceValue, type InputIssue, type InputKind } from './preferences/appearance-value.js';

// Tables
export { classesOf, columnsOf, entryColumns, type ElementColumn } from './table/rows.js';
export { columnWidth, displayCell, type TableColumn, type TableSort, type TableSource, type TableWindow } from './table/source.js';

// The library
export { geographyFiles, grouped, matches, sizeOf, inputName, wordsOf } from './library/choices.js';

// Elements, measures, colors
export { fieldsOf, type FieldValue } from './elements/fields.js';
export { collectionLabel, entryOf, labelOf, sameReference, type EntryLabel } from './domain/entries.js';
export { bases, leastSpan, measureUnit, referenced, type Basis } from './domain/measure.js';
export { sampledName, signalLabel } from './domain/signals.js';
export {
  categoryNames, paletteColors, paletteCss, paletteLabel, palettes, rampNames, scaleTicks, themeKind,
  type ColorScale, type PaletteSetting, type ThemeColormap,
} from './ramps.js';
