<script lang="ts">
  import SettingsHeading from '../preferences/SettingsHeading.svelte';
  import { version as svelte } from 'svelte/package.json';
  import { dependencies } from '../../package.json';

  let { image, components }: { image: string | undefined; components: [string, string][] } = $props();
  const application = { 'GridKit Web': import.meta.env.BUILD_ID, Latkit: dependencies.latkit, Svelte: svelte };
  const source = $derived(image?.match(/^ghcr\.io\/birchfieldresearchgroup\/(gridkit(?:-wasm)?):([\w.-]+)$/));
</script>

<section aria-label="About">
  <SettingsHeading label="About" />
  <h4>Application</h4>
  <dl class="settings-values">
    {#each Object.entries(application) as [name, version] (name)}
      <div class="settings-row"><dt>{name}</dt><dd>{version}</dd></div>
    {/each}
  </dl>
  <h4>Solver</h4>
  <dl class="settings-values">
    {#if source}
      <div class="settings-row">
        <dt>GHCR image</dt>
        <dd>
          <a href="https://github.com/orgs/birchfieldresearchgroup/packages/container/package/{source[1]}"
            title={image} target="_blank" rel="noopener noreferrer">{source[1]}:{source[2]}</a>
        </dd>
      </div>
    {/if}
    {#each components as [name, version] (name)}
      <div class="settings-row"><dt>{name}</dt><dd>{version}</dd></div>
    {/each}
    {#if !source && !components.length}
      <div class="settings-row"><dt>Solver</dt><dd>Untracked</dd></div>
    {/if}
  </dl>
</section>

<style>
  a { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    color: var(--color-primary-text); text-underline-offset: 0.2em; }
  a:hover { text-decoration-thickness: 2px; }
</style>
