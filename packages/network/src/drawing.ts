import { dataset, defaultBand, deviates, measuredOutput, measureOf, sampledName, type OpenState, type RecordedOutput, type Spread } from 'case';
import { nominalVoltage, type CaseDocument, type Partition } from 'formats';
import { field, when, type Expr, type ExprNode, type LatkitError, type Mark as SceneMark, type Reach, type Scene } from 'latkit';
import { categoryNames, expression, extentOf } from 'mapping';
import { controlsOf, legible, resolveControls, rgbOf, type RendererSettings } from 'renderer';
import { switchingName, switchingTable } from 'run';
import { recordedField } from 'solver';
import { classOf } from './classes.js';
import type { NetworkSettings } from './fields.js';
import { geographyLayers, type Geography, type MapStyle } from './geography.js';
import { drawnBy, stated, type Mapped, type Reading, type Recorded } from './mappings.js';
import { ends, marks, tableOfMark, type Mark } from './marks.js';
import { partitioned } from './partition.js';
import { labelOf, propertiesOf, type NetworkProperty } from './properties.js';
import { earthOf, planeOf, type NetworkSite } from './site.js';
import { fittedSizes, type NetworkLook } from './theme.js';

/** The fields read of each mark's elements, in the order they are written: a branch names its buses. */
export type Columns = ReadonlyMap<Mark, ReadonlySet<string>>;
/** The network as it is drawn: latkit's scene, and what its data must hold for it. */
export interface Drawing {
  readonly scene: Scene;
  /** Where the site or the projection holds the camera. One without a center or zoom still frames the case. */
  readonly camera?: NetworkSite['camera'];
  readonly space: 'plane' | 'mercator' | 'globe';
  /** The tables its elements are rows of, which frame it; none where the case has nothing to draw. */
  readonly tables: readonly [data: string, table: string][];
  readonly reads: {
    readonly case: Columns;
    readonly state: { readonly of: OpenState | null; readonly columns: Columns };
    readonly partition: { readonly of: Partition | null; readonly names: ReadonlySet<string> };
  };
  /** What each color of a mark stands for, where every value has its own. */
  readonly categories: readonly { readonly title: string; readonly names: readonly string[] }[];
  /** What latkit could not draw, by the option of the mark it is in. */
  failures(errors: readonly LatkitError[]): readonly { readonly path: string; readonly message: string }[];
}

/** What is drawn, whatever is recorded. */
interface Drawn {
  readonly document: CaseDocument;
  readonly state: OpenState | null;
  readonly partition: Partition | null;
  readonly mapped: Mapped;
  readonly settings: NetworkSettings & RendererSettings;
  readonly look: NetworkLook;
  readonly site: NetworkSite;
  readonly motion: 'reduce' | 'full';
  readonly earth: boolean;
  /** The map to draw on the earth. */
  readonly map: MapStyle | undefined;
  readonly spread: Spread;
}
/** What the view has beside the case. */
export interface Beside {
  /** The outputs a run has to draw, or null to draw the case itself. */
  readonly recorded: readonly RecordedOutput[] | null;
  /** Whether branches go in and out of service. */
  readonly switching?: boolean;
  /** The archive read last. A map of another draws once that is read. */
  readonly geography?: Geography | undefined;
}

type Options = Record<string, unknown>;
const at = (node: unknown, path: readonly string[]) => path.reduce<unknown>((node, key) => (node as Options | null | undefined)?.[key], node);
/** `node` with `value` at `path`, and all beside it as it was. */
function put(node: unknown, [key, ...rest]: readonly string[], value: unknown): unknown {
  if (key === undefined) return value;
  const next = Array.isArray(node) ? [...node] : /^\d+$/.test(key) ? [0, 0] : { ...node as Options };
  (next as Options)[key] = put((next as Options)[key], rest, value);
  return next;
}
const need = (columns: Map<Mark, Set<string>>, mark: Mark, ...names: readonly string[]) => {
  const held = columns.get(mark) ?? columns.set(mark, new Set()).get(mark)!;
  for (const name of names) held.add(name);
};
const either = ([first, ...rest]: readonly Expr[]) => first && rest.reduce((any, next) => any.or(next), first);

