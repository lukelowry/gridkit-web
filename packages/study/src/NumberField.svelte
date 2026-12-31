<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';
  import type { StudyEditor } from './editor.svelte.js';
  import { describing, eventKey, fieldId, issueId } from './fields.js';

  /** A number of the solver file, or of one of its events, and what is wrong with it. */
  let { study, field, event, label, also = [], describedby, step = 'any', ...limits }: {
    study: StudyEditor; field: string; label: string;
    event?: { readonly index: number; readonly fields: Readonly<Record<string, unknown>> } | undefined;
    /** Where an issue concerns it and others. */
    also?: readonly string[];
    describedby?: string | undefined;
  } & Pick<HTMLInputAttributes, 'min' | 'max' | 'step'> = $props();
  const key = $derived(event ? eventKey(event.index, field) : field);
  const fields = $derived(event ? event.fields : study.value);
  const issues = $derived(describing(study, key, ...also));
</script>

<input id={fieldId(key)} aria-label={label} type="number" {step} {...limits} placeholder={field in fields ? 'Invalid' : 'Unspecified'}
  bind:value={() => { const value = fields[field]; return typeof value === 'number' ? value : undefined; }, next => study.setField(field, next, event?.index)}
  aria-invalid={!!issues || undefined} aria-describedby={[describedby, issues].filter(Boolean).join(' ') || undefined} />
<span class="sr-only" id={issueId(key)}>{study.issueAt(key)}</span>
