<script lang="ts">
  import { detailsOf } from '@gridkit/library';
  import { getSession, getWorkspace } from '../context.js';
  import Dialog from '../ui/Dialog.svelte';
  import Icon from '../ui/Icon.svelte';
  import PropertySections from '../ui/PropertySections.svelte';
  let { onclose }: { onclose: () => void } = $props();
  const workspace = getWorkspace(), session = getSession();
  const id = $props.id();
  const details = $derived(detailsOf(session.document.info));
  const partition = $derived(session.membership);
  const shared = $derived(partition ? [...partition.external.values()].filter(members => members.length > 1).length : 0);
  const sections = $derived([
    { id: 'details', label: 'Details', icon: 'info' },
    { id: 'bases', label: 'Base values', icon: 'settings' },
    ...partition ? [{ id: 'partition', label: 'Partition', icon: 'partition' } as const] : [],
    { id: 'comments', label: 'Comments', icon: 'file' },
  ] as const);
</script>

<Dialog label="Case information" closeLabel="Close case information" {onclose}>
  <div class="dialog-form">
    <PropertySections label="Case section" {sections}>
      <fieldset disabled={workspace.busy}>
        <legend class="sr-only">Case details</legend>
        <section data-section="details" aria-labelledby={`${id}-details`}>
          <h3 id={`${id}-details`}>Details</h3>
          <div class="property-row">
            <label for={`${id}-name`}>Name</label>
            <div class="property-control"><input readonly id={`${id}-name`} value={details.case_name} /></div>
          </div>
          <div class="property-row text-row">
            <label for={`${id}-description`}>Description</label>
            <div class="property-control"><textarea readonly id={`${id}-description`} rows="3" value={details.case_description}></textarea></div>
          </div>
        </section>
        <section data-section="bases" aria-labelledby={`${id}-bases`}>
          <h3 id={`${id}-bases`}>Base values</h3>
          <div class="property-row">
            <label for={`${id}-frequency`}>Frequency base <span class="field-unit">Hz</span></label>
            <div class="property-control property-field"><input readonly id={`${id}-frequency`} aria-label="Frequency base (Hz)" type="number" step="any" min="0" required value={details.freq_base} />
            </div>
          </div>
          <div class="property-row">
            <label for={`${id}-power`}>Power base <span class="field-unit">VA</span></label>
            <div class="property-control property-field"><input readonly id={`${id}-power`} aria-label="Power base (VA)" type="number" step="any" min="0" required value={details.va_base} />
            </div>
          </div>
        </section>
        {#if partition}
          <section data-section="partition" aria-labelledby={`${id}-partition`}>
            <h3 id={`${id}-partition`}>Partition</h3>
            <table aria-label="Partition membership" aria-describedby={`${id}-totals`}>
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
        <section data-section="comments" aria-labelledby={`${id}-comments`}>
          <h3 id={`${id}-comments`}>Comments</h3>
          <div class="property-row text-row">
            <label class="sr-only" for={`${id}-notes`}>Comments</label>
            <div class="property-control"><textarea readonly id={`${id}-notes`} rows="4" value={details.case_comments}></textarea></div>
          </div>
        </section>
      </fieldset>
    </PropertySections>
  </div>
  {#snippet leading()}
    <button type="button" class="c-icon-btn" aria-label="Download case" title="Download case" disabled={workspace.busy} onclick={workspace.downloadCase}><Icon name="download" /></button>
  {/snippet}
  {#snippet footer()}
    <button type="button" onclick={onclose}>Close</button>
  {/snippet}
</Dialog>

<style>
  fieldset { gap: 0; }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { padding-block: var(--spacing-sm); border-bottom: 1px solid var(--color-divider); text-align: end; }
  th { text-align: start; font-weight: inherit; }
  thead, caption { color: var(--color-text-3); font: var(--type-caption); }
  thead th:not(:first-child), td { padding-inline-start: var(--spacing-sm); text-align: end; overflow-wrap: normal; }
  td { white-space: nowrap; }
  caption { caption-side: bottom; text-align: start; padding-top: var(--spacing-sm); text-wrap: balance; }
  .text-row { grid-template-columns: minmax(0, 1fr); gap: var(--spacing-sm); padding-block: var(--spacing-md); }
</style>
