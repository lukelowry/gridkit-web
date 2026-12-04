import { field, when, type Camera, type ExprInput, type LatkitError, type Mark, type Reach, type Scene, type Size } from 'latkit';
import { record } from '@gridkit/library';
import { earthSpace, fittedSizes, oceanOf } from '../mappings/defaults.js';
import type { Diagnostic, MarkDefinition } from '../domain/views.js';
import type { NetworkPlan } from '../mappings/plan.js';
import type { GeographyLayer } from '../preferences/definitions.js';
import { legible, rgbOf } from '../ui/color.js';
import { controlsOf, resolveControls } from '../ui/latkit.js';
import { dataset } from './data.js';
import { branchStateDataset, branchStateTable } from '../simulation/branches.js';
import { changed, networkOption, type RecordedOutput } from '../simulation/sampled.js';

/** The space a scene draws in, by name; the earth's by projection. */
export const spaceOf = (scene: Scene) => { const space = record(scene.space); return String(record(space?.earth)?.projection ?? (typeof scene.space === 'string' ? scene.space : Object.keys(space ?? {})[0])); };
/** A scene's theme, when it sets one beyond its base. */
export const themeOf = (scene: Scene) => typeof scene.theme === 'object' ? scene.theme : undefined;

/** The mapping behind a scene mark; `null` for the marks the UI adds, such as geography and poles. */
export interface SceneMark { readonly mark: MarkDefinition; readonly path: string }
export interface NetworkScene {
  readonly scene: Scene;
  readonly camera?: Partial<Camera>;
  /** One per scene mark, in order. */
  readonly entries: readonly (SceneMark | null)[];
  readonly diagnostics: readonly Diagnostic[];
}

/** Mapped options are plain JSON until latkit reads them as a mark. */
const markOf = (kind: 'vertices' | 'edges', table: string, options: Record<string, unknown>): Mark => kind === 'vertices'
  ? { vertices: [dataset, table], ...options } : { edges: [dataset, table], ...options };

/** An open breaker, as a one-line diagram draws one: a hollow square on the line. */
const breakerPath = 'M-.8-.8H.8V.8H-.8Z';

/**
 * A size a mapping scales across pixels, fitted as the network's own are (`fittedSizes`): those pixels where the drawing's branches
 * are as long as its fit draws them, shrinking as the view zooms out to the fit's least, and growing as it zooms in to the scale's
 * largest. Any other size stays as it is.
 */
function fitted(size: unknown, mapping: unknown, fit: Size | undefined): unknown {
  const scale = record(mapping)?.scale, own = record(fit);
  if (!Array.isArray(scale) || scale.length !== 2 || !scale.every(Number.isFinite)
    || typeof own?.units !== 'number' || typeof own.atMost !== 'number' || own.atMost <= 0) return size;
  const [low, high] = scale as [number, number];
  return { units: { mul: [size, own.units / own.atMost] }, atLeast: Math.min(Number(own.atLeast ?? 0), low, high), atMost: Math.max(low, high) };
}

interface SceneOptions {
  globe?: boolean | undefined;
  /** The outputs a run has installed, which marks read of their tables. */
  recorded?: readonly RecordedOutput[];
  /** The geography's tables, `[data, table]`, which draw under the case: its land and water filled over the ocean, or lines. */
  geography?: readonly { readonly table: readonly [data: string, table: string]; readonly kind: GeographyLayer['kind'] }[];
}

