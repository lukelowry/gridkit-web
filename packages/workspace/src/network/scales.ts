import type { CustomColormap } from 'latkit';
import { nominalVoltage, outputIds, equal, type FieldInfo } from 'solver';
import type { Preferences } from '../preferences/definitions.js';
import type { MappedProperty } from './properties.js';
import type { Domain, Encoding } from './encoding.js';
import { numericConstraint } from './numeric.js';
import { measureOf, measureUnit, deviates, flowSign, outputMeasure } from '../domain/measure.js';
import { originOf, sampledName } from '../domain/signals.js';
import { partitionColor } from './partition.js';
import { colormapOf, themeKind } from '../ramps.js';

export function categoryMap(values: readonly (string | number)[]): CustomColormap {
  const colors = ['#0072b2', '#e69f00', '#009e73', '#cc79a7', '#d55e00', '#56b4e9', '#785da7', '#737373'];
  return { kind: 'categorical', values: [...values], categories: values.map(String), colors: values.map((_, i) => colors[i % colors.length]!) };
}
/** A stepped palette over the case's voltage levels, with a set of colors for each ground. */
const voltageColors = {
  dark: ['#7e8ea2', '#56b4e1', '#56d4d5', '#fec348', '#fb9d62', '#fdedc9'],
  light: ['#5c6777', '#185e9c', '#076f70', '#915c08', '#ae390c', '#860f27'],
};
export function voltagePalette(dark: boolean): CustomColormap {
  const colors = voltageColors[dark ? 'dark' : 'light'];
  return { kind: 'sequential', colors: colors.flatMap((color, i): [number, string][] =>
    [[i / colors.length, color], [(i + 1) / colors.length, color]]) };
}

const voltages = [voltagePalette(false), voltagePalette(true)];
/** Whether `map` is the voltage levels' palette, for either ground. A mapping keeps it in its light colors; each ground draws its own. */
export const isVoltage = (map: unknown) => typeof map === 'object' && map !== null && 'kind' in map && map.kind === 'sequential' && voltages.some(palette => equal(palette, map));

/** The colormap `map` draws in: voltage levels in the colors for its ground, and a kind alone in the network's palette of it. */
export function drawnColormap(map: unknown, palettes: Pick<Preferences, 'sequentialPalette' | 'divergingPalette'>, dark: boolean) {
  if (isVoltage(map)) return voltagePalette(dark);
  const kind = themeKind(map);
  return kind ? colormapOf(kind === 'sequential' ? palettes.sequentialPalette : palettes.divergingPalette, kind) : map;
}

/**
 * Whether `property` reads how far `id` goes either way unless told otherwise: a size reads a deviation so, as wide for a fall as
 * for a rise, and a color does where changes color by magnitude; a height keeps its sign, and comets their way.
 */
const magnitudeOf = ({ path, control }: Pick<MappedProperty, 'path' | 'control'>, id: string, changeColor: Preferences['changeColor']) =>
  deviates(outputMeasure(id)) && (control === 'number' && path !== 'elevation' || control === 'color' && changeColor === 'magnitude');

/** Selection and Reset fit the entire recording, or the case when the field is static. */
export function defaultEncoding(property: MappedProperty, signal: Pick<FieldInfo, 'id' | 'kind' | 'categories'>,
  changeColor: Preferences['changeColor'], magnitude = magnitudeOf(property, signal.id, changeColor)): Encoding {
  const { control, range } = property, measure = outputMeasure(signal.id);
  const origin = originOf(measure.output);
  const output = origin?.kind === 'solver' ? origin.output : measure.output;
  const domain: Domain = sampledName(signal.id) === null ? 'shown' : 'all';
  // Signed changes and flow need a neutral midpoint even if the recorded data is one-sided.
  const center = !magnitude && (control === 'speed' || deviates(measure)) ? 0 : null;
  const reads = { field: signal.id, magnitude, domain, center };
  switch (control) {
    case 'label': case 'direct': return { kind: 'field', field: signal.id };
    case 'speed': return { kind: 'scale', ...reads, scale: flowSign(output) < 0 ? [range[1], range[0]] : range };
    case 'number': return { kind: 'scale', ...reads, scale: range };
    case 'color': {
      if (signal.kind === 'text') {
        const values = signal.categories ?? [], colormap = categoryMap(values);
        return { kind: 'colormap', ...reads, domain: 'shown',
          colormap: signal.id === 'partition.name' ? { ...colormap, colors: values.map(partitionColor) } : colormap };
      }
      if (signal.id === nominalVoltage && !magnitude) return { kind: 'colormap', ...reads, colormap: voltagePalette(false) };
      if (magnitude) return { kind: 'colormap', ...reads, colormap: { kind: 'sequential' } };
      const colormap = deviates(measure) || output === outputIds.voltage ? { kind: 'diverging' as const }
        : output === outputIds.angle ? 'twilight' : { kind: 'sequential' as const };
      return { kind: 'colormap', ...reads, colormap };
    }
  }
}

/** The signal and units behind a scale, shared by the editor and the drawn legend. */
export function scaleMeasure(field: string, magnitude: boolean, signals: readonly FieldInfo[]) {
  const measure = measureOf(field), info = signals.find(signal => signal.id === measure.output);
  return { measure, info, recorded: sampledName(measure.output), unit: measureUnit(info?.unit, measure.basis),
    signed: !magnitude && deviates(outputMeasure(field)) };
}

/** A field with editable extents, palette or measurement basis. */
export function describeScale(property: MappedProperty, encoding: Encoding, signals: readonly FieldInfo[]) {
  if (property.control === 'direct' || !(encoding.kind === 'colormap' || encoding.kind === 'scale' ||
    encoding.kind === 'field' && sampledName(encoding.field) !== null)) return null;
  const magnitude = encoding.kind !== 'field' && encoding.magnitude;
  const { field } = encoding;
  return { encoding, ...scaleMeasure(field, magnitude, signals), constraint: numericConstraint(property.path) };
}
export type ScaleDescription = NonNullable<ReturnType<typeof describeScale>>;
