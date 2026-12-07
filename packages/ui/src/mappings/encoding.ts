import { field, type Colormap } from 'latkit';
import { recognize, scaleInput } from '../domain/views.js';
import { record } from '@gridkit/library';
import { themeKind, type ThemeColormap } from '../ui/ramps.js';
import { numericIssue, type NumericConstraint } from './numeric.js';

/** What a mark option takes: a color, a number, a speed either way along a stroke, or a label's text. */
export type OptionControl = 'color' | 'number' | 'speed' | 'label';
/** The values a scale or colormap spans: those shown at each moment, every value a run records, or a fixed range. */
export type Domain = 'shown' | 'all' | [low: number, high: number];
/**
 * A mark option as the UI reads it. Every saved value has one, and anything the UI has no controls for is a formula, its
 * latkit JSON kept as it is. A scale or colormap of a `magnitude` reads how far its field goes either way, and maps `center`
 * to its middle, which bounds that fit the values reach as far either side of.
 */
export type Encoding =
  | { kind: 'inherit' }
  | { kind: 'off' }
  | { kind: 'fixed'; value: number | string }
  | { kind: 'field'; field: string }
  | { kind: 'colormap'; field: string; magnitude: boolean; colormap: Colormap | ThemeColormap; domain: Domain; center: number | null }
  | { kind: 'scale'; field: string; magnitude: boolean; scale: [low: number, high: number]; domain: Domain; center: number | null }
  | { kind: 'formula'; node: unknown };

const isPair = (input: unknown): input is [number, number] => Array.isArray(input) && input.length === 2 && input.every(n => typeof n === 'number');
// latkit spans the values shown wherever a domain is left out.
const domainOf = (input: unknown): Domain | null => input === undefined ? 'shown' : input === 'all' || isPair(input) ? input : null;
const centerOf = (input: unknown): number | null | undefined => input == null ? null : typeof input === 'number' ? input : undefined;

export function encodingOf(node: unknown, control: OptionControl): Encoding {
  if (node === undefined) return { kind: 'inherit' };
  if (node === null) return { kind: 'off' };
  const formula: Encoding = { kind: 'formula', node };
  const preset = recognize(node);
  if (preset.kind === 'constant') return (control === 'color' ? typeof node === 'string' : typeof node === 'number') ? { kind: 'fixed', value: node as number | string } : formula;
  if (preset.kind === 'field') return control !== 'color' ? { kind: 'field', field: preset.field } : formula;
  if (preset.kind !== 'colormap' && preset.kind !== 'scale') return formula;
  const domain = domainOf(preset.domain), center = centerOf(preset.center), reads = { field: preset.field, magnitude: preset.magnitude };
  if (!domain || center === undefined) return formula;
  if (preset.kind === 'colormap' && control === 'color'
    && (typeof preset.colormap === 'string' || Array.isArray(record(preset.colormap)?.colors) || themeKind(preset.colormap)))
    return { kind: 'colormap', ...reads, colormap: preset.colormap as Colormap | ThemeColormap, domain, center };
  if (preset.kind === 'scale' && (control === 'number' || control === 'speed') && isPair(preset.range))
    return { kind: 'scale', ...reads, scale: preset.range, domain, center };
  return formula;
}

/** The option's latkit JSON, `undefined` to inherit; throws what is wrong with an encoding that cannot be one. */
export function nodeOf(encoding: Encoding, constraint?: NumericConstraint): unknown {
  const read = ({ field: id, magnitude }: { field: string; magnitude: boolean }) => (magnitude ? field(id).abs() : field(id)).toJSON();
  const spanned = ({ domain, center }: { domain: Domain; center: number | null }) => {
    if (Array.isArray(domain) && domain[0] >= domain[1]) throw new Error('Input maximum must be greater than its minimum.');
    return { ...domain !== 'shown' && { domain }, ...center !== null && { center } };
  };
  switch (encoding.kind) {
    case 'inherit': return undefined;
    case 'off': return null;
    case 'formula': return encoding.node;
    case 'fixed': {
      const issue = typeof encoding.value === 'number' && numericIssue(encoding.value, constraint);
      if (issue) throw new Error(issue);
      return encoding.value;
    }
    case 'field': return field(encoding.field).toJSON();
    case 'colormap': return { colormap: encoding.colormap, value: read(encoding), ...spanned(encoding) };
    case 'scale': {
      const node = { scale: encoding.scale, value: read(encoding), ...spanned(encoding) };
      const issue = numericIssue(node, constraint);
      if (issue) throw new Error(issue);
      return node;
    }
  }
}
/** What a mark's color reads and how; `null` for any color that is not a plain colormap. */
export function colorScaleOf(color: unknown) {
  const node = record(color), input = scaleInput(node?.value);
  return node?.colormap && input ? { ...input, map: node.colormap as Colormap, domain: isPair(node.domain) ? node.domain : null } : null;
}
