import type { Edges, Vertices, Scene, Theme, LatkitError, Camera } from 'latkit';
import { elementCatalog, record, type ElementTarget } from '@gridkit/library';

/** This browser's view settings, over the deployment's: the network's mappings and the monitor's settings. */
export interface SavedViews { readonly network?: unknown; readonly plot?: unknown }
/** Keeps the supported view namespace without discarding opaque options inside it. */
export function readSavedViews(input: unknown): SavedViews {
  const saved = record(input);
  return saved ? Object.fromEntries(['network', 'plot'].filter(key => Object.hasOwn(saved, key)).map(key => [key, saved[key]])) : {};
}

/**
 * How the network draws. Mark options remain opaque until resolved, so options latkit adds are kept.
 */
export interface MarkOptions { vertices: Vertices; edges: Edges }
export type MarkKind = keyof MarkOptions;
const structuralOptions = ['vertices', 'edges', 'name', 'ends', 'ports', 'contains', 'joins', 'drag', 'pick', 'select'] as const;
export type Properties<K extends MarkKind> = Partial<Omit<MarkOptions[K], typeof structuralOptions[number]>>;
export type MarkDefinition = { [K in MarkKind]: {
  readonly id: string; readonly target: ElementTarget; readonly kind: K; readonly options: Properties<K>;
} }[MarkKind];
export interface ViewConfig extends Pick<Scene, 'controls' | 'layout' | 'ease' | 'title'> {
  readonly camera?: Partial<Camera>;
  readonly space?: Scene['space'];
  readonly theme?: Exclude<Theme, string>;
  readonly marks?: readonly MarkDefinition[];
}
export interface MarkRef { readonly mark: string }
export type MappingOptions = Properties<'vertices'> & Properties<'edges'>;
export interface Diagnostic { readonly path: string; readonly message: string; readonly code: LatkitError['code'] | 'missing-field'; readonly steps?: readonly (string | number)[] }

/** The catalog owns each mark's table, ends, and ports; latkit validates everything else when a view shows it. */
export function optionIssue(option: string): string | null {
  return (structuralOptions as readonly string[]).includes(option) ? `${option} is structural and cannot be mapped.` : null;
}
export function optionValue(option: string, value: unknown): unknown {
  const issue = optionIssue(option);
  if (issue) throw new Error(issue);
  const data = json(value);
  if ((option === 'position' || option === 'size') && data !== null && !(Array.isArray(data) && data.length === 2)) throw new Error(`Map ${option} as a pair.`);
  return data;
}
/** Convert latkit builders via toJSON and own the resulting data; unlike case rows, these may be class instances. */
export function json<T>(value: T): T {
  const encoded = JSON.stringify(value, (_key, child: unknown) => {
    if (typeof child === 'number' && !Number.isFinite(child)) throw new Error('Mappings require finite numbers.');
    if (child === undefined || typeof child === 'function' || typeof child === 'bigint') throw new Error('Mappings must be JSON.');
    return child;
  });
  if (encoded === undefined) throw new Error('Mappings must be JSON.');
  return JSON.parse(encoded) as T;
}
function localField(value: unknown): string | null {
  if (typeof value === 'string' && value.startsWith('$')) return value.slice(1);
  const node = record(value);
  return node && Object.keys(node).length === 1 && typeof node.field === 'string' ? node.field : null;
}
export function recognize(value: unknown) {
  const node = record(value);
  const only = (...keys: string[]) => !!node && Object.keys(node).every(key => keys.includes(key));
  const field = localField(value);
  if (field !== null) return { kind: 'field' as const, field };
  const input = localField(node?.value);
  if (input !== null) {
    if (node?.scale && only('scale', 'value', 'domain')) return { kind: 'scale' as const, field: input, range: node.scale, domain: node.domain };
    if (node?.colormap && only('colormap', 'value', 'domain')) return { kind: 'colormap' as const, field: input, colormap: node.colormap, domain: node.domain };
  }
  if (node?.units !== undefined && only('units', 'atLeast', 'atMost')) return { kind: 'units' as const, value: node.units, atLeast: node.atLeast, atMost: node.atMost };
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') return { kind: 'constant' as const, value };
  return { kind: 'expression' as const, value };
}
export function readMark(value: unknown): MarkDefinition | null {
  const mark = record(value), target = record(mark?.target);
  if (!mark || typeof mark.id !== 'string' || !mark.id || !target || !['buses', 'devices', 'signals'].includes(String(target.collection))
    || (target.class !== undefined && typeof target.class !== 'string') || !['vertices', 'edges'].includes(String(mark.kind)) || !record(mark.options)) return null;
  return mark as unknown as MarkDefinition;
}

/** A catalog or deployment mark may apply to every class in its collection. */
export function sameMark(base: MarkDefinition, mark: MarkDefinition) {
  return base.id === mark.id && base.kind === mark.kind && base.target.collection === mark.target.collection &&
    (base.target.class === undefined || base.target.class === mark.target.class);
}

