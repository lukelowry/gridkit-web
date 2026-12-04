import { field, type Colormap } from 'latkit';
import { signalDomain } from '../domain/measure.js';
import { recognize, scaleInput } from '../domain/views.js';
import { record } from '@gridkit/library';
import { themeKind, type ThemeColormap } from '../ui/ramps.js';
import { numericIssue, type NumericConstraint } from './numeric.js';

/** What a mark option takes: a color, a number, a speed either way along a stroke, or a label's text. */
export type OptionControl = 'color' | 'number' | 'speed' | 'label';
export type Domain = [low: number, high: number] | 'all';
/**
 * A mark option as the UI reads it. Every saved value has one, and anything the UI has no controls for is a formula, its
 * latkit JSON kept as it is. A scale of a `magnitude` reads how far its field goes either way.
 */
export type Encoding =
  | { kind: 'inherit' }
  | { kind: 'off' }
  | { kind: 'fixed'; value: number | string }
  | { kind: 'field'; field: string }
  | { kind: 'colormap'; field: string; colormap: Colormap | ThemeColormap; domain?: Domain }
  | { kind: 'scale'; field: string; scale: [low: number, high: number]; domain?: Domain; magnitude?: boolean }
  | { kind: 'formula'; node: unknown };

const isPair = (input: unknown): input is [number, number] => Array.isArray(input) && input.length === 2 && input.every(n => typeof n === 'number');
const isDomain = (input: unknown): input is Domain | undefined => input === undefined || input === 'all' || isPair(input);
/** `±reach`, as a speed reads a field: no value moves nothing, and each sign moves its own way. */
const isSymmetric = (input: unknown): input is [number, number] => isPair(input) && input[1] > 0 && input[0] === -input[1];
const withDomain = (domain: Domain | undefined) => domain === undefined ? {} : { domain };

export function encodingOf(node: unknown, control: OptionControl): Encoding {
  if (node === undefined) return { kind: 'inherit' };
  if (node === null) return { kind: 'off' };
  const formula: Encoding = { kind: 'formula', node };
  const preset = recognize(node);
  if (preset.kind === 'constant') return (control === 'color' ? typeof node === 'string' : typeof node === 'number') ? { kind: 'fixed', value: node as number | string } : formula;
  if (preset.kind === 'field') return control !== 'color' ? { kind: 'field', field: preset.field } : formula;
  if (preset.kind === 'colormap' && control === 'color' && isDomain(preset.domain)
    && (typeof preset.colormap === 'string' || Array.isArray(record(preset.colormap)?.colors) || themeKind(preset.colormap)))
    return { kind: 'colormap', field: preset.field, colormap: preset.colormap as Colormap | ThemeColormap, ...withDomain(preset.domain) };
  if (preset.kind === 'scale' && control === 'number' && isDomain(preset.domain) && isPair(preset.range))
    return { kind: 'scale', field: preset.field, scale: preset.range, ...withDomain(preset.domain), ...preset.magnitude && { magnitude: true } };
  // A speed reads its field either way: ±reach moves at ±its speed, and no value moves nothing.
  if (preset.kind === 'scale' && !preset.magnitude && control === 'speed' && isSymmetric(preset.domain) && isSymmetric(preset.range))
    return { kind: 'scale', field: preset.field, scale: preset.range, domain: preset.domain };
  return formula;
}

/** The option's latkit JSON, `undefined` to inherit; throws what is wrong with an encoding that cannot be one. */
export function nodeOf(encoding: Encoding, constraint?: NumericConstraint): unknown {
  const checked = (value: unknown) => { const issue = numericIssue(value, constraint); if (issue) throw new Error(issue); };
  const domained = (domain: Domain | undefined) => {
    if (Array.isArray(domain) && domain[0] >= domain[1]) throw new Error('Input maximum must be greater than its minimum.');
    return withDomain(domain);
  };
  switch (encoding.kind) {
    case 'inherit': return undefined;
    case 'off': return null;
    case 'formula': return encoding.node;
    case 'fixed': if (typeof encoding.value === 'number') checked(encoding.value); return encoding.value;
    case 'field': return field(encoding.field).toJSON();
    case 'colormap': return { colormap: encoding.colormap, value: field(encoding.field).toJSON(), ...domained(encoding.domain) };
    case 'scale': {
      const read = field(encoding.field);
      const node = { scale: encoding.scale, value: (encoding.magnitude ? read.abs() : read).toJSON(), ...domained(encoding.domain) };
      checked(node);
      return node;
    }
  }
}
/** What a mark's color reads and how; `null` for any color that is not a plain colormap. */
export function colorScaleOf(color: unknown) {
  const node = record(color), input = scaleInput(node?.value);
  if (!node?.colormap || !input) return null;
  const range = node.domain ?? signalDomain('color', input.field, input.magnitude);
  return { ...input, map: node.colormap as Colormap, domain: isPair(range) ? range : null };
}
