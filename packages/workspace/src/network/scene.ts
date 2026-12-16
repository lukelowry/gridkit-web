import { field, when, type Camera, type ExprInput, type LatkitError, type Mark, type Reach, type Scene, type Size } from 'latkit';
import { record, type CaseDocument } from '@gridkit/library';
import { earthSpace, fittedSizes, oceanOf } from './defaults.js';
import { categoryNames, type ColorScale } from '../ramps.js';
import { colorScaleOf } from './encoding.js';
import { scaleMeasure } from './scales.js';
import { recordedField } from '../domain/derived.js';
import type { Diagnostic, MarkDefinition } from './marks.js';
import type { NetworkPlan } from './plan.js';
import { legible, rgbOf } from '../color.js';
import { controlsOf, resolveControls } from './controls.js';
import { dataset, targetOfTable } from '../domain/data.js';
import { geographyNames, type GeographyLayer } from './geography.svelte.js';
import { branchStateDataset, branchStateTable } from '../simulation/branches.js';
import { changed, networkOption } from './fields.js';
import type { RecordedOutput } from '../simulation/sampled.js';

/** The space a scene draws in, by name; the earth's by projection. */
export const spaceOf = (scene: Scene) => { const space = record(scene.space); return String(record(space?.earth)?.projection ?? (typeof scene.space === 'string' ? scene.space : Object.keys(space ?? {})[0])); };
/** A scene's theme, when it sets one beyond its base. */
export const themeOf = (scene: Scene) => typeof scene.theme === 'object' ? scene.theme : undefined;

/** The mapping behind a scene mark; `null` for the marks the UI adds, such as geography and poles. */
export interface SceneMark { readonly mark: MarkDefinition; readonly path: string }
interface CategoryLegend { readonly title: string; readonly names: readonly string[] }
export interface NetworkScene {
  readonly scene: Scene;
  readonly scale: ColorScale | null;
  readonly categories: readonly CategoryLegend[];
  readonly stateId?: number | undefined;
  readonly partition?: NetworkPlan['partition'];
  readonly camera?: Partial<Camera>;
  /** One per scene mark, in order. */
  readonly entries: readonly (SceneMark | null)[];
  readonly diagnostics: readonly Diagnostic[];
}

/** Mapped options are plain JSON until latkit reads them as a mark. */
const markOf = (kind: 'vertices' | 'edges', table: string, options: Record<string, unknown>): Mark => kind === 'vertices'
  ? { vertices: [dataset, table], ...options } : { edges: [dataset, table], ...options };


/**
 * A size a mapping scales across pixels, fitted as the network's own are (`fittedSizes`): each row draws its own pixels where the
 * drawing's branches are as long as its fit draws them and closer, and shrinks as the view zooms out, to the share of them the
 * network's own sizes keep. Any other size stays as it is.
 */
function fitted(size: unknown, mapping: unknown, fit: Size | undefined): unknown {
  const own = record(fit);
  if (!Array.isArray(record(mapping)?.scale) || typeof own?.units !== 'number' || typeof own.atMost !== 'number' || own.atMost <= 0) return size;
  const most = own.atMost, share = (pixels: number) => ({ mul: [size, pixels / most] });
  return { units: share(own.units), atLeast: share(Number(own.atLeast ?? 0)), atMost: size };
}

interface SceneOptions {
  globe?: boolean | undefined;
  /** The outputs a run has installed, which marks read of their tables. */
  recorded?: readonly RecordedOutput[];
  /** The geography a map draws under the case: its land and water filled over the ocean, or lines. */
  geography?: readonly GeographyLayer[];
}

/**
 * The land about the South Pole, past the tiles' reach at 85.05°S, as a band to the pole. Its edges follow the parallels, so it
 * keeps points every 5° to bend with them on a globe.
 */
const southPole = { fields: { geometry: [[[...Array.from({ length: 73 }, (_, i) => [-180 + i * 5, -85]),
  ...Array.from({ length: 73 }, (_, i) => [180 - i * 5, -90]), [-180, -85]]]] } };

