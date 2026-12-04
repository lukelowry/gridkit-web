import { field, when, type Camera, type Expr, type ExprInput, type LatkitError, type Mark, type Reach, type Scene, type Size } from 'latkit';
import { record, type CaseDocument, type State } from '@gridkit/library';
import { earthSpace, fittedSizes, resolveNetwork, networkTheme, oceanOf, type Palette } from '../mappings/defaults.js';
import { optionReads } from '../domain/expressions.js';
import { representation, type Diagnostic, type MarkDefinition } from '../domain/views.js';
import type { NetworkLayers } from '../mappings/resolve.js';
import type { PreferencesState } from '../preferences/state.svelte.js';
import type { GeographyLayer } from '../preferences/definitions.js';
import { legible, rgbOf } from '../ui/color.js';
import { controlsOf, resolveControls } from '../ui/latkit.js';
import { dataset, tableOf } from './data.js';
import { branchStateDataset, branchStateTable } from '../simulation/branches.js';
import { atRest, changed, networkFields, networkOption, type RecordedOutput } from '../simulation/sampled.js';

/** The space a scene draws in, by name; the earth's by projection. */
export const spaceOf = (scene: Scene) => { const space = record(scene.space); return String(record(space?.earth)?.projection ?? (typeof scene.space === 'string' ? scene.space : Object.keys(space ?? {})[0])); };
/** A scene's theme, when it sets one beyond its base. */
export const themeOf = (scene: Scene) => typeof scene.theme === 'object' ? scene.theme : undefined;

/** The mapping behind a scene mark; `null` for the marks the UI adds, such as geography, poles, and a mapping's rows at rest. */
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
  if (!Array.isArray(scale) || typeof own?.units !== 'number' || typeof own.atMost !== 'number') return size;
  const [low, high] = scale as [number, number];
  return { units: { mul: [size, own.units / own.atMost] }, atLeast: Math.min(Number(own.atLeast ?? 0), low), atMost: high };
}

/** A size a mapping scales across a band, held where a row of no change reads it, however far the view zooms in. */
function stillSize(rest: unknown): unknown {
  const node = record(rest), scale = node?.scale, domain = node?.domain;
  if (!node || !Array.isArray(scale) || !Array.isArray(domain)) return rest;
  const [low, high] = scale as [number, number], [from, to] = domain as [number, number];
  const size = low + (to === from ? 0 : Math.min(1, Math.max(0, -from / (to - from)))) * (high - low);
  return { ...node, scale: [size, size] };
}

interface NetworkOptions {
  layers: NetworkLayers;
  document: CaseDocument; state?: State | null; preferences: PreferencesState; palette?: Palette; geographic: boolean;
  globe?: boolean | undefined; simulation?: boolean;
  /** The outputs a run has installed, which marks read of their tables. */
  recorded?: readonly RecordedOutput[];
  /** The geography's tables, `[data, table]`, which draw under the case: its land and water filled over the ocean, or lines. */
  geography?: readonly { readonly table: readonly [data: string, table: string]; readonly kind: GeographyLayer['kind'] }[];
}

/** Resolve the marks independently of which recordings are ready to draw them. */
export function networkPlan({ document, state = null, preferences, palette, geographic, simulation = false, layers }: NetworkOptions) {
  const v = preferences.value, high = preferences.contrast === 'high';
  const theme = networkTheme(v, palette, preferences.theme);
  if (high) { theme.vertex = { ...theme.vertex, radius: 7 }; theme.edge = { ...theme.edge, width: 2.5 }; }
  return resolveNetwork({ source: { document, geographic, simulation, fields: networkFields(document, state) },
    preferences: v, theme, layers });
}

