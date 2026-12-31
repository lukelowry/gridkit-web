<script lang="ts">
  import SettingsHeading from './SettingsHeading.svelte';
  import { version as svelte } from 'svelte/package.json';

  let { versions }: { versions: Readonly<Record<string, string>> } = $props();
  const application = { 'GridKit Web': import.meta.env.BUILD_ID, Latkit: import.meta.env.LATKIT_VERSION, Svelte: svelte };
  const { GridKit, ...components } = $derived(versions);
</script>

<section aria-label="About">
  <SettingsHeading label="About" />
  <h4>Application</h4>
  <dl>
    {#each Object.entries(application) as [name, version] (name)}
      <div class="property-row"><dt>{name}</dt><dd>{version}</dd></div>
    {/each}
  </dl>
  {#if GridKit}
    <h4>Solver</h4>
    <dl>
      <div class="property-row">
        <dt>GridKit</dt>
        <dd>
          <a href="https://github.com/BirchfieldResearchGroup/gridkit-dist/releases/tag/v{GridKit}" target="_blank" rel="noopener noreferrer">{GridKit}</a>
        </dd>
      </div>
      {#each Object.entries(components) as [name, version] (name)}
        <div class="property-row"><dt>{name}</dt><dd>{version}</dd></div>
      {/each}
    </dl>
  {/if}
</section>

<style>
  dl { margin: 0; }
  a { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    color: var(--color-primary-text); text-underline-offset: 0.2em; }
  a:hover { text-decoration-thickness: 2px; }
</style>