export function networkScene(resolved: NetworkPlan, { globe, recorded = [], geography: layers = [] }: SceneOptions = {}): NetworkScene {
  const { settings: v, motion, palette, simulation, drawing } = resolved;
  // Geography draws only on a map.
  const geography = earthSpace(resolved.space) ? layers : [], pole = geography.find(layer => layer.kind === 'land');
  // Where a map fills its land, the earth's ground is the ocean, and the land takes the ground's color. Everything the case draws
  // reads on each, and on the view's background.
  const land = resolved.theme.earth?.ground, ocean = geography.some(layer => layer.kind !== 'lines' && layer.shown) ? oceanOf(v, palette) : undefined;
  const grounds = [resolved.theme.background, land, ocean].filter(color => typeof color === 'string');
  const floor = resolved.fit.contrast;
  const [r, g, b] = rgbOf(legible([palette?.line ?? '#808080'], grounds, floor)[0]!) ?? [128, 128, 128];
  const outOfService = v.outOfServiceColor || `rgba(${r},${g},${b},0.7)`;
  const diagnostics = resolved.diagnostics;
  const marks: Mark[] = [], entries: (SceneMark | null)[] = [];
  // A map's land comes first, in the theme's area color, then its lakes in the ocean's, so both fill under the map's lines. A
  // selection never dims the map.
  const theme = { focus: { dim: 1 } };
  if (pole) {
    marks.push({ areas: 'south-pole', pick: false, theme, ...!pole.shown && { visible: false } });
    entries.push(null);
  }
  for (const { table: [data, table], kind, shown } of geography) {
    const hidden = !shown && { visible: false };
    marks.push(kind === 'lines' ? { lines: [data, table], width: 1, pick: false, theme, ...hidden }
      : { areas: [data, table], pick: false, theme, ...kind === 'water' && { color: oceanOf(v, palette) }, ...hidden });
    entries.push(null);
  }
  const sizes = fittedSizes(drawing, resolved.theme, v.networkMinRadius);
  if (v.networkPoles) {
    marks.push({ edges: [dataset, 'Bus'], poles: true, pick: false, ...sizes.width ? { width: sizes.width } : {} });
    entries.push(null);
  }
  const byTable = new Map<string, Set<string>>();
  for (const { table, output } of recorded) {
    let fields = byTable.get(table);
    if (!fields) byTable.set(table, fields = new Set());
    fields.add(output);
  }
  const empty = new Set<string>();
  const categories: CategoryLegend[] = [];
  const buses = simulation && resolved.marks.find(mark => mark.target.collection === 'buses');
  let scale: ColorScale | null = null;
  for (const mark of resolved.marks) {
    const { table, structure } = mark, path = 'network.marks.' + mark.id;
    const fallback: Record<string, ExprInput> = { elevation: 0, color: resolved.theme.missing ?? '#808080',
      radius: resolved.theme.vertex?.radius ?? 4, width: 1, visible: false, label: null };
    const samples = { table, ends: 'ends' in structure ? structure.ends : undefined, available: byTable.get(table) ?? empty, baseHz: resolved.document.info.params.freq_base };
    const options: Record<string, unknown> = {};
    for (const [property, value] of Object.entries(mark.options)) {
      const inherited = resolved.state && mark.stateProperties.has(property)
        ? networkOption(record(resolved.withoutState(mark.id)?.options)?.[property], samples, 0, property) : undefined;
      options[property] = networkOption(value, samples, fallback[property] ?? 0, property, inherited);
    }
    for (const size of ['radius', 'width'] as const) if (options[size] !== undefined)
      options[size] = fitted(options[size], record(mark.options)?.[size], sizes[size]);
    if (options.elevation != null) {
      const height = drawing.height || (earthSpace(resolved.space) ? 0.01 : 20);
      options.elevation = { fallback: [{ mul: [options.elevation, height] }, 0] };
    }
    if (table === 'Bus' && mark.target.class) {
      const rows = field('class').is(mark.target.class);
      options.visible = (options.visible === undefined ? rows : rows.and(options.visible as ExprInput)).toJSON();
    }
    // A legend describes the installed recording, which may still be waiting for a requested output.
    const paint = mark.options.color;
    const map = paint && typeof paint === 'object' && 'colormap' in paint ? paint.colormap : null;
    if (map && options.legend !== null) {
      const color = colorScaleOf(paint);
      const read = color && scaleMeasure(color.field, color.magnitude, resolved.fields(mark.target));
      const available = !read?.recorded || samples.available.has(recordedField(read.recorded));
      if (available && mark === buses && color && read) {
        const { info, measure, unit, signed } = read;
        const name = (info?.label ?? measure.output) + (color.magnitude ? ' magnitude' : '') + (unit ? ' (' + unit + ')' : '');
        scale = { name, map: color.map, domain: color.domain, signed, fit: resolved.fit };
      }
      if (available && typeof map === 'object' && map.kind === 'categorical' && Array.isArray(map.colors)) {
        const title = color?.field === 'partition.name' ? 'Partition' : mark.target.class ?? table;
        if (options.legend === undefined) options.legend = { title };
        const custom = record(options.legend)?.title;
        categories.push({ title: typeof custom === 'string' ? custom : title, names: categoryNames(map) });
      }
    }
    const base: Record<string, unknown> = { name: mark.id, ...options, ...structure, pick: true, select: true };
    const glow = record(base.glow), opacity = record(mark.options.glow)?.opacity;
    if (glow && (opacity === undefined || typeof opacity === 'number') && !mark.mappedGlowOpacity) {
      const emphasis = changed(mark.options, samples, v.leastChange / 100);
      if (emphasis) base.glow = { ...glow, opacity: when(emphasis).then((opacity ?? 0.25) as number).otherwise(0) };
    }
    // Keep open lines selectable, muted and without flow or glow.
    const open = simulation && table === 'Branch' && mark.kind === 'edges' ? field('inService').from([branchStateDataset, branchStateTable]).step().gt(0).not() : null;
    if (open) {
      const glow = record(base.glow);
      Object.assign(base, { color: when(open).then(outOfService).otherwise((base.color ?? null) as ExprInput),
        ...base.flow !== undefined && { flow: when(open).then(0).otherwise(base.flow as ExprInput) },
        ...glow && { glow: { ...glow, opacity: when(open).then(0).otherwise((glow.opacity ?? 0.25) as ExprInput) } } });
    }
    marks.push(markOf(mark.kind, table, base));
    entries.push({ mark, path });
  }
  const missing = legible([String(resolved.theme.missing)], grounds, floor)[0]!;
  const controls = controlsOf(v, motion), custom = resolved.controls;
  // A map goes as far as the earth does: out until the world spans a third of the view, and anywhere on it. A drawing has no
  // edge, so it keeps a wide margin about the case, where it cannot be lost. A view's own reach replaces either.
  const reach: Reach = earthSpace(resolved.space) ? 'space' : { zoomOut: 4, pan: 4 };
  const earth = typeof resolved.space === 'object' && 'earth' in resolved.space ? resolved.space.earth : {};
  const scene: Scene = {
    space: earthSpace(resolved.space) ? { earth: { grid: v.networkGrid ? 'lines' : 'off', atmosphere: v.networkAtmosphere, ...earth, projection: globe === undefined ? earth.projection ?? (v.defaultProjection === 'globe' ? 'globe' : 'mercator') : globe ? 'globe' : 'mercator' } }
      : { plane: { grid: v.networkGrid ? { lines: { step: 10 } } : 'off', ...typeof resolved.space === 'object' && 'plane' in resolved.space && resolved.space.plane } },
    ...pole && { tables: { 'south-pole': southPole } },
    marks, theme: { ...resolved.theme, ...ocean && { earth: { ...resolved.theme.earth, ground: ocean }, area: { ...resolved.theme.area, ...land && { color: land } } },
      missing, contrast: floor },
    // A network lays out only the buses its case does not place.
    layout: resolved.layout ?? (drawing.placed ? 'none' : 'stress'),
    ...resolved.title !== undefined && { title: resolved.title },
    controls: resolveControls({ ...controls, reach }, custom, motion === 'reduce'),
    ease: simulation || motion === 'reduce' ? 0 : resolved.ease ?? v.animationMs / 1000,
  };
  return { scene, entries, scale, categories, diagnostics, stateId: resolved.state?.id, partition: resolved.partition, ...resolved.camera && { camera: resolved.camera } };
}

