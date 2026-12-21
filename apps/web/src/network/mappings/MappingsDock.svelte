<script lang="ts">
  import { tick } from 'svelte';
  import type { Preferences } from 'workspace';
  import { getSession } from '../../context.js';
  import DockPanel from '../../ui/DockPanel.svelte';
  import IconButton from '../../ui/IconButton.svelte';
  import MappingList from './MappingList.svelte';
  import MappingEditor from './MappingEditor.svelte';

  let { active, side, movable, collapsed = $bindable(false), onclose }: {
    active: boolean; side: Preferences['dockSide']; movable: boolean; collapsed?: boolean;
    onclose: () => void;
  } = $props();
  const { mappings } = getSession();
  let editing = $state('');
  const group = $derived(mappings.groups.find(item => item.scales.some(row => row.key === editing)));
  const selected = $derived(group?.scales.find(row => row.key === editing));
  let revision = $state(0);
  let list: HTMLDivElement | undefined;
  let back: HTMLButtonElement | undefined;

  async function edit(key: string) {
    editing = key;
    await tick();
    back?.focus({ preventScroll: true });
  }
  export function focus() {
    (list?.querySelector<HTMLElement>('[data-add]') ?? back)?.focus({ preventScroll: true });
  }
  async function showList() {
    const previous = editing;
    editing = '';
    await tick();
    const target = list?.querySelector<HTMLElement>('[data-key="' + CSS.escape(previous) + '"]');
    if (target) target.focus();
    else focus();
  }
</script>

<DockPanel panel="mappings" {side} {movable} bind:collapsed {onclose}>
  {#snippet actions()}
    {#if selected}
      <IconButton label="Back to mappings" icon="previous" onclick={showList} {@attach node => { back = node; }} />
      <IconButton label="Reset mapping" icon="undo" disabled={mappings.atDefault(selected)}
        onclick={() => { mappings.reset(selected); revision++; }} />
    {:else}
      <IconButton label="Reset case mappings" icon="undo" disabled={!mappings.customized}
        onclick={() => { mappings.reset(); focus(); }} />
    {/if}
  {/snippet}
  {#if selected && group}
    {#key revision}
      <MappingEditor {active} row={selected} target={group.mark.target} />
    {/key}
  {:else}
    <div class="list c-options" {@attach node => { list = node; }}>
      <MappingList onedit={edit} />
    </div>
  {/if}
</DockPanel>

<style>
  .list { overflow: auto; overscroll-behavior: contain; }
</style>
