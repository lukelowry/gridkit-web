import { defaultBand, deviates, flowSign, outputMeasure, sampledName } from 'case';
import { nominalVoltage, outputIds, type FieldInfo } from 'formats';
import { categoryColor } from 'renderer';
import type { Extent } from 'solver';
import { linearCurve } from './curve.js';
import type { Mapping, Property, Scaled } from './mapping.js';
import { categoryMap } from './palettes.js';

/** What stands for the buses more than one partition holds, which have no single one's hue. */
export const shared = 'External';
const colors = ['#2685d3', '#e37832', '#009e85', '#9662ce', '#c34473', '#b49a22', '#38aacc', '#8a6742'];
export const partitionColor = (label: string, index: number) => label === shared ? '#788493' : colors[index] ?? categoryColor(index);

/** Whether `mapping` reads which way its signal goes from none. */
export const signed = ({ field, magnitude }: Scaled) => !magnitude && deviates(outputMeasure(field));

/**
 * What `property` is mapped by when it is given `signal`: fitted to the entire recording, or to the case where the case holds the
 * signal. A size reads how far a deviation goes either way, and a color does where changes are colored by `magnitude`.
 */
export function defaultMapping({ control, range, ...property }: Property, signal: Pick<FieldInfo, 'id' | 'kind' | 'categories'>,
  changeColor: 'signed' | 'magnitude'): Mapping {
  const field = signal.id;
  if (control === 'label' || control === 'direct') return { kind: 'field', field };
  const measure = outputMeasure(field), deviating = deviates(measure);
  const magnitude = deviating && (control === 'number' && !property.signed || control === 'color' && changeColor === 'magnitude');
  // A signed change and a flow need a neutral middle even where all that is recorded lies to one side.
  const center = !magnitude && (control === 'speed' || deviating) ? 0 : null;
  const line = (range: Extent) => linearCurve(range, sampledName(field) === null ? 'shown' : 'all', center);
  if (control !== 'color') return { kind: 'scale', field, magnitude, curve: line(control === 'speed' && flowSign(measure.output) < 0 ? [range[1], range[0]] : range) };
  const color = { kind: 'colormap' as const, field, magnitude, curve: line([0, 1]) };
  if (signal.kind === 'text') {
    const values = signal.categories ?? [], palette = categoryMap(values);
    return { ...color, palette: field === 'partition.name' ? { ...palette, colors: values.map(partitionColor) } : palette };
  }
  return { ...color, palette: magnitude ? 'sequential' : field === nominalVoltage ? 'voltage'
    : deviating || measure.output === outputIds.voltage ? 'diverging' : measure.output === outputIds.angle ? 'twilight' : 'sequential' };
}

/** The values an automatic curve spans of a signal that goes from `bounds[0]` to `bounds[1]`: as far each way of a center. */
export function centered(bounds: Extent | null, center: number | null): Extent | null {
  if (!bounds || center === null) return bounds;
  const radius = Math.max(Math.abs(bounds[0] - center), Math.abs(bounds[1] - center));
  return [center - radius, center + radius];
}

/** The limits an automatic curve is pinned at: what its signal was measured to span, or its usual band before a run has any of it. */
export function pinned({ curve, field, magnitude }: Scaled, bounds: Extent | null, baseHz: number): Extent {
  const center = curve.domain === 'fixed' ? null : curve.center, measured = centered(bounds, center);
  if (measured && measured[1] > measured[0]) return measured;
  const measure = outputMeasure(field), voltage = measure.basis === 'value' && measure.output === outputIds.voltage;
  const width = defaultBand(voltage ? { ...measure, basis: 'change' } : measure);
  if (center !== null) return [center - width, center + width];
  const mid = bounds?.[0] ?? (voltage ? 1 : measure.output === 'busFrequency' && measure.basis === 'value' ? baseHz : 0);
  const pad = bounds ? Math.max(Math.abs(mid) * 0.05, width) : width;
  return [magnitude ? Math.max(0, mid - pad) : mid - pad, mid + pad];
}