/** A coordinate system inherits attributes only from the same coordinate system. */
export function mergeSpace(base: unknown, own: unknown): unknown {
  if (own === undefined) return base;
  for (const kind of ['earth', 'plane']) {
    const before = record(record(base)?.[kind]), after = record(record(own)?.[kind]);
    if (before && after) return { [kind]: { ...before, ...after } };
  }
  return own;
}

export function mergeControls(base: unknown, own: unknown): unknown {
  const before = record(base), after = record(own);
  if (!before || !after) return own ?? base;
  return { ...before, ...after, ...(before.gestures || after.gestures
    ? { gestures: { ...record(before.gestures), ...record(after.gestures) } } : {}) };
}

/** Theme groups inherit independently, just as options inherit within each group in latkit. */
export function mergeTheme(base: Exclude<Theme, string>, override: Exclude<Theme, string> | Record<string, unknown>): Exclude<Theme, string> {
  function merge(before: unknown, after: unknown): unknown {
    const group = record(after);
    if (!group || Object.hasOwn(group, 'units')) return after;
    const result: Record<string, unknown> = { ...record(before) };
    for (const [key, value] of Object.entries(group)) result[key] = merge(result[key], value);
    return result;
  }
  return merge(base, override) as Exclude<Theme, string>;
}

/** Copies mark identities on first edit so every other property continues to inherit. */
export function mappingDraft(saved: SavedViews, defaults: () => readonly MarkDefinition[]) {
  let value = readSavedViews(saved);
  function viewData() {
    const data = value.network;
    if (data !== undefined && !record(data)) throw new Error('These mappings are unreadable. Reset to defaults before editing them.');
    return record(data) ?? {};
  }
  function marks(): unknown[] {
    const list = viewData().marks;
    if (list !== undefined && !Array.isArray(list)) throw new Error('This view has an unreadable mark list.');
    return list ? [...list as unknown[]] : defaults().map(mark => ({ ...mark, options: {} }));
  }
  function update(target: MarkRef, option: string, next: unknown, reset: boolean) {
    const list = marks(), index = list.findIndex(mark => readMark(mark)?.id === target.mark);
    const mark = readMark(list[index]);
    if (!mark) throw new Error(`Unknown mark: ${target.mark}.`);
    const options = { ...mark.options } as Record<string, unknown>;
    if (reset && !Object.hasOwn(options, option)) return;
    if (reset) delete options[option];
    else options[option] = optionValue(option, next);
    list[index] = { ...mark, options };
    value = { ...value, network: { ...viewData(), marks: list } };
  }
  return {
    get value(): SavedViews { return value; },
    map<K extends keyof MappingOptions>(target: MarkRef, option: K, next: Required<MappingOptions>[K]) { update(target, option, next, false); },
    reset(target: MarkRef, option: keyof MappingOptions) { update(target, option, undefined, true); },
    view(patch: Omit<ViewConfig, 'marks'>) {
      const data = json(patch);
      if (data.theme !== undefined && !record(data.theme)) throw new Error('Invalid theme.');
      value = { ...value, network: { ...viewData(), ...data } };
    },
    resetSpace() { const { space: _, ...network } = viewData(); value = { ...value, network }; },
  };
}
export type MappingTransaction = Omit<ReturnType<typeof mappingDraft>, 'value'>;

/** How the network draws an element: a bus as a marker, a model with two bus ends as an edge between them. */
export interface Representation {
  readonly vertices?: Record<string, never>;
  readonly edges?: Pick<Edges, 'ends' | 'joins'>;
}
export function representation(target: ElementTarget): Representation | undefined {
  if (target.collection === 'buses') return { vertices: {} };
  if (target.collection === 'signals') return undefined;
  const ends = elementCatalog.get(target.class ?? '')?.model.ends;
  return ends ? { edges: { ends: ends.map(name => `ports.${name}`) as [string, string] } } : undefined;
}

/** The marks that draw `targets` until a view lists its own: lines, each other edge model, then buses on top. */
export function defaultMarks(targets: readonly ElementTarget[] = []): MarkDefinition[] {
  const classes = new Map<string, ElementTarget>([['Branch', { collection: 'devices', class: 'Branch' }]]);
  for (const target of targets) if (target.collection === 'devices')
    classes.set(target.class!, target);
  const marks: MarkDefinition[] = [];
  for (const target of classes.values()) {
    const rep = representation(target);
    const id = target.class === 'Branch' ? 'branches' : `${target.collection}:${target.class}`;
    if (rep?.edges) marks.push({ id, target, kind: 'edges', options: {} });
    if (rep?.vertices) marks.push({ id, target, kind: 'vertices', options: {} });
  }
  marks.push({ id: 'buses', target: { collection: 'buses' }, kind: 'vertices', options: {} });
  return marks;
}
