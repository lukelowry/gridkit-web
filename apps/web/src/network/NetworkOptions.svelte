<script lang="ts">
  import OptionsMenu from '../ui/OptionsMenu.svelte';
  import { preferenceFields } from 'workspace';
  import { geographyOptions } from './geography.js';
  import { getWorkspace } from '../context.js';
  import { tutorial } from '../ui/tutorial.js';

  type Projection = 'flat' | 'tilt' | 'globe';
  let { projection, earth, ready, onproject }: {
    projection: Projection; earth: boolean; ready: boolean; onproject: (projection: Projection) => void;
  } = $props();
  const { preferences } = getWorkspace();
  const maps = $derived(geographyOptions(preferences.site, preferences.value.geography));
  const choices = { flat: 'Flat', tilt: 'Tilt', globe: 'Globe' } as const;
  const projections = Object.keys(choices) as Projection[];
  const geography = preferenceFields.geography;
  const id = $props.id();
</script>

{#snippet layers()}
  <fieldset class="c-options">
    <legend class="sr-only">{geography.label}</legend>
    {#each maps.choices as { key, label } (key)}
      <label class="c-action"><input type="radio" name={id} checked={maps.selected.key === key}
        onchange={() => preferences.set('geography', key)} />{label}</label>
    {/each}
  </fieldset>
  {#if maps.style?.land || maps.style?.water}
    <div class="c-options">
      <label class="c-action"><input type="checkbox" checked={preferences.value.networkOcean}
        onchange={e => preferences.set('networkOcean', e.currentTarget.checked)} />{preferenceFields.networkOcean.label}</label>
    </div>
  {/if}
{/snippet}

<OptionsMenu label="Network options" disabled={!ready} {@attach tutorial('tilt')} groups={[[
  { label: 'Projection', detail: choices[projection], tutorial: 'tilt', groups: [projections.map(value => ({
    label: choices[value], tutorial: value === 'tilt' ? value : undefined, icon: `projection-${value}` as const, checked: projection === value, disabled: value === 'globe' && !earth,
    description: value === 'globe' && !earth ? 'Requires geographic coordinates' : undefined, run: () => onproject(value),
  }))] },
  { label: geography.label, detail: maps.selected.label, disabled: !earth,
    description: !earth ? 'Requires geographic coordinates' : undefined, panel: layers, width: 264 },
]]} />
