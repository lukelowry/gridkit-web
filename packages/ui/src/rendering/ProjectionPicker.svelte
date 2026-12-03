<script lang="ts">
  import ChoiceRow from '../ui/ChoiceRow.svelte';
  import Icon from '../ui/Icon.svelte';
  import PickerPanel from '../ui/PickerPanel.svelte';
  import Popover from '../ui/Popover.svelte';
  type Projection = 'flat' | 'tilt' | 'globe';
  let { projection, earth, ready, onproject }: {
    projection: Projection; earth: boolean; ready: boolean; onproject: (projection: Projection) => void;
  } = $props();
  const choices = [{ value: 'flat', label: 'Flat' }, { value: 'tilt', label: 'Tilt' }, { value: 'globe', label: 'Globe' }] as const;
  const shown = $derived(choices.find(choice => choice.value === projection)!.label);
</script>

<Popover label="Projection" align="end">
  {#snippet trigger(id)}
    <button type="button" class="c-icon-btn" aria-label="Projection" aria-describedby={id + '-selection'} aria-haspopup="dialog"
      title={`Projection: ${shown}`} disabled={!ready} popovertarget={id}><Icon name={`projection-${projection}`} /></button>
    <span class="sr-only" id={id + '-selection'}>{shown}</span>
  {/snippet}
  {#snippet children(close)}
    <PickerPanel label="Find projections" search={false}>
      {#snippet header()}<h2>Projection</h2>{/snippet}
      {#each choices as choice (choice.value)}
        {@const unavailable = choice.value === 'globe' && !earth}
        <ChoiceRow icon={`projection-${choice.value}`} label={choice.label} selected={projection === choice.value} disabled={unavailable}
          title={unavailable ? 'Globe needs geographic bus coordinates' : undefined} onselect={() => { close(); onproject(choice.value); }} />
      {/each}
    </PickerPanel>
  {/snippet}
</Popover>
