<script lang="ts">
  import OptionsMenu from '../ui/OptionsMenu.svelte';
  import PreferenceControl from '../preferences/PreferenceControl.svelte';
  import { applies, preferenceFields } from '@gridkit/workspace';
  import { getWorkspace } from '../context.js';

  type Projection = 'flat' | 'tilt' | 'globe';
  let { projection, earth, ready, onproject }: {
    projection: Projection; earth: boolean; ready: boolean; onproject: (projection: Projection) => void;
  } = $props();
  const { preferences } = getWorkspace();
  const choices = { flat: 'Flat', tilt: 'Tilt', globe: 'Globe' } as const;
  const projections = Object.keys(choices) as Projection[];
  const geography = preferenceFields.geography;
  const id = $props.id();
</script>

{#snippet layers()}
  <fieldset class="c-options">
    <legend class="sr-only">{geography.label}</legend>
    {#each geography.options as layer (layer)}
      <label class="c-action"><input type="radio" name={id} checked={preferences.value.geography === layer}
        onchange={() => preferences.set('geography', layer)} />{geography.labels[layer]}</label>
    {/each}
  </fieldset>
  {#if applies('networkOcean', preferences.value)}
    <div class="c-options">
      {#if applies('geographyFile', preferences.value)}
        <label class="archive-field" for={id + '-archive'}>{preferenceFields.geographyFile.label}
          <PreferenceControl id={id + '-archive'} label={preferenceFields.geographyFile.label} preference={preferenceFields.geographyFile}
            value={preferences.value.geographyFile} onchange={file => preferences.set('geographyFile', file)} />
        </label>
      {/if}
      <label class="c-action"><input type="checkbox" checked={preferences.value.networkOcean}
        onchange={e => preferences.set('networkOcean', e.currentTarget.checked)} />{preferenceFields.networkOcean.label}</label>
    </div>
  {/if}
{/snippet}

<OptionsMenu label="Network options" disabled={!ready} groups={[[
  { label: 'Projection', detail: choices[projection], groups: [projections.map(value => ({
    label: choices[value], icon: `projection-${value}` as const, checked: projection === value, disabled: value === 'globe' && !earth,
    description: value === 'globe' && !earth ? 'Globe needs geographic bus coordinates' : undefined, run: () => onproject(value),
  }))] },
  { label: geography.label, detail: geography.labels[preferences.value.geography]!, disabled: !earth,
    description: !earth ? 'Geography needs geographic bus coordinates' : undefined, panel: layers, width: 264 },
]]} />

<style>
  .archive-field { display: grid; gap: var(--spacing-xs); padding: var(--spacing-xs) var(--spacing-sm); font: var(--type-caption); }
</style>
