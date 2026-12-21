import type { CustomColormap } from 'latkit';
import { nominalVoltage, outputIds, equal, type FieldInfo } from 'formats';
import type { Preferences } from '../preferences/definitions.js';
import type { MappedProperty } from './properties.js';
import { linearCurve, type Extent } from './curve.js';
import type { Encoding } from './encoding.js';
import { numericConstraint } from './numeric.js';
import { defaultBand, measureOf, measureUnit, deviates, flowSign, outputMeasure } from '../domain/measure.js';
import { sampledName } from '../domain/signals.js';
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
  const { output } = measure;
  const domain = sampledName(signal.id) === null ? 'shown' : 'all';
  // Signed changes and flow need a neutral midpoint even if the recorded data is one-sided.
  const center = !magnitude && (control === 'speed' || deviates(measure)) ? 0 : null;
  const reads = { field: signal.id, magnitude };
  const curve = linearCurve(control === 'color' ? [0, 1] : range, domain, center);
  switch (control) {
    case 'label': case 'direct': return { kind: 'field', field: signal.id };
    case 'speed': return { kind: 'scale', ...reads, curve: flowSign(output) < 0 ? linearCurve([range[1], range[0]], domain, center) : curve };
    case 'number': return { kind: 'scale', ...reads, curve };
    case 'color': {
      if (signal.kind === 'text') {
        const values = signal.categories ?? [], colormap = categoryMap(values);
        return { kind: 'colormap', ...reads, curve,
          colormap: signal.id === 'partition.name' ? { ...colormap, colors: values.map(partitionColor) } : colormap };
      }
      if (signal.id === nominalVoltage && !magnitude) return { kind: 'colormap', ...reads, curve, colormap: voltagePalette(false) };
      if (magnitude) return { kind: 'colormap', ...reads, curve, colormap: { kind: 'sequential' } };
      const colormap = deviates(measure) || output === outputIds.voltage ? { kind: 'diverging' as const }
        : output === outputIds.angle ? 'twilight' : { kind: 'sequential' as const };
      return { kind: 'colormap', ...reads, curve, colormap };
    }
  }
}

/** The mapping editor accepts numeric curves and categorical palettes. */
export function describeScale(property: MappedProperty, encoding: Encoding, signals: readonly FieldInfo[]) {
  if (property.control === 'direct' || (encoding.kind !== 'colormap' && encoding.kind !== 'scale')) return null;
  const { field, magnitude } = encoding;
  const measure = measureOf(field), info = signals.find(signal => signal.id === measure.output);
  return { encoding, measure, info, recorded: sampledName(measure.output), unit: measureUnit(info?.unit, measure.basis),
    signed: !magnitude && deviates(outputMeasure(field)), constraint: numericConstraint(property.path) };
}
export type ScaleDescription = NonNullable<ReturnType<typeof describeScale>>;

/** The signal units represented by automatic positions, symmetric about a specified center. */
export function signalExtent(bounds: Extent | null, center: number | null): Extent | null {
  if (!bounds || center === null) return bounds;
  const radius = Math.max(Math.abs(bounds[0] - center), Math.abs(bounds[1] - center));
  return [center - radius, center + radius];
}

/** Seed a fixed curve from measured bounds, or a signal's nominal band before its run is available. */
export function fixedExtent(scale: ScaleDescription, bounds: Extent | null, baseHz: number): Extent {
  const { encoding } = scale;
  const { curve, magnitude } = encoding;
  const center = curve.domain === 'fixed' ? null : curve.center;
  const measure = outputMeasure(encoding.field);
  const voltage = measure.basis === 'value' && measure.output === outputIds.voltage;
  const width = voltage ? defaultBand({ ...measure, basis: 'change' }) : defaultBand(measure);
  const measured = signalExtent(bounds, center);
  if (measured && measured[1] > measured[0]) return measured;
  if (center !== null) return [center - width, center + width];
  const mid = bounds?.[0] ?? (voltage ? 1 : measure.output === 'busFrequency' && measure.basis === 'value' ? baseHz : 0);
  const pad = bounds ? Math.max(Math.abs(mid) * 0.05, width) : width;
  return [magnitude ? Math.max(0, mid - pad) : mid - pad, mid + pad];
}
