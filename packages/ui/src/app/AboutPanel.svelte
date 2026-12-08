<script lang="ts">
  import SettingsHeading from '../preferences/SettingsHeading.svelte';
  import type { Engine } from '@gridkit/solver';
  import { version as svelte } from 'svelte/package.json';
  import { dependencies } from '../../package.json';

  /** The connected solver's versions; empty without one. */
  let { engine }: { engine: Engine } = $props();
  const sections = $derived([
    { label: 'Application', versions: { 'GridKit Web': import.meta.env.BUILD_ID, Latkit: dependencies.latkit, Svelte: svelte } },
    { label: 'Simulation engine', versions: engine },
  ]);
</script>

<section aria-label="About">
  <SettingsHeading label="About" />
  {#each sections as section (section.label)}
    <h4>{section.label}</h4>
    <dl class="settings-values">
      {#each Object.entries(section.versions) as [name, version] (name)}
        <div class="settings-row"><dt>{name}</dt><dd>{version}</dd></div>
      {:else}
        <div class="settings-row"><dt>{section.label}</dt><dd>Untracked</dd></div>
      {/each}
    </dl>
  {/each}
</section>
