<script lang="ts">
  import type { CaseDocument, Partition } from 'formats';
  import Dialog from 'ui/Dialog.svelte';
  import IconButton from 'ui/IconButton.svelte';
  import PropertyRow from 'ui/PropertyRow.svelte';
  import PropertySections from 'ui/PropertySections.svelte';
  let { document, partition, ondownload, onclose }: {
    document: CaseDocument; partition: Partition | null; ondownload: () => void; onclose: () => void;
  } = $props();
  const id = $props.id();
  const details = $derived(document.details);
  const shared = $derived(partition ? [...partition.external.values()].filter(members => members.length > 1).length : 0);
  const sections = $derived([
    { id: 'details', label: 'Details', icon: 'info' },
    { id: 'bases', label: 'Base values', icon: 'settings' },
    ...partition ? [{ id: 'partition', label: 'Partition', icon: 'partition' } as const] : [],
    ...details.notes ? [{ id: 'comments', label: 'Comments', icon: 'file' } as const] : [],
  ] as const);
</script>

<Dialog label="Case information" closeLabel="Close case information" {onclose}>
  {#snippet titleControls()}<IconButton label="Download case" icon="download" onclick={ondownload} />{/snippet}
  <div class="dialog-form">
    <PropertySections label="Case section" {sections}>
      <fieldset>
        <legend class="sr-only">Case details</legend>
        <section data-section="details" aria-labelledby={`${id}-details`}>
          <h3 id={`${id}-details`}>Details</h3>
          <PropertyRow label="Name"><input readonly value={details.name} /></PropertyRow>
          {#if details.description}
            <PropertyRow label="Description" --property-columns="minmax(0, 1fr)"><textarea readonly rows="3" value={details.description}></textarea></PropertyRow>
          {/if}
        </section>
        <section data-section="bases" aria-labelledby={`${id}-bases`}>
          <h3 id={`${id}-bases`}>Base values</h3>
          <PropertyRow label="Frequency base" unit="Hz"><input readonly aria-label="Frequency base (Hz)" type="number" value={details.baseHz} /></PropertyRow>
          <PropertyRow label="Power base" unit="VA"><input readonly aria-label="Power base (VA)" type="number" value={details.baseVA} /></PropertyRow>
        </section>
        {#if partition}
          <section data-section="partition" aria-labelledby={`${id}-partition`}>
            <h3 id={`${id}-partition`}>Partition</h3>
            <table class="c-table" aria-label="Partition membership" aria-describedby={`${id}-totals`}>
              <caption id={`${id}-totals`}>{partition.ids.length.toLocaleString()} {partition.ids.length === 1 ? 'bus' : 'buses'}, {shared.toLocaleString()} shared {shared === 1 ? 'bus' : 'buses'}</caption>
              <thead>
                <tr><th scope="col">Name</th><th scope="col">Internal buses</th><th scope="col">External buses</th></tr>
              </thead>
              <tbody>
                {#each partition.leaves as leaf (leaf.label)}
                  <tr>
                    <th scope="row">{leaf.label}</th>
                    <td>{leaf.internal.toLocaleString()}</td>
                    <td>{leaf.external.toLocaleString()}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </section>
        {/if}
        {#if details.notes}
          <section data-section="comments" aria-labelledby={`${id}-comments`}>
            <h3 id={`${id}-comments`}>Comments</h3>
            <textarea readonly aria-labelledby={`${id}-comments`} rows="4" value={details.notes}></textarea>
          </section>
        {/if}
      </fieldset>
    </PropertySections>
  </div>
</Dialog>

<style>
  fieldset { gap: 0; }
  table { width: 100%; }
  th { white-space: normal; }
  thead th:not(:first-child), td { padding-inline-start: var(--spacing-sm); text-align: end; }
  caption { caption-side: bottom; text-align: start; padding-top: var(--spacing-sm); text-wrap: balance; }
</style>
