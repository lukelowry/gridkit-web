import {
  grouped, measureOf, measureUnit, monitorOf, sampledName, signalLabel, spreadOf, type OpenCase, type OpenState, type SampledField,
} from 'case';
import { targetKey, type FieldInfo, type Partition, type WantedOutput } from 'formats';
import { checkMapping, defaultMapping, drawn, fieldOfMapping, rampCss, type Mapping, type MappingGroup, type MappingRow, type SignalValues } from 'mapping';
import type { Appearance } from 'preferences';
import type { RunSession } from 'run';
import { draw, type Beside, type Drawing } from './drawing.js';
import { onEarth, type ColorSetting, type NetworkPreferences } from './fields.js';
import { geographyOptions, type MapStyle } from './geography.js';
import { drawnBy, inherited, readable, signalsBy, stated, type Mappings, type Recorded } from './mappings.js';
import { markNames, marks, marksOf, tableOfMark, targetsOf, type Mark } from './marks.js';
import { membershipOf, partitioned } from './partition.js';
import { colorOf, labelOf, propertiesOf, type NetworkProperty } from './properties.js';
import type { NetworkSite } from './site.js';
import { networkLook, outOfService } from './theme.js';

/** What the network is drawn from. Each function answers what holds now. */
export interface NetworkInput {
  readonly opened: OpenCase;
  state(): OpenState | null;
  partition(): Partition | null;
  readonly preferences: NetworkPreferences;
  readonly appearance: Pick<Appearance, 'theme' | 'motion' | 'contrast' | 'colors'>;
  site(): { readonly network?: NetworkSite | undefined; readonly geography?: Readonly<Record<string, MapStyle>> | undefined };
  /** The run shown, whose outputs its marks can be mapped by. */
  run(): Pick<RunSession, 'outputsByTarget' | 'extent' | 'watch'> | null;
  /** The outputs the next run records, by target. */
  monitored(): ReadonlyMap<string, ReadonlySet<string>>;
}

/** What draws in each color setting, set or not, and in each mark: a CSS color, or a gradient of those its elements are mapped to. */
export type NetworkColors = Readonly<Record<ColorSetting | Mark, string>>;

