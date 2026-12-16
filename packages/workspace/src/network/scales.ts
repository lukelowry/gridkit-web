import type { CustomColormap } from 'latkit';
import { equal, type FieldInfo } from '@gridkit/library';
import type { Preferences } from '../preferences/definitions.js';
import type { MappedProperty } from './properties.js';
import type { Domain, Encoding } from './encoding.js';
import { numericConstraint } from './numeric.js';
import { measureOf, measureUnit, defaultBand, deviates, flowReach, flowSign, outputMeasure, readings } from '../domain/measure.js';
import { sampledName } from '../domain/signals.js';
import { partitionColor } from './partition.js';
import { colormapOf, themeKind } from '../ramps.js';

export function categoryMap(values: readonly (string | number)[]): CustomColormap {
  const colors = ['#0072b2', '#e69f00', '#009e73', '#cc79a7', '#d55e00', '#56b4e9', '#785da7', '#737373'];
  return { kind: 'categorical', values: [...values], categories: values.map(String), colors: values.map((_, i) => colors[i % colors.length]!) };
}
/**
 * The palette of voltage levels, cool to hot: below 100 kV, 115–161, 230, 345, 500, and 765 kV. A level starts at each of
 * `voltageLevels`' kV, and each color keeps 4.5:1 on its ground; the scene picks the set for the view's background.
 */
export const voltageDomain = [60, 800] as const;
const voltageLevels = [100, 200, 300, 450, 700];
const voltageColors = {
  dark: ['#7e8ea2', '#56b4e1', '#56d4d5', '#fec348', '#fb9d62', '#fdedc9'],
  light: ['#5c6777', '#185e9c', '#076f70', '#915c08', '#ae390c', '#860f27'],
};
/** The voltage palette for a dark or a light ground, a band of one color per level across `voltageDomain`. */
export function voltagePalette(dark: boolean): CustomColormap {
  const [low, high] = voltageDomain, place = (kv: number) => (kv - low) / (high - low);
  const edges = [0, ...voltageLevels.map(place), 1];
  return { kind: 'sequential', colors: voltageColors[dark ? 'dark' : 'light'].flatMap((color, level): [number, string][] =>
    [[edges[level]!, color], [edges[level + 1]!, color]]) };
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

/**
 * The values `property` spans of `field`: a deviation its band, out from none for a `magnitude`; comets a branch's power as far
 * as it reaches either way; a GridKit output its own domain or height; anything else a run records every value it does, and
 * anything a case holds the values shown.
 */
function domainOf({ path, control }: MappedProperty, field: string, magnitude: boolean): Domain {
  if (control === 'color' && field === 'params.kv' && !magnitude) return [...voltageDomain];
  const measure = outputMeasure(field);
  if (deviates(measure)) {
    const band = defaultBand(measure);
    return [magnitude ? 0 : -band, band];
  }
  const reach = path === 'flow' ? flowReach(measure) : undefined;
  if (reach !== undefined) return [-reach, reach];
  const known = readings[measure.output];
  return (path === 'elevation' ? known?.height : known?.domain) ?? (sampledName(field) !== null ? 'all' : 'shown');
}

/**
 * How `property` reads `signal`, or how far it goes either way as a `magnitude`: what choosing it in Mappings sets, what Scales
 * resets it to, and what a network reads by default. A GridKit output reads over its own domain and a deviation across its band,
 * whether a state holds it or a run records it; a voltage level through the levels' palette; a text a color for each of its
 * categories. Colors read through the network's palettes, a deviation its diverging one and a magnitude its sequential one.
 * Comets follow what an output measures from a branch's from bus to its to bus.
 */
export function defaultEncoding(property: MappedProperty, signal: Pick<FieldInfo, 'id' | 'kind' | 'categories'>,
  changeColor: Preferences['changeColor'], magnitude = magnitudeOf(property, signal.id, changeColor)): Encoding {
  const { control, range } = property, measure = outputMeasure(signal.id), known = readings[measure.output];
  const reads = { field: signal.id, magnitude, domain: domainOf(property, signal.id, magnitude), center: null };
  switch (control) {
    case 'label': case 'direct': return { kind: 'field', field: signal.id };
    case 'speed': return { kind: 'scale', ...reads, scale: flowSign(measure.output) < 0 ? [range[1], range[0]] : range };
    case 'number': return { kind: 'scale', ...reads, scale: range };
    case 'color': {
      if (signal.kind === 'text') {
        const values = signal.categories ?? [], colormap = categoryMap(values);
        return { kind: 'colormap', ...reads, domain: 'shown',
          colormap: signal.id === 'partition.name' ? { ...colormap, colors: values.map(partitionColor) } : colormap };
      }
      if (signal.id === 'params.kv' && !magnitude) return { kind: 'colormap', ...reads, colormap: voltagePalette(false) };
      const map = magnitude ? 'sequential' : deviates(measure) ? 'diverging' : known?.map ?? 'sequential';
      return { kind: 'colormap', ...reads, colormap: map === 'sequential' || map === 'diverging' ? { kind: map } : map };
    }
  }
}

/** The signal and units behind a scale, shared by the editor and the drawn legend. */
export function scaleMeasure(field: string, magnitude: boolean, signals: readonly FieldInfo[]) {
  const measure = measureOf(field), info = signals.find(signal => signal.id === measure.output);
  return { measure, info, recorded: sampledName(measure.output), unit: measureUnit(info?.unit, measure.basis),
    signed: !magnitude && deviates(outputMeasure(field)) };
}

/** A field with editable bounds, palette or measurement basis. */
export function describeScale(property: MappedProperty, encoding: Encoding, signals: readonly FieldInfo[]) {
  if (property.control === 'direct' || !(encoding.kind === 'colormap' || encoding.kind === 'scale' ||
    encoding.kind === 'field' && sampledName(encoding.field) !== null)) return null;
  const magnitude = encoding.kind !== 'field' && encoding.magnitude;
  const { field } = encoding;
  const defaultDomain = domainOf(property, field, magnitude);
  return { encoding, ...scaleMeasure(field, magnitude, signals), defaultDomain, constraint: numericConstraint(property.path) };
}
export type ScaleDescription = NonNullable<ReturnType<typeof describeScale>>;
