<script lang="ts">
  import { record, type CaseDocument, type State } from '@gridkit/library';
  import Menu from '../ui/Menu.svelte';
  import Dialog from '../ui/Dialog.svelte';
  import { frequencySignal, type FrequencySignal } from '../simulation/frequency.js';
  import { sampledName } from '../simulation/sampled.js';
  import type { MenuItem } from '../ui/menu.js';
  import type { PreferencesState } from '../preferences/state.svelte.js';
  import { networkPlan } from '../rendering/scene.js';
  import { encodingOf } from './encoding.js';
  import { optionReads } from '../domain/expressions.js';
  import { measureOf } from '../domain/measure.js';
  import { mapColumn, destinationsFor, type ColumnSource, type Destination } from './mappings.js';
  import { categoryExamples } from './numeric.js';
  import { isGeographic } from '../rendering/data.js';
  import { themeColors } from '../ui/color.js';
  import { paletteTokens } from './defaults.js';
  import MappingEditor from './MappingEditor.svelte';

  let { document, state: selectedState, preferences, simulation, sources, at, label, onclose }: {
    document: CaseDocument; state: State | null; preferences: PreferencesState; simulation: boolean; sources: ColumnSource[];
    at: { x: number; y: number }; label: string; onclose: () => void;
  } = $props();
  let editing = $state.raw<{ destination: Destination; source: ColumnSource; value: unknown }>();
  let calculation = $state.raw<FrequencySignal>();
  const plan = $derived(networkPlan({ document, state: selectedState, preferences, geographic: isGeographic(document), simulation }));
  function sample(source: ColumnSource) {
    const values = categoryExamples(document, source.target, source.field.id, selectedState);
    return values.length ? values : [source.field.kind === 'text' ? 'Category 1' : 1];
  }
  function actions(source: ColumnSource): MenuItem[][] {
    const common: MenuItem[] = [], advanced: MenuItem[] = [], edits: MenuItem[] = [], resets: MenuItem[] = [];
    for (const d of destinationsFor(source, plan.marks)) {
      const overrides = preferences.networkLayers.mappings[d.mark];
      const mark = plan.marks.find(mark => mark.id === d.mark)!;
      const own = overrides && Object.hasOwn(overrides, d.path);
      const value = own ? overrides[d.path] : d.path.split('.').reduce<unknown>((v, k) => (Array.isArray(v) ? v[Number(k)] : record(v)?.[k]), mark.options);
      const ids = [...optionReads(d.path.includes('.') ? '' : d.path, value).fields].map(id => measureOf(id).output);
      const current = ids.includes(source.field.id);
      const title = d.label.charAt(0).toLowerCase() + d.label.slice(1);
      (d.advanced ? advanced : common).push({ label: d.label, ...(ids.length > 0 && { detail: ids.join(', ') }), disabled: current && !!own,
        run: () => preferences.setMapping(d.mark, d.path, mapColumn(source.field, d, () => sample(source))) });
      const encoding = d.control === 'direct' ? null : encodingOf(value, d.control);
      const editable = encoding && (encoding.kind !== 'formula' || record(value)?.match === '$' + source.field.id);
      if (current && editable && d.control !== 'direct' && (d.control !== 'label' || source.field.id.startsWith('simulation.'))) {
        edits.push({ label: 'Edit ' + title + '…', popup: 'dialog', run: () => { editing = { source, destination: d, value }; } });
      }
      if (own) resets.push({ label: 'Restore default ' + title, run: () => preferences.setMapping(d.mark, d.path, undefined) });
      if (current && (d.path === 'label.text' || d.path === 'flow'))
        edits.push({ label: 'Turn off ' + title, run: () => preferences.setMapping(d.mark, d.path, null) });
    }
    if (advanced.length) common.push({ label: 'More properties', children: advanced });
    const signal = frequencySignal(sampledName(source.field.id) ?? '');
    return [common.length ? [{ label: 'Map to', children: common }] : [], edits,
      resets.length > 1 ? [{ label: 'Restore defaults', children: resets }] : resets,
      signal ? [{ label: 'Calculation details', popup: 'dialog', run: () => { calculation = signal; } }] : []];
  }
  const groups = $derived.by((): MenuItem[][] => {
    if (sources.length === 1) {
      const options = actions(sources[0]!);
      if (options.some(group => group.length)) return options;
    }
    const classes = sources.flatMap(source => {
      const children = actions(source).flat();
      return children.length ? [{ label: source.target.class ?? source.target.collection, children }] : [];
    });
    return classes.length ? [classes] : [[{ label: 'No compatible network properties', disabled: true, run() {} }]];
  });
</script>

{#if calculation}
  <Dialog label={calculation.label} compact {onclose}>
    <div class="property-list">
      <p>{calculation.absolute ? 'Bus frequency adds the case frequency to the local frequency deviation.' : 'Frequency deviation measures the local change from the case frequency.'}</p>
      <div class="property-row"><span>Case frequency</span><strong>{document.info.params.freq_base} Hz</strong></div>
      <div class="property-row"><span>Input</span><span>Voltage angle (Va), radians</span></div>
      <div class="property-row"><span>Deviation (Hz)</span><span>Wrapped angle change / (2π × elapsed seconds)</span></div>
      <p>The first sample, missing angles, equal timestamps, and intervals crossing a scheduled event have no frequency estimate.</p>
    </div>
  </Dialog>
{:else if editing}
  {@const edit = editing}
  <MappingEditor destination={edit.destination} output={edit.source.field} value={edit.value} samples={() => sample(edit.source)}
    fit={{ background: themeColors(paletteTokens).background, contrast: preferences.contrast === 'high' ? 7 : 4.5 }}
    onchange={node => preferences.setMapping(edit.destination.mark, edit.destination.path, node)} {onclose} />
{:else}
  <Menu {at} {label} {groups} onclose={() => queueMicrotask(() => { if (!editing && !calculation) onclose(); })} />
{/if}
