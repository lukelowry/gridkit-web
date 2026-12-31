// What a signal draws as: a mapping, the properties that take one, and the expression it becomes.
export { checkMapping, expression, fieldOfMapping, mappingSchema, type Mapping, type Property } from './mapping.js';
export { defaultMapping, shared } from './defaults.js';
export { extentOf, linearCurve, type Curve } from './curve.js';
export {
  categorical, categoryNames, curvedPalette, drawn, paletteColors, paletteSetting, settingCss, type Look, type Palette, type PaletteSetting,
} from './palettes.js';

// The rows of the mappings panel, which each view gives of its own properties.
export { mappingMark, time, type MappingGroup, type MappingRow, type SignalValues } from './rows.js';
