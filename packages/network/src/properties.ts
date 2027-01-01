import { deviates, outputMeasure, sampledName } from 'case';
import type { FieldInfo } from 'formats';
import type { ExprNode } from 'latkit';
import type { Property } from 'mapping';
import type { ThemeOptions } from 'renderer';
import type { Mark } from './marks.js';
import type { Style, Styles } from './styles.js';

/** A property of a mark, and what a row draws where the signal it is mapped by has no value. */
export interface NetworkProperty extends Property { missing(theme: ThemeOptions): ExprNode }

const number = ({ kind }: FieldInfo) => kind === 'number', flag = ({ kind }: FieldInfo) => kind === 'bool';
const text = (signal: FieldInfo) => number(signal) || signal.kind === 'text';
/** A color reads a number along a palette, or a text of few values, a color each. */
const colorable = (signal: FieldInfo) => number(signal) || signal.kind === 'text' && !!signal.categories?.length;
/** Comets follow the power into either end of a branch, or a deviation from zero. */
const moving = (signal: FieldInfo) => {
  const measure = outputMeasure(signal.id);
  return number(signal) && (deviates(measure) || /^[pq][12]$/.test(measure.output));
};

type Rest = Partial<Pick<Property, 'limit' | 'unit' | 'signed'>> & { readonly missing?: NetworkProperty['missing'] };
const size = { limit: 'nonnegative', unit: 'px' } as const, fraction = { limit: 'fraction' } as const;
const numeric = (path: string, title: string, range: Property['range'], rest: Rest = {}): NetworkProperty =>
  ({ path, title, control: 'number', range, takes: number, missing: () => 0, ...rest });
const color = (path: string, title: string, missing: NetworkProperty['missing']): NetworkProperty =>
  ({ path, title, control: 'color', range: [0, 1], takes: colorable, missing });
const direct = (path: string, title: string, takes: Property['takes'], missing: ExprNode): NetworkProperty =>
  ({ path, title, control: 'direct', range: [0, 1], takes, missing: () => missing });

const painted = color('color', 'color', theme => theme.missing ?? null);
const label: NetworkProperty = { path: 'label.text', title: 'label', control: 'label', range: [0, 1], takes: text, missing: () => null };
const visibility = direct('visible', 'visibility', flag, false);
const radius = numeric('radius', 'radius', [3, 12], { ...size, missing: theme => theme.vertex?.radius ?? 5 });
const bearing = numeric('bearing', 'bearing', [0, 360], { unit: '°' });
/** In multiples of the drawing's height. */
const elevation = numeric('elevation', 'elevation', [0, 2], { signed: true });
const width = numeric('width', 'width', [1, 6], { ...size, missing: () => 1 });
const dash = direct('dash', 'dash', flag, false);
const flow: NetworkProperty = { path: 'flow', title: 'comet speed', control: 'speed', range: [-60, 60], takes: moving, missing: () => 0 };
const blend = numeric('blend', 'color change position', [0, 1], fraction);
const blends = [numeric('blend.0', 'blend start', [0, 1], fraction), numeric('blend.1', 'blend end', [0, 1], fraction)];
const glow = numeric('glow.opacity', 'glow opacity', [0, 1], fraction);
const symbol = direct('marker.symbol.index', 'symbol index', number, 0);
const offsets = ['X', 'Y'].map((axis, i) => numeric('label.offset.' + i, `label ${axis} offset`, [0, 12], { unit: 'px' }));

const symbolic = ({ marker }: { readonly marker?: unknown }) => typeof marker === 'object';
function markerProperties(marker: NonNullable<Style<'branches'>['markers']>[number], index: number): NetworkProperty[] {
  const path = `markers.${index}.`, title = `marker ${index + 1} `;
  return [
    numeric(path + 'at', title + 'position', [0, 1], fraction),
    numeric(path + 'size', title + 'size', [2, 10], size),
    numeric(path + 'offset', title + 'offset', [-6, 6], { unit: 'px' }),
    ...symbolic(marker) ? [direct(path + 'marker.symbol.index', title + 'symbol index', number, 0)] : [],
    color(path + 'color', title + 'color', () => null),
    direct(path + 'visible', title + 'visibility', flag, false),
  ];
}

/** The properties of `mark` in menu order: its own, and those of what its style and its label add to it. */
export function propertiesOf(mark: Mark, styles: Styles, labelled: boolean): NetworkProperty[] {
  const { buses = {}, branches = {} } = styles;
  const shared = (style: Style) => style.glow ? [glow] : [], placed = labelled ? offsets : [];
  if (mark === 'buses') return [painted, radius, bearing, elevation, label, visibility, ...shared(buses), ...symbolic(buses) ? [symbol] : [], ...placed];
  return [painted, width, dash, flow, label, visibility, ...Array.isArray(branches.blend) ? blends : [blend],
    ...(branches.markers ?? []).flatMap(markerProperties), ...shared(branches), ...placed];
}
export const colorOf = painted, labelOf = label;

/** A signal is what a table shows of an element: its number or ID, its name, its parameters, its state, and what a run records. */
export const isSignal = ({ id, presence }: FieldInfo) => presence.present > 0
  && (['number', 'id', 'signal_id', 'name'].includes(id) || /^(params|state|partition)\./.test(id) || sampledName(id) !== null);