export function networkScene(resolved: NetworkPlan, { globe, recorded = [], geography = [] }: SceneOptions = {}): NetworkScene {
  const { settings: v, highContrast, motion, palette, simulation, drawing } = resolved;
  // Where a map fills its land, the earth's ground is the ocean, and the land takes the ground's color. Everything the case draws
  // reads on each, and on the view's background.
  const land = resolved.theme.earth?.ground, ocean = geography.some(layer => layer.kind !== 'lines') ? oceanOf(v, palette) : undefined;
  const grounds = [resolved.theme.background, land, ocean].filter(color => typeof color === 'string');
  const floor = Math.max(highContrast ? 7 : 1, resolved.theme.contrast ?? v.networkContrast);
  const [r, g, b] = rgbOf(legible([palette?.line ?? '#808080'], grounds, floor)[0]!) ?? [128, 128, 128];
  const outOfService = v.outOfServiceColor || `rgba(${r},${g},${b},0.7)`;
  const diagnostics = resolved.diagnostics;
  const marks: Mark[] = [], entries: (SceneMark | null)[] = [];
  // A map's land comes first, in the theme's area color, then its lakes in the ocean's, so both fill under the map's lines. A
  // selection never dims the map.
  for (const { table: [data, table], kind } of geography) {
    const theme = { focus: { dim: 1 } };
    marks.push(kind === 'lines' ? { lines: [data, table], width: 1, pick: false, theme }
      : { areas: [data, table], pick: false, theme, ...kind === 'water' && ocean && { color: ocean } });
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
  for (const mark of resolved.marks) {
    const { table, structure } = mark, path = 'network.marks.' + mark.id;
    const fallback: Record<string, ExprInput> = { elevation: 0, color: resolved.theme.missing ?? '#808080',
      radius: resolved.theme.vertex?.radius ?? 4, width: 1, visible: false, label: '' };
    const available = byTable.get(table) ?? empty;
    const options: Record<string, unknown> = {};
    for (const [property, value] of Object.entries(mark.options)) {
      const inherited = resolved.state && mark.stateProperties.has(property)
        ? networkOption(record(resolved.withoutState(mark.id)?.options)?.[property], available, table, 0, property) : undefined;
      options[property] = networkOption(value, available, table, fallback[property] ?? 0, property, inherited);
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
    const palette = record(record(mark.options.color)?.colormap);
    const categoryLegend = palette?.kind === 'categorical' && options.legend === undefined ? { legend: { title: mark.target.class ?? mark.target.collection } } : {};
    const base: Record<string, unknown> = { name: mark.id, ...categoryLegend, ...options, ...structure, pick: true, select: true };
    const glow = record(base.glow), opacity = record(mark.options.glow)?.opacity;
    if (glow && (opacity === undefined || typeof opacity === 'number') && !mark.mappedGlowOpacity) {
      const emphasis = changed(mark.options, available, table, v.leastChange / 100);
      if (emphasis) base.glow = { ...glow, opacity: when(emphasis).then((opacity ?? 0.25) as number).otherwise(0) };
    }
    // While results play, a branch out of service keeps its mark, so its hover and selection stay: in the color chosen, else muted,
    // with neither comets nor glow, and its breakers drawn open where it leaves each end. In service it keeps no color of its own, so
    // it blends its ends' colors as it does without results.
    const open = simulation && table === 'Branch' && mark.kind === 'edges' ? field('inService').from([branchStateDataset, branchStateTable]).gt(0).not() : null;
    if (open) {
      const glow = record(base.glow), breaker = (at: number) => ({ marker: { symbol: { paths: [breakerPath], stroke: 1.5 } }, at, color: outOfService, visible: open.toJSON() });
      Object.assign(base, { color: when(open).then(outOfService).otherwise((base.color ?? null) as ExprInput),
        ...base.flow !== undefined && { flow: when(open).then(0).otherwise(base.flow as ExprInput) },
        ...glow && { glow: { ...glow, opacity: when(open).then(0).otherwise((glow.opacity ?? 0.25) as ExprInput) } },
        markers: [...(base.markers as unknown[] | undefined) ?? [], breaker(0), breaker(1)].slice(-4) });
    }
    marks.push(markOf(mark.kind, table, base));
    entries.push({ mark, path });
  }
  const missing = legible([String(resolved.theme.missing)], grounds, floor)[0]!;
  const controls = controlsOf(v, motion), custom = resolved.controls;
  // A map goes as far as the earth does: out to the whole world, and anywhere on it. A drawing has no edge, so it keeps a wide
  // margin about the case, where it cannot be lost. A view's own reach replaces either.
  const reach: Reach = earthSpace(resolved.space) ? 'space' : { zoomOut: 4, pan: 4 };
  const earth = typeof resolved.space === 'object' && 'earth' in resolved.space ? resolved.space.earth : {};
  const scene: Scene = {
    space: earthSpace(resolved.space) ? { earth: { grid: v.networkGrid ? 'lines' : 'off', atmosphere: v.networkAtmosphere, ...earth, projection: globe === undefined ? earth.projection ?? (v.defaultProjection === 'globe' ? 'globe' : 'mercator') : globe ? 'globe' : 'mercator' } }
      : { plane: { grid: v.networkGrid ? { lines: { step: 10 } } : 'off', ...typeof resolved.space === 'object' && 'plane' in resolved.space && resolved.space.plane } },
    marks, theme: { ...resolved.theme, ...ocean && { earth: { ...resolved.theme.earth, ground: ocean }, area: { ...resolved.theme.area, ...land && { color: land } } },
      missing, contrast: floor },
    // A network lays out only the buses its case does not place.
    layout: resolved.layout ?? (drawing.placed ? 'none' : 'stress'),
    ...resolved.title !== undefined && { title: resolved.title },
    controls: resolveControls({ ...controls, reach }, custom, motion === 'reduce'),
    ease: simulation || motion === 'reduce' ? 0 : resolved.ease ?? v.animationMs / 1000,
  };
  return { scene, entries, diagnostics, ...resolved.camera && { camera: resolved.camera } };
}

const drawn = new WeakMap<NetworkScene, ReadonlySet<string>>();
/** The case tables `input` draws. */
export function tablesOf(input: NetworkScene): ReadonlySet<string> {
  let tables = drawn.get(input);
  if (!tables) drawn.set(input, tables = new Set(input.scene.marks?.flatMap(mark => {
    const input = 'vertices' in mark ? mark.vertices : 'edges' in mark ? mark.edges : 'lines' in mark ? mark.lines : mark.areas;
    if (typeof input === 'string') return [];
    const [data, table] = 'toJSON' in input ? input.toJSON() : input;
    return data === dataset ? [table] : [];
  })));
  return tables;
}

/** Keep native steps intact, including names that contain a dot or look like an index. */
export function failuresOf(input: NetworkScene, failures: readonly LatkitError[]): Diagnostic[] {
  return failures.map(({ steps, path, code, reason }) => {
    const [root, index, option, ...children] = steps ?? [];
    const entry = root === 'marks' && typeof index === 'number' && input.entries[index];
    if (entry && typeof option === 'string' && Object.hasOwn(entry.mark.options, option)) {
      const suffix = children.map(step => typeof step === 'number' ? '[' + step + ']' : '[' + JSON.stringify(step) + ']').join('');
      path = entry.path + '.options.' + option + suffix;
    }
    return { path: path ?? 'network', code, message: reason, ...steps && { steps } };
  });
}
