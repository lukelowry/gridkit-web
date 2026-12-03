<script lang="ts">
  import { record, type CaseDocument, type State } from '@gridkit/library';
  import Menu from '../ui/Menu.svelte';
  import type { MenuItem } from '../ui/menu.js';
  import type { PreferencesState } from '../preferences/state.svelte.js';
  import { networkPlan } from '../rendering/scene.js';
  import { encodingOf } from './encoding.js';
  import { optionReads } from '../domain/expressions.js';
  import { measureOf } from '../domain/measure.js';
  import { bindColumn, destinationsFor, type ColumnSource, type Destination } from './bindings.js';
  import { categoryExamples } from './numeric.js';
  import { isGeographic } from '../rendering/data.js';
  import { themeColors } from '../ui/color.js';
  import { paletteTokens } from './defaults.js';
  import BindingEditor from './BindingEditor.svelte';

  let { document, state: selectedState, preferences, simulation, sources, at, label, onclose }: {
    document: CaseDocument; state: State | null; preferences: PreferencesState; simulation: boolean; sources: ColumnSource[];
    at: { x: number; y: number }; label: string; onclose: () => void;
  } = $props();
  let editing = $state.raw<{ destination: Destination; source: ColumnSource; value: unknown }>();
  const plan = $derived(networkPlan({ document, state: selectedState, preferences, geographic: isGeographic(document), simulation }));
  function sample(source: ColumnSource) {
    const values = categoryExamples(document, source.target, source.field.id, selectedState);
    return values.length ? values : [source.field.kind === 'text' ? 'Category 1' : 1];
  }
  function actions(source: ColumnSource): MenuItem[][] {
    const common: MenuItem[] = [], advanced: MenuItem[] = [], edits: MenuItem[] = [], resets: MenuItem[] = [];
    for (const d of destinationsFor(source, plan.marks)) {
      const overrides = preferences.networkLayers.bindings[d.mark];
      const mark = plan.marks.find(mark => mark.id === d.mark)!;
      const own = overrides && Object.hasOwn(overrides, d.path);
      const value = own ? overrides[d.path] : d.path.split('.').reduce<unknown>((v, k) => (Array.isArray(v) ? v[Number(k)] : record(v)?.[k]), mark.options);
      const ids = [...optionReads(d.path.includes('.') ? '' : d.path, value).fields].map(id => measureOf(id).output);
      const current = ids.includes(source.field.id);
      const title = d.label.charAt(0).toLowerCase() + d.label.slice(1);
      (d.advanced ? advanced : common).push({ label: d.label, ...(ids.length > 0 && { detail: ids.join(', ') }), disabled: current && !!own,
        run: () => preferences.setBinding(d.mark, d.path, bindColumn(source.field, d, () => sample(source))) });
      const encoding = d.control === 'direct' ? null : encodingOf(value, d.control);
      const editable = encoding && (encoding.kind !== 'formula' || record(value)?.match === '$' + source.field.id);
      if (current && editable && d.control !== 'direct' && (d.control !== 'label' || source.field.id.startsWith('simulation.'))) {
        edits.push({ label: 'Edit ' + title + '…', popup: 'dialog', run: () => { editing = { source, destination: d, value }; } });
      }
      if (own) resets.push({ label: 'Restore default ' + title, run: () => preferences.setBinding(d.mark, d.path, undefined) });
      if (current && (d.path === 'label.text' || d.path === 'flow'))
        edits.push({ label: 'Turn off ' + title, run: () => preferences.setBinding(d.mark, d.path, null) });
    }
    if (advanced.length) common.push({ label: 'More properties', children: advanced });
    return [common.length ? [{ label: 'Bind to', children: common }] : [], edits,
      resets.length > 1 ? [{ label: 'Restore defaults', children: resets }] : resets];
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

{#if editing}
  {@const edit = editing}
  <BindingEditor destination={edit.destination} output={edit.source.field} value={edit.value} samples={() => sample(edit.source)}
    fit={{ background: themeColors(paletteTokens).background, contrast: preferences.contrast === 'high' ? 7 : 4.5 }}
    onchange={node => preferences.setBinding(edit.destination.mark, edit.destination.path, node)} {onclose} />
{:else}
  <Menu {at} {label} {groups} onclose={() => queueMicrotask(() => { if (!editing) onclose(); })} />
{/if}
