import { field, type Colormap, type ExprNode } from 'latkit';
import { curveExpression, identityRamp, linearCurve, extentOf, validateCurve, type Curve } from './curve.js';
import { recognize, scaleInput } from './marks.js';
import { record } from 'formats';
import { themeKind, type ThemeColormap } from '../ramps.js';
import { numericIssue, type NumericConstraint } from './numeric.js';

/** Direct properties read the field unchanged. Other controls can map a value or format a label. */
export type OptionControl = 'color' | 'number' | 'speed' | 'label' | 'direct';
/** Editable mappings keep their control points. Arbitrary LatKit expressions stay opaque. */
export type Encoding =
  | { kind: 'inherit' }
  | { kind: 'off' }
  | { kind: 'fixed'; value: number | string }
  | { kind: 'field'; field: string }
  | { kind: 'colormap'; field: string; magnitude: boolean; colormap: Colormap | ThemeColormap; curve: Curve }
  | { kind: 'scale'; field: string; magnitude: boolean; curve: Curve }
  | { kind: 'formula'; node: unknown };

const isPair = (input: unknown): input is [number, number] => Array.isArray(input) && input.length === 2 && input.every(n => typeof n === 'number');
// latkit spans the values shown wherever a domain is left out.
const domainOf = (input: unknown): 'shown' | 'all' | [number, number] | null => input === undefined ? 'shown' : input === 'all' || isPair(input) ? input : null;
const centerOf = (input: unknown): number | null | undefined => input == null ? null : typeof input === 'number' ? input : undefined;

export function encodingOf(node: unknown, control: OptionControl): Encoding {
  if (node === undefined) return { kind: 'inherit' };
  if (node === null) return { kind: 'off' };
  const formula: Encoding = { kind: 'formula', node };
  const data = record(node), input = scaleInput(data?.value);
  if (input && data?.curve) {
    const curve = data.curve as Curve;
    if (control === 'color' && data.colormap) return { kind: 'colormap', ...input, curve, colormap: data.colormap as Colormap };
    if (control === 'number' || control === 'speed') return { kind: 'scale', ...input, curve };
  }
  const preset = recognize(node);
  if (preset.kind === 'constant') return (control === 'color' ? typeof node === 'string' : typeof node === 'number') ? { kind: 'fixed', value: node as number | string } : formula;
  if (preset.kind === 'field') return control !== 'color' ? { kind: 'field', field: preset.field } : formula;
  if (preset.kind !== 'colormap' && preset.kind !== 'scale') return formula;
  const domain = domainOf(preset.domain), center = centerOf(preset.center), reads = { field: preset.field, magnitude: preset.magnitude };
  if (!domain || center === undefined) return formula;
  if (preset.kind === 'colormap' && control === 'color'
    && (typeof preset.colormap === 'string' || Array.isArray(record(preset.colormap)?.colors) || themeKind(preset.colormap)))
    return { kind: 'colormap', ...reads, colormap: preset.colormap as Colormap | ThemeColormap, curve: linearCurve([0, 1], domain, center) };
  if (preset.kind === 'scale' && (control === 'number' || control === 'speed') && isPair(preset.range))
    return { kind: 'scale', ...reads, curve: linearCurve(preset.range, domain, center) };
  return formula;
}

/** The option's mapping node, `undefined` to inherit; throws what is wrong with an encoding that cannot be one. */
export function nodeOf(encoding: Encoding, constraint?: NumericConstraint): unknown {
  const read = ({ field: id, magnitude }: { field: string; magnitude: boolean }) => (magnitude ? field(id).abs() : field(id)).toJSON();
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
    case 'colormap':
    case 'scale': {
      const { curve } = encoding;
      validateCurve(curve);
      const { anchors, domain } = curve;
      const color = encoding.kind === 'colormap';
      for (const [, y] of anchors) {
        const issue = numericIssue(y, color ? 'fraction' : constraint);
        if (issue) throw new Error(issue);
      }
      const value = read(encoding);
      const paint = color ? { colormap: encoding.colormap } : {};
      // Keep ordinary linear mappings in the renderer's native form.
      const low = anchors[0]![1], high = anchors[1]![1];
      if (anchors.length !== 2 || curve.interpolation !== 'linear' || (color && !identityRamp(curve)))
        return { curve, value, ...paint };
      return { ...color ? paint : { scale: [low, high] }, value,
        ...domain === 'fixed' ? { domain: extentOf(curve) }
          : { ...domain === 'all' && { domain }, ...curve.center !== null && { center: curve.center } } };
    }
  }
}

/** Raw LatKit nodes pass through unmodified. An edited palette reads the evaluated curve in [0,1]. */
export function drawEncoding(node: unknown): unknown {
  const data = record(node);
  if (!data?.curve) return node;
  const value = curveExpression(data.curve as Curve, data.value as ExprNode);
  return data.colormap ? { colormap: data.colormap, domain: [0, 1], value } : value;
}
