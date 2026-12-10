// The workspace
export { Workspace, isTable, viewLabels, views } from './workspace.svelte.js';
export type { Connect, ElementViewName, Focus, Host, MenuOrigin, Services, ViewName } from './workspace.svelte.js';
export type { Dialogs, Dock, ExportRequest, Shown } from './dialogs.svelte.js';
export type { Notice, NoticeOptions, Notices } from './notices.svelte.js';
export type { Connection, ConnectionStatus } from './connection.svelte.js';
export { shortcuts, type Command, type MenuGroups, type MenuItem, type ShortcutId, type Submenu } from './menu.js';
export type { IconName } from './icons.js';
export { fileName, type Download, type Make } from './downloads.js';
export { errorMessage } from './errors.js';

// The case. Its session loads with the first case, so only its types are exported.
export type { CaseMappings, CaseSession } from './case/session.svelte.js';
export type { OpenCase } from './case/open-case.js';
export { batchSize, type InspectedState, type StudyCheck } from './case/protocol.js';

// Runs
export type { Simulation } from './simulation/simulation.svelte.js';
export type { RunSession } from './simulation/run.svelte.js';
export type { RunValues } from './simulation/values.svelte.js';
export type { Trace } from './simulation/trace.svelte.js';
export { Playhead, speeds } from './simulation/playhead.svelte.js';
export { channelLabel, tablesOf, type Quantity } from './simulation/channels.js';
export { derivedInput, derivedOutput, type Derived } from './simulation/derived.js';
export { PlotElements } from './simulation/inspection.js';
export {
  bandField, colorDomain, traceColormap, traceColors, traceColorSource, traceScaleKey,
  type MonitorOptions, type PlotAxis, type PlotData, type PlotViewport, type TraceColorScale,
} from './simulation/plot.js';
export { measuredOutput, runDataset } from './simulation/sampled.js';
export { eventActions, initialization, issueLabel, solverFields } from './simulation/solver-fields.js';

// The network
export type { NetworkPlan } from './mappings/plan.js';
export { failuresOf, networkScene, sceneFields, sceneTables, spaceOf, themeOf, type NetworkScene } from './rendering/scene.js';
export { dataset, refOf, rowsOf, targetOfTable } from './rendering/data.js';
export { controlsOf, focusOf, resolveControls } from './rendering/controls.js';
export { colorScaleOf, encodingOf, nodeOf, type Domain, type Encoding } from './mappings/encoding.js';
export { drawnColormap, earthSpace, isVoltage, magnitudeOf, reading, voltageDomain, voltagePalette } from './mappings/defaults.js';
export { orderedOptions, resolveMappings, withOption } from './mappings/resolve.js';
export { basisIcons, categoryMap, propertyGroups, scaled, type PropertyRow } from './mappings/mappings.js';
export { categoryExamples, numericConstraint } from './mappings/numeric.js';
export { signalChoices } from './mappings/signal-choices.js';

// Preferences
export { createPreferences, type PreferencesState } from './preferences/state.svelte.js';
export {
  applies, categories, defaults, geographyOf, pictureSizes, preferenceFields, preferenceKeys,
  type GeographyLayer, type PreferenceField, type PreferenceKey, type Preferences, type TableName,
} from './preferences/definitions.js';
export { renderSignal, type RendererSettings } from './preferences/renderer.js';
export { networkThemes, type NetworkThemeName } from './preferences/themes.js';
export { parseAppearanceValue, type InputIssue, type InputKind } from './preferences/appearance-value.js';

// Tables
export { classesOf, columnsOf, entryColumns, type Columns, type ElementColumn } from './table/rows.js';
export type { TableSettings } from './table/settings.svelte.js';
export { columnWidth, displayCell, type TableColumn, type TableSort, type TableSource, type TableWindow } from './table/source.js';

// The library
export type { LibraryCases } from './library/cases.svelte.js';
export { favoritesIn, grouped, matches, sizeOf, stateName, wordsOf } from './library/choices.js';

// Elements, measures, colors
export { fieldsOf, type FieldValue } from './elements/fields.js';
export { collectionLabel, entryOf, labelOf, sameReference, type Entry, type EntryLabel } from './domain/entries.js';
export { bases, deviates, fieldOf, leastSpan, measureOf, measureUnit, outputMeasure, referenced, type Basis } from './domain/measure.js';
export { sampledName, signalAvailable, signalName } from './domain/signals.js';
export { defaultMarks, mergeTheme, type Diagnostic, type MarkDefinition, type Properties } from './domain/views.js';
export {
  categoryNames, paletteColors, paletteCss, paletteLabel, palettes, rampNames, scaleTicks, themeKind,
  type ColorScale, type PaletteSetting, type ThemeColormap,
} from './ramps.js';
export { isDark, rgbOf } from './color.js';