/** How a case is drawn: what its buses and branches are mapped by, and the scene that makes. */
export class Network {
  #own = $state.raw<Mappings>({});
  readonly opened: OpenCase;
  constructor(private readonly input: NetworkInput, mappings: Mappings = {}) {
    this.opened = input.opened;
    this.#own = mappings;
  }
  /** Its own mappings, which last as long as the case is open. */
  get mappings() { return this.#own; }

  readonly #site = $derived.by(() => this.input.site().network ?? {});
  readonly #earth = $derived.by(() => onEarth(this.input.preferences.value, this.opened.document.geographic));
  readonly #spread = $derived.by(() => spreadOf(this.opened.document, this.#earth ? 'geographic' : 'network'));
  readonly #signals = $derived.by(() => signalsBy(this.opened.document, this.input.state(), this.input.partition()));
  get #mapped() { return { own: this.#own, signals: this.#signals, settings: this.input.preferences.value }; }
  /** The palettes and the ground its mappings are drawn in. */
  readonly look = $derived.by(() => networkLook(this.input.preferences.value, this.input.appearance, this.#site, this.#spread));
  /** The map under the case, or none. */
  readonly map = $derived.by(() => this.#earth ? geographyOptions(this.input.site().geography, this.input.preferences.value.geography).style : undefined);
  /** What draws while `recorded`, by mark and property. */
  #drawn(recorded: Recorded) {
    const mapped = this.#mapped;
    return markNames.flatMap(mark => {
      const labelled = drawnBy(mapped, mark, labelOf, recorded).length > 0;
      return propertiesOf(mark, mapped.settings.styles, labelled).flatMap(property => drawnBy(mapped, mark, property, recorded))
        .flatMap(reading => reading ? [{ mark, reading }] : []);
    });
  }

  /** What it reads of a run, once one is drawn. */
  readonly sampled = $derived.by((): readonly SampledField[] => this.#drawn(() => true).flatMap(({ mark, reading }) => {
    const field = sampledName(reading.field);
    return field === null ? [] : [{ table: tableOfMark(this.opened.document, mark), field }];
  }));
  /** What a run has to record for its own mappings. The voltage its buses are colored by otherwise is recorded unless the solver file leaves it out. */
  readonly wanted = $derived.by((): readonly WantedOutput[] => markNames.flatMap(mark => [...new Set(Object.values(this.#own[mark] ?? {}).flatMap(mapping => {
    const name = sampledName(fieldOfMapping(mapping) ?? '');
    return name === null ? [] : [monitorOf(measureOf(name).output)];
  }))].flatMap(output => targetsOf(this.opened.document, mark).map(target => ({ ...target, output })))));
  /** Whether any of its own mappings reads the state. */
  readonly usesState = $derived.by(() => markNames.some(mark => Object.values(this.#own[mark] ?? {}).some(mapping => 'field' in mapping && stated(mapping))));

  draw(beside: Beside): Drawing {
    const { input } = this;
    return draw({ document: this.opened.document, state: input.state(), partition: input.partition(), mapped: this.#mapped, look: this.look,
      settings: input.preferences.value, motion: input.appearance.motion, site: this.#site, earth: this.#earth, map: this.map, spread: this.#spread }, beside);
  }

  /** How the partition holds the bus `id`: `Internal, East`. */
  membership(id: string) {
    const partition = this.input.partition();
    return partition ? membershipOf(partition, id) : '';
  }

  // The panel of its mappings.
  /** Drops the mappings that read the partition, as it is put away. */
  clearPartition() {
    for (const mark of markNames) for (const [path, mapping] of Object.entries(this.#own[mark] ?? {}))
      if (partitioned(fieldOfMapping(mapping) ?? '')) this.#set(mark, path, undefined);
  }
  #set(mark: Mark, path: string, mapping: Mapping | undefined) {
    const { [path]: _, ...others } = this.#own[mark] ?? {}, next = mapping ? { ...others, [path]: mapping } : others;
    if (Object.keys(next).length) this.#own = { ...this.#own, [mark]: next }; else this.#reset(mark);
  }
  #reset(mark: Mark) {
    const { [mark]: _, ...others } = this.#own;
    this.#own = others;
  }

  readonly colors = $derived.by((): NetworkColors => {
    const { look, map } = this, { theme } = look, v = this.input.preferences.value;
    const of = (mark: Mark) => {
      const mapping = this.groups.find(({ id }) => id === mark)?.rows.find(({ property }) => property === colorOf)?.mapping;
      return mapping?.kind === 'colormap' ? rampCss(drawn(mapping.palette, look)) : undefined;
    };
    const buses = of('buses') ?? theme.vertex!.color!;
    return {
      networkBackground: look.background, networkLandColor: theme.earth!.ground!, networkMapColor: theme.line!.color!, networkTextColor: theme.text!.color!,
      networkGridColor: theme.grid!.color!, networkOceanColor: look.ocean, flowColor: theme.flow!.color!,
      outOfServiceColor: outOfService(v, look, v.networkOcean && !!(map?.land || map?.water)),
      hoverColor: theme.focus!.hover!, selectionColor: theme.focus!.selected!,
      // A branch without a color of its own goes from one of its buses' to the other's.
      buses, branches: of('branches') ?? theme.edge!.color ?? buses,
    };
  });

  readonly #values = $derived.by((): Readonly<Record<Mark, SignalValues>> => {
    const { opened } = this, { document } = opened, state = this.input.state(), run = this.input.run(), { baseHz } = document.details;
    const of = (mark: Mark): SignalValues => {
      const table = tableOfMark(document, mark), recorded = (field: string) => sampledName(field) !== null;
      const values: SignalValues = {
        baseHz,
        extent: async (of, signal) => {
          if (recorded(of.field)) return run ? run.extent(table, of, signal) : null;
          const each = await Promise.all(targetsOf(document, mark).map(target => opened.extent(target, of.field, { state, magnitude: of.magnitude }, signal)));
          const bounds = each.flatMap(extent => extent ?? []);
          return bounds.length ? [Math.min(...bounds), Math.max(...bounds)] : null;
        },
        watch(of, signal, update, failed) {
          if (recorded(of.field)) run?.watch(table, of, signal, update, failed);
          else values.extent(of, signal).then(extent => { if (!signal.aborted) update(extent); }, cause => { if (!signal.aborted) failed(cause); });
        },
        examples: (field, signal) => opened.examples(marks[mark].target, field, state, signal),
      };
      return values;
    };
    return { buses: of('buses'), branches: of('branches') };
  });

  /** A row for each property of its marks, whether anything is mapped to it or not. Of a run it offers what is monitored. */
  readonly groups = $derived.by((): readonly MappingGroup[] => {
    const { document } = this.opened, mapped = this.#mapped, run = this.input.run(), monitored = this.input.monitored();
    const recorded = run?.outputsByTarget.size ? run.outputsByTarget : null;
    return marksOf(document).map(mark => {
      const { name, target } = marks[mark], key = targetKey(target), held = recorded?.get(key), next = monitored.get(key);
      const there = readable(mapped, mark, (_, output) => !!run && !!(recorded ? held : next)?.has(output));
      const signals = [...mapped.signals[mark].values()].filter(({ id }) => { const output = sampledName(id); return output === null || held?.has(output) || next?.has(output); });
      /** Whether the run shown lacks a signal, which waits for the next. */
      const later = (id: string) => { const output = sampledName(id); return !!recorded && output !== null && !held?.has(output); };
      const row = (property: NetworkProperty): MappingRow => {
        const { path, title } = property, own = mapped.own[mark]?.[path], inherits = inherited(mapped, mark, property).find(there);
        const mapping = own?.kind === 'off' ? null : own ?? inherits ?? null, field = fieldOfMapping(mapping);
        const reads = field ? [measureOf(field)] : [], [read] = reads;
        const labelOfSignal = (id: string) => (partitioned(id) ? mapped.signals[mark].get(id)?.label : undefined) ?? signalLabel(id);
        return {
          key: `${mark}/${path}`, property, name: title[0]!.toUpperCase() + title.slice(1), label: `${name} ${title}`, mapping, reads,
          nextRun: reads.map(({ output }) => output).filter(later),
          unit: read ? measureUnit(mapped.signals[mark].get(read.output)?.unit, read.basis) : '',
          extents: read && sampledName(read.output) !== null ? { all: 'Whole simulation', shown: 'Each time step' } : { shown: 'Whole case' },
          values: this.#values[mark], signalLabel: labelOfSignal,
          choices() {
            const offered = signals.filter(signal => property.takes(signal));
            const choices: Pick<FieldInfo, 'id' | 'label'>[] = !read || offered.some(({ id }) => id === read.output) ? offered : [...offered, { id: read.output, label: '' }];
            return grouped(choices, ({ id }) => id, ({ id, label }) => ({ id, label: labelOfSignal(id), description: label, later: later(id) }));
          },
          choose: id => {
            const signal = mapped.signals[mark].get(id);
            if (read?.output === id || !signal) return;
            this.#set(mark, path, inherits && measureOf(inherits.field).output === id ? undefined : defaultMapping(property, signal, mapped.settings.changeColor));
          },
          set: next => { checkMapping(next, property.limit); this.#set(mark, path, next); },
          remove: read ? () => this.#set(mark, path, inherits ? { kind: 'off' } : undefined) : null,
        };
      };
      const labelled = !!fieldOfMapping(mapped.own[mark]?.[labelOf.path]);
      return { id: mark, name, rows: propertiesOf(mark, mapped.settings.styles, labelled).map(row), reset: mapped.own[mark] ? () => this.#reset(mark) : null };
    });
  });
}