export function draw(drawn: Drawn, { recorded, switching = false, geography }: Beside): Drawing {
  const { document, state, partition, mapped, settings: v, look, site, motion, earth, map, spread } = drawn, { theme } = look;
  const { baseHz } = document.details, reduce = motion === 'reduce';
  const layers = map && geography?.url === map.url ? geographyLayers(geography, map, v.networkOcean) : [];
  // Where a map fills its land, the earth's ground is the ocean, and the land takes the ground's color. All that the case draws reads
  // on each, and on the view's background.
  const land = theme.earth?.ground, ocean = layers.some(({ kind }) => kind !== 'lines') ? look.ocean : undefined;
  const grounds = [look.background, land, ocean].filter(color => color !== undefined), readable = (color: string) => legible([color], grounds, look.contrast)[0]!;
  const outOfService = v.outOfServiceColor || `rgba(${(rgbOf(readable(look.line)) ?? [128, 128, 128]).join(',')},0.7)`;

  const caseColumns = new Map<Mark, Set<string>>(), stateColumns = new Map<Mark, Set<string>>(), memberships = new Set<string>();
  const categories: Drawing['categories'][number][] = [];
  const installed = new Set(recorded?.map(({ table, output }) => table + ':' + output));
  const holds: Recorded = (mark, output) => installed.has(tableOfMark(document, mark) + ':' + recordedField(output));
  const sizes = fittedSizes(spread, theme, v.networkMinRadius);
  const position = earth ? ['placement.geographic.longitude', 'placement.geographic.latitude'] : ['placement.network.x', 'placement.network.y'];
  const levels = mapped.signals.buses.get(nominalVoltage)?.kind === 'number';
  need(caseColumns, 'buses', ...position, ...levels ? [nominalVoltage] : []);

  function markOf(mark: Mark): SceneMark {
    const { name } = marks[mark], style: Options = v.styles[mark] ?? {}, table = tableOfMark(document, mark), over = [dataset, table] as [string, string];
    const [from, to] = ends.map(end => field(nominalVoltage).of(end));
    let options: Options = mark === 'buses'
      ? { vertices: over, position: position.map(name => '$' + name), marker: 'ellipse', ...sizes.radius && { radius: sizes.radius },
        ...levels && { priority: field(nominalVoltage) } }
      // A branch lies over others by its higher end's voltage.
      : { edges: over, ends, dash: false, ...sizes.width && { width: sizes.width }, ...levels && { priority: from!.max(to!) } };
    if (mark === 'branches') need(caseColumns, mark, ...ends);
    options = { name: mark, label: null, pick: true, select: true, ...options, ...style };

    /** Where latkit finds a signal of this mark's elements. */
    function read(id: string): Expr {
      const output = sampledName(id);
      if (output !== null) return measuredOutput(measureOf(output), { table, baseHz }, 'network');
      if (partitioned(id)) {
        memberships.add(id);
        const bus = field(id).from(['partition', 'Bus']);
        // A branch is in what both its buses are.
        return mark === 'buses' ? bus : bus.of(ends[0]).and(bus.of(ends[1]));
      }
      const kind = classOf(id);
      if (kind !== null) { need(caseColumns, mark, 'class'); return field('class').is(kind); }
      need(stated({ kind: 'field', field: id }) ? stateColumns : caseColumns, mark, id);
      return id.startsWith('state.') ? field(id).from(['state', table]) : field(id);
    }
    /** `mapping`, and what an element draws that its signal has no value for. One of the case or a state leaves it as it is unmapped. */
    function valueOf(property: NetworkProperty, mapping: Reading, next: Reading | undefined, plain: unknown): ExprNode {
      const own = expression(mapping, read, look), missing = property.missing(theme);
      if (sampledName(mapping.field) !== null) return { fallback: [own, missing] };
      const without = next ? valueOf(property, next, undefined, plain) : plain as ExprNode | undefined ?? (stated(mapping) ? missing : undefined);
      return without === undefined ? own : { fallback: [own, without] };
    }
    /** Whether each deviation drawn has gone its least share of the band it is drawn over. */
    const moved = new Map<string, Expr>();
    function follow(mapping: Reading) {
      const name = sampledName(mapping.field), measure = name !== null && measureOf(name);
      if (!measure || !deviates(measure) || !v.leastChange) return;
      const band = 'curve' in mapping && mapping.curve.domain === 'fixed' ? Math.max(...extentOf(mapping.curve).map(Math.abs)) : defaultBand(measure);
      moved.set(name + ' ' + band, read(mapping.field).abs().ge(v.leastChange / 100 * band));
    }

    const by = (property: NetworkProperty) => drawnBy(mapped, mark, property, holds);
    let pulses = !!options.glow;
    for (const property of propertiesOf(mark, v.styles, by(labelOf).length > 0)) {
      const [mapping, next] = by(property), path = property.path.split('.');
      if (!mapping) continue;
      for (const each of [mapping, next]) if (each) follow(each);
      const constant = at(options, path) as { atMost?: unknown } | undefined, size = path.length === 1 ? sizes[path[0] as keyof typeof sizes] : undefined;
      let value: unknown = valueOf(property, mapping, next, typeof constant === 'object' ? constant?.atMost : constant);
      if (property.path === 'elevation') value = { fallback: [{ mul: [value, spread.height || (earth ? 0.01 : 20)] }, 0] };
      // Zoomed out, a mapped size shrinks by the share the network's own do.
      else if (size?.atMost) value = { units: { mul: [value, size.units / size.atMost] }, atLeast: { mul: [value, size.atLeast / size.atMost] }, atMost: value };
      else if (property.path === 'glow.opacity') pulses = false;
      options = put(options, path, value) as Options;
      const palette = property.path === 'color' && mapping.kind === 'colormap' ? mapping.palette : null;
      if (palette && typeof palette === 'object' && palette.kind === 'categorical') {
        const classed = mapping.field === 'class', title = classed ? 'Class' : mapping.field === 'partition.name' ? 'Partition' : name;
        if (!classed) options.legend = { title };
        categories.push({ title, names: categoryNames(palette) });
      }
    }

    const changed = either([...moved.values()])?.fallback(false), glow = () => options.glow as { opacity?: ExprNode };
    if (changed && pulses) options.glow = { ...glow(), opacity: when(changed).then(glow().opacity ?? 0.25).otherwise(0) };
    // An open line stays there to select, muted and still.
    if (switching && mark === 'branches') {
      const open = field('inService').from([switchingName, switchingTable]).step().fallback(1).gt(0).not();
      const unless = (still: ExprNode, value: unknown) => when(open).then(still).otherwise(value as ExprNode);
      options.color = unless(outOfService, options.color ?? null);
      if (options.flow !== undefined) options.flow = unless(0, options.flow);
      if (options.glow) options.glow = { ...glow(), opacity: unless(0, glow().opacity ?? 0.25) };
    }
    return options as unknown as SceneMark;
  }

  // Latkit draws the first mark lowest: the map, its land under its lakes and lines, then the case, its buses on top.
  const under = layers.map(({ table, kind }): SceneMark => ({ ...kind === 'lines' ? { lines: table, width: 1 } : { areas: table, ...kind === 'water' && { color: look.ocean } },
    pick: false, theme: { focus: { dim: 1 } } }));
  const own: readonly Mark[] = document.ends.size ? ['branches', 'buses'] : ['buses'], siteEarth = earthOf(site);
  const projection = v.defaultProjection === 'globe' ? 'globe' : 'mercator';
  const tilt = site.camera?.pitch, pitch = v.defaultProjection === 'tilt' ? tilt || 45 : projection === 'globe' && siteEarth.projection === 'globe' ? tilt ?? 0 : 0;
  const camera = pitch || tilt ? { ...site.camera, pitch } : site.camera;
  // A map goes out until the world spans a third of the view, and anywhere on it. A drawing has no edge: it keeps a wide margin about
  // the case, where it cannot be lost.
  const reach: Reach = earth ? 'space' : { zoomOut: 4, pan: 4 };
  const scene: Scene = {
    space: earth ? { earth: { grid: v.networkGrid ? 'lines' : 'off', atmosphere: v.networkAtmosphere, ...siteEarth, projection } }
      : { plane: { grid: v.networkGrid ? { lines: { step: 10 } } : 'off', ...planeOf(site), y: v.planeY } },
    marks: [...under, ...own.map(markOf)],
    theme: { ...theme, ...ocean !== undefined && { earth: { ...theme.earth, ground: ocean }, area: { ...theme.area, ...land && { color: land } } },
      missing: readable(theme.missing!), contrast: look.contrast },
    // Only the buses a case does not place are laid out.
    layout: site.layout ?? (spread.placed ? 'none' : 'stress'),
    ...site.title !== undefined && { title: site.title },
    controls: resolveControls({ ...controlsOf(v, motion), reach }, site.controls, reduce),
    ease: recorded || reduce ? 0 : site.ease ?? v.animationMs / 1000,
  };
  return {
    scene, categories, space: earth ? projection : 'plane', ...camera && { camera },
    tables: document.ids('buses').length ? own.map(mark => [dataset, tableOfMark(document, mark)]) : [],
    reads: { case: caseColumns, state: { of: state, columns: stateColumns }, partition: { of: partition, names: memberships } },
    failures: errors => errors.map(({ steps, path, reason }) => {
      const [root, index, ...rest] = steps ?? [], mark = root === 'marks' ? own[Number(index) - under.length] : undefined;
      return { path: mark ? ['network', mark, ...rest].join('.') : path ?? 'network', message: reason };
    }),
  };
}