export function networkScene(options: NetworkOptions, resolved = networkPlan(options)): NetworkScene {
  const { document, preferences, palette, globe, simulation = false, recorded = [], geography = [] } = options;
  const v = preferences.value, high = preferences.contrast === 'high';
  const { drawing } = resolved;
  // Where a map fills its land, the earth's ground is the ocean, and the land takes the ground's color. Everything the case draws
  // reads on each, and on the view's background.
  const land = resolved.theme.earth?.ground, ocean = geography.some(layer => layer.kind !== 'lines') ? oceanOf(v, palette) : undefined;
  const grounds = [resolved.theme.background, land, ocean].filter(color => typeof color === 'string');
  const floor = Math.max(high ? 7 : 1, resolved.theme.contrast ?? v.networkContrast);
  const [r, g, b] = rgbOf(legible([palette?.line ?? '#808080'], grounds, floor)[0]!) ?? [128, 128, 128];
  const outOfService = v.outOfServiceColor || `rgba(${r},${g},${b},0.7)`;
  const present = new Set(['Bus', 'Signal', ...document.targets.map(tableOf)]);
  const diagnostics: Diagnostic[] = [...resolved.diagnostics];
  // Marks draw in one order however the network is seen: from the ground up, its geography and poles, then branches at rest,
  // then each mapping in its order, which by default has buses over the branches that meet them. Where depth
  // varies, the nearest opaque row shows whatever the order, so only translucent rows, such as those a selection dims, go by it,
  // as they do seen flat.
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
  // Branches at rest draw under the active ones.
  const resting: Mark[] = [];
  let withoutState: Map<string, MarkDefinition> | undefined;
  function inheritedStateOption(mark: MarkDefinition, property: string, value: unknown) {
    if (!options.state || ![...optionReads(property, value).fields].some(id => id.startsWith('state.'))) return undefined;
    withoutState ??= new Map(networkPlan({ ...options, state: null }).marks.map(mark => [mark.id, mark]));
    const base = record(withoutState.get(mark.id)?.options)?.[property];
    return networkOption(base, new Set(recorded.filter(output => output.table === tableOf(mark.target)).map(output => output.output)),
      tableOf(mark.target)!, 0, property);
  }
  for (const mark of resolved.marks) {
    const path = `network.marks.${mark.id}`, table = tableOf(mark.target), structure = representation(mark.target)?.[mark.kind];
    if (!table || !structure) { diagnostics.push({ path, code: 'unsupported', message: 'This class has no representation in this view.' }); continue; }
    if (!present.has(table)) continue; // A declared class may have no rows yet.
    const fallback: Record<string, ExprInput> = { elevation: 0, color: resolved.theme.missing ?? '#808080',
      radius: resolved.theme.vertex?.radius ?? 4, width: 1, visible: false, label: '' };
    const available = new Set(recorded.flatMap(output => output.table === table ? [output.output] : []));
    const changedRows = changed(mark.options, available, table, v.leastChange / 100);
    const activeBus = mark.kind === 'vertices' ? changedRows : null;
    const only = (options: Record<string, unknown>, rows: Expr) => (options.visible === undefined ? rows : rows.and(options.visible as ExprInput)).toJSON();
    /** `source` as latkit draws it: reading the run where it has the outputs, sized and raised in the drawing's lengths. */
    function drawn(source: Readonly<Record<string, unknown>>): Record<string, unknown> {
      const options: Record<string, unknown> = Object.fromEntries(Object.entries(source).map(([property, value]) =>
        [property, networkOption(value, available, table!, fallback[property] ?? 0, property, inheritedStateOption(mark, property, value), activeBus ?? undefined)]));
      for (const size of ['radius', 'width'] as const) if (options[size] !== undefined) options[size] = fitted(options[size], source[size], sizes[size]);
      // Elevation reads in the drawing's heights, so one mapping stands as tall on every case; a lone bus stands on the view's own.
      if (options.elevation != null) {
        const height = drawing.height || (earthSpace(resolved.space) ? 0.01 : 20);
        // Fit and branch endpoints both need a finite height, including rows where the mapping has no value.
        options.elevation = { fallback: [{ mul: [options.elevation, height] }, 0] };
      }
      // Bus classes share one table; a class's mark shows only its rows.
      if (table === 'Bus' && mark.target.class) options.visible = only(options, field('class').is(mark.target.class));
      return { ...options, ...structure, pick: true, select: true };
    }
    const options = drawn(mark.options);
    const palette = record(record(mark.options.color)?.colormap);
    const categoryLegend = palette?.kind === 'categorical' && options.legend === undefined ? { legend: { title: mark.target.class ?? mark.target.collection } } : {};
    const base: Record<string, unknown> = { name: mark.id, ...categoryLegend, ...options };
    // Branches attach to one vertex mark per table. Keep the bus and its endpoint on the same sampled geometry.
    if (activeBus) {
      const glow = record(base.glow);
      if (glow) base.glow = { ...glow, opacity: when(activeBus).then((glow.opacity ?? 0.25) as ExprInput).otherwise(0) };
      if (base.label != null) {
        const label = record(base.label);
        const style = label && 'text' in label ? label : { text: base.label };
        base.label = { ...style, text: when(activeBus).then(style.text as ExprInput).otherwise('') };
      }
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
    // A row whose every deviation stays within the least change draws at rest, under those that changed: as if none, without its
    // glow, comets, or label.
    const lit = mark.kind === 'edges' && changedRows?.or(open ?? false);
    if (lit) {
      const still = Object.fromEntries(Object.entries(mark.options).map(([property, value]) => {
        const rest = atRest(value, property, available);
        return [property, rest !== value && property === 'width' ? stillSize(rest) : rest];
      }));
      const rest = drawn({ ...still, glow: null, label: null, flow: 0 });
      resting.push(markOf(mark.kind, table, { ...rest, name: `${mark.id}:rest`, legend: null, visible: only(rest, lit.not()) }));
      base.visible = only(options, lit);
    }
    marks.push(markOf(mark.kind, table, base));
    entries.push({ mark, path });
  }
  const first = marks.length - entries.filter(entry => entry).length;
  marks.splice(first, 0, ...resting);
  entries.splice(first, 0, ...resting.map(() => null));
  const missing = legible([String(resolved.theme.missing)], grounds, floor)[0]!;
  const controls = controlsOf(v, preferences.motion), custom = resolved.controls;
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
    controls: resolveControls({ ...controls, reach }, custom, preferences.motion === 'reduce'),
    ease: simulation || preferences.motion === 'reduce' ? 0 : resolved.ease ?? v.animationMs / 1000,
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
