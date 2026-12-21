// The workspace
export { Workspace, viewLabels, views } from './workspace.svelte.js';
export type { Focus, Host, Services } from './workspace.svelte.js';
export type { Dock, ExportRequest } from './dialogs.svelte.js';
export type { Notice } from './notices.svelte.js';
export { classTarget, mappingTarget, tutorialCase, type Tutorial, type TutorialId, type TutorialTarget } from './tutorial.svelte.js';
export { shortcuts, type Command, type MenuGroups, type MenuItem, type ShortcutId } from './menu.js';
export type { IconName } from './icons.js';
export { fileName, type Make } from './downloads.js';
export { errorMessage } from './errors.js';

// The case. Its session loads with the first case, so only its types are exported.
export type { CaseSession } from './case/session.svelte.js';
export { studyInputKinds, type StudyInputKind } from './study/inputs.js';
export type { OpenCase } from './case/open.svelte.js';

// Runs
export type { RunSession } from './simulation/run.svelte.js';
export { Playhead, speeds } from './simulation/playhead.svelte.js';
export { channelLabel } from './simulation/channels.js';
export { derivedOutput, type Derived } from 'solver';
export { PlotElements } from './plot/inspection.js';
export {
  individualLimit, traceColormap, traceColors, traceColorSource, traceScaleKey,
  type MonitorOptions, type PlotAxis, type PlotData, type PlotViewport, type TraceColorScale,
} from './plot/plot.js';
export { plotMarks } from './plot/marks.js';
export { serveCase } from './case/worker.js';

// The network
export { mergeTheme, type Diagnostic, type MarkDefinition } from './network/marks.js';
export { partitionColumns } from './network/partition.js';
export { failuresOf, networkScene, sceneFields, sceneTables, spaceOf, themeOf, type GeographyLayer, type NetworkScene } from './network/scene.js';
export { dataset, refOf, rowsOf, targetOfTable } from './domain/data.js';
export { controlsOf, focusOf, resolveControls } from './network/controls.js';
export { curveValue, extentOf, linearCurve, outputExtent, reframe, rescaleOutputs, type Curve, type Anchor, type Extent } from './network/curve.js';
export type { Encoding } from './network/encoding.js';
export { earthSpace } from './network/defaults.js';
export { categoryMap, drawnColormap, fixedExtent, isVoltage, signalExtent, voltagePalette } from './network/scales.js';
export { basisIcons, hasScale, type PropertyRow, type ScaledProperty } from './network/properties.js';
export { signalChoices } from './domain/signal-choices.js';

// Preferences
export { createPreferences, type PreferencesState } from './preferences/state.svelte.js';
export {
  applies, pictureSizes, preferenceFields, settingsSections,
  type PreferenceField, type PreferenceKey, type Preferences, type TableName,
} from './preferences/definitions.js';
export { rendererSchema, renderSignal, type RendererSettings } from './preferences/renderer.js';
export { networkThemes, type NetworkThemeName } from './preferences/themes.js';
export { parseAppearanceValue, type InputIssue, type InputKind } from './preferences/appearance-value.js';

// Tables
export { classesOf, columnsOf, entryColumns, type ElementColumn } from './table/rows.js';
export { columnWidth, displayCell, type TableColumn, type TableSort, type TableSource, type TableWindow } from './table/source.js';

// The library
export { grouped, matches, sizeOf, inputName, wordsOf } from './library/choices.js';

// Elements, measures, colors
export { collectionLabel, entryOf, labelOf, sameReference, type EntryLabel } from './domain/entries.js';
export { type Basis } from 'solver';
export { bases, leastSpan, measureUnit, outputMeasure, referenced } from './domain/measure.js';
export { sampledName, signalLabel } from './domain/signals.js';
export {
  categoryNames, paletteColors, paletteCss, paletteLabel, palettes, rampNames, themeKind,
  type PaletteSetting, type ThemeColormap,
} from './ramps.js';
