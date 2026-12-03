import { field, type CustomColormap } from 'latkit';
import { record, type ElementTarget, type FieldInfo } from '@gridkit/library';
import type { MarkDefinition } from '../domain/views.js';
import { flowReach, measureOf } from '../domain/measure.js';
import { sampledName } from '../simulation/sampled.js';
import { nodeOf, type OptionControl } from './encoding.js';
import { numericConstraint } from './numeric.js';

export interface ColumnSource { target: ElementTarget; field: FieldInfo }
export interface Destination {
  mark: string; path: string; label: string; control: OptionControl | 'direct';
  range: [number, number]; advanced: boolean;
}

export function destinationsFor(source: ColumnSource, marks: readonly MarkDefinition[]): Destination[] {
  const { kind } = source.field;
  if (!kind || kind === 'reference') return [];
  return marks.filter(mark => mark.target.collection === source.target.collection &&
    (!mark.target.class || mark.target.class === source.target.class)).flatMap(mark => {
    const name = mark.id === 'buses' ? (mark.target.class ?? 'Bus') : mark.id === 'branches' ? 'Branch'
      : mark.id === 'devices:' + mark.target.class ? mark.target.class! : mark.id;
    const result: Destination[] = [];
    function add(path: string, title: string, control: Destination['control'], range: [number, number] = [3, 12], advanced = false) {
      result.push({ mark: mark.id, path, label: name + ' ' + title, control, range, advanced });
    }
    if (kind === 'number' || kind === 'text') {
      add('color', 'color', 'color');
      if (mark.kind === 'vertices') {
        add('radius', 'radius', 'number');
        add('bearing', 'bearing', 'number', [0, 360]);
        add('elevation', 'elevation', 'number', [0, 40]);
      } else {
        add('width', 'width', 'number', [1, 6]);
        if (kind === 'number') add('flow', 'flow', 'speed', [-60, 60]);
      }
      add('label.text', 'label', 'label');
    }
    if (kind === 'bool') add('visible', 'visibility', 'direct');
    const label = record(mark.options.label);
    if (label?.text != null && kind === 'text') add('label.place', 'label position', 'direct', [0, 1], true);
    if (mark.kind === 'edges') {
      if (kind === 'number') {
        if (Array.isArray(mark.options.blend)) {
          add('blend.0', 'blend start', 'number', [0, 1], true);
          add('blend.1', 'blend end', 'number', [0, 1], true);
        } else add('blend', 'color change position', 'number', [0, 1], true);
      }
      for (const [index, marker] of (mark.options.markers ?? []).entries()) {
        const prefix = 'markers.' + index + '.', title = 'marker ' + (index + 1) + ' ';
        if (kind === 'number') {
          add(prefix + 'at', title + 'position', 'number', [0, 1], true);
          add(prefix + 'size', title + 'size', 'number', [2, 10], true);
          add(prefix + 'offset', title + 'offset', 'number', [-6, 6], true);
          if (record(record(marker)?.marker)?.symbol) add(prefix + 'marker.symbol.index', title + 'symbol index', 'direct', [0, 1], true);
        }
        if (kind === 'number' || kind === 'text') add(prefix + 'color', title + 'color', 'color', [0, 1], true);
        if (kind === 'bool') add(prefix + 'visible', title + 'visibility', 'direct', [0, 1], true);
      }
    }
    if (kind === 'number') {
      if (mark.options.glow) add('glow.opacity', 'glow opacity', 'number', [0, 1], true);
      if (mark.kind === 'vertices' && record(mark.options.marker)?.symbol) add('marker.symbol.index', 'symbol index', 'direct', [0, 1], true);
      if (label?.text != null) for (const [i, axis] of ['X', 'Y'].entries()) add('label.offset.' + i, 'label ' + axis + ' offset', 'number', [0, 12], true);
    }
    return result;
  });
}

export function categoryMap(values: readonly (string | number)[]): CustomColormap {
  const colors = ['#0072b2', '#e69f00', '#009e73', '#cc79a7', '#d55e00', '#56b4e9', '#785da7', '#737373'];
  return { kind: 'categorical', values: [...values], categories: values.map(String), colors: values.map((_, i) => colors[i % colors.length]!) };
}

export function speedDomain(id: string): [number, number] {
  const { output, basis } = measureOf(id);
  const reach = flowReach({ output: sampledName(output) ?? output, basis });
  return [-reach, reach];
}

export function bindColumn(info: FieldInfo, destination: Destination, samples: () => (string | number)[]): unknown {
  const id = info.id, { control, range } = destination;
  if (control === 'label' || control === 'direct') return field(id).toJSON();
  if (control === 'color') return nodeOf({ kind: 'colormap', field: id, colormap: info.kind === 'text' ? categoryMap(samples()) : 'viridis' });
  if (info.kind === 'text') {
    const values = samples();
    return field(id).match(values.map((value, i) => [value, range[0] + (range[1] - range[0]) * i / Math.max(1, values.length - 1)]), range[0]).toJSON();
  }
  return nodeOf({ kind: 'scale', field: id, scale: range, ...control === 'speed' && { domain: speedDomain(id) } }, numericConstraint(destination.path));
}