const drawn = new WeakMap<NetworkScene, ReadonlySet<string>>();
/** The case tables `input` draws. */
export function sceneTables(input: NetworkScene): ReadonlySet<string> {
  let tables = drawn.get(input);
  if (!tables) drawn.set(input, tables = new Set(input.scene.marks?.flatMap(mark => {
    const input = 'vertices' in mark ? mark.vertices : 'edges' in mark ? mark.edges : 'lines' in mark ? mark.lines : mark.areas;
    if (typeof input === 'string') return [];
    const [data, table] = 'toJSON' in input ? input.toJSON() : input;
    return data === dataset ? [table] : [];
  })));
  return tables;
}

/** Case columns required by the resolved marks, including the far side of a reference. */
export function sceneFields(input: NetworkScene, document: CaseDocument) {
  const partition = new Set<string>();
  const fields = new Map<string, Set<string>>(), state = new Map<string, Set<string>>();
  const need = (table: string, source = fields) => {
    let names = source.get(table);
    if (!names) source.set(table, names = new Set());
    return names;
  };
  function read(table: string, value: unknown) {
    if (typeof value === 'string' && value.startsWith('$')) { need(table).add(value.slice(1)); return; }
    if (Array.isArray(value)) { for (const child of value) read(table, child); return; }
    const node = record(value);
    if (!node) return;
    if (typeof node.toJSON === 'function') { read(table, node.toJSON()); return; }
    if (typeof node.field === 'string') {
      if (typeof node.of === 'string') {
        need(table).add(node.of);
        const port = node.of.startsWith('ports.') && document.ports(targetOfTable(table))[node.of.slice('ports.'.length)];
        if (port && node.from == null) need(port.target === 'buses' ? 'Bus' : 'Signal').add(node.field);
      }
      if (Array.isArray(node.from) && node.from[0] === dataset) need(String(node.from[1])).add(node.field);
      else if (Array.isArray(node.from) && node.from[0] === 'state') need(String(node.from[1]), state).add(node.field);
      else if (Array.isArray(node.from) && node.from[0] === 'partition') partition.add(node.field);
      else if (node.from == null && node.of == null) need(table).add(node.field);
      return;
    }
    for (const child of Object.values(node)) read(table, child);
  }
  for (const mark of input.scene.marks ?? []) {
    const source = 'vertices' in mark ? mark.vertices : 'edges' in mark ? mark.edges : 'lines' in mark ? mark.lines : mark.areas;
    if (typeof source === 'string') continue;
    const [name, table] = 'toJSON' in source ? source.toJSON() : source;
    if (name !== dataset) continue;
    const names = need(table);
    if ('edges' in mark) {
      for (const end of mark.ends ?? []) names.add(end);
      if (mark.bends) names.add(mark.bends);
      if (mark.joins) need(mark.joins[0]).add(mark.joins[1]);
    }
    if ('geometry' in mark && typeof mark.geometry === 'string') names.add(mark.geometry);
    read(table, mark);
  }
  // latkit resolves references when a column is installed. A referenced table must already exist.
  for (const [table, names] of fields) {
    const ports = document.ports(targetOfTable(table));
    for (const name of names) {
      const port = name.startsWith('ports.') && ports[name.slice(6)];
      if (port) need(port.target === 'buses' ? 'Bus' : 'Signal');
    }
  }
  const ordered = new Map<string, Set<string>>();
  for (const table of ['Signal', 'Bus', ...fields.keys()]) {
    const names = fields.get(table);
    if (names) ordered.set(table, names);
  }
  return { case: ordered, state, partition };
}

/** Keep native steps intact, including names that contain a dot or look like an index. A geography's failed tiles are its own. */
export function failuresOf(input: NetworkScene, failures: readonly LatkitError[]): Diagnostic[] {
  return failures.map(({ steps, path, code, reason }) => {
    // Tiles that fail to fetch name their dataset first.
    const tiles = Object.values(geographyNames).find(name => code === 'io' && reason.startsWith(name + ': '));
    if (tiles) return { path: 'geography', code, message: reason.slice(tiles.length + 2) };
    const [root, index, option, ...children] = steps ?? [];
    const entry = root === 'marks' && typeof index === 'number' && input.entries[index];
    if (entry && typeof option === 'string' && Object.hasOwn(entry.mark.options, option)) {
      const suffix = children.map(step => typeof step === 'number' ? '[' + step + ']' : '[' + JSON.stringify(step) + ']').join('');
      path = entry.path + '.options.' + option + suffix;
    }
    return { path: path ?? 'network', code, message: reason, ...steps && { steps } };
  });
}
