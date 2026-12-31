<script lang="ts">
  import { View, type LatkitError, type Scene } from 'latkit';
  import { latkit, reasonOf, renderSignal } from 'renderer';
  import { getAbortSignal, onMount } from 'svelte';
  import { themeColors } from 'ui';
  import LengthInput from 'ui/LengthInput.svelte';
  import { changed, type Change, type SymbolStyle } from './styles.js';
  import ValueInput from './ValueInput.svelte';
  import { parse } from './values.js';

  let { symbol, name, onchange }: { symbol: SymbolStyle; name: string; onchange: (symbol: SymbolStyle) => void } = $props();
  /** The symbol as edited here. The network draws it once latkit has drawn it here. */
  let trial = $derived(symbol);
  const change = (next: Change<SymbolStyle>) => { trial = changed(trial, next); };
  const id = $props.id();
  let canvas: HTMLCanvasElement;
  let view = $state.raw<View>();
  let fault = $state(''), refused = $state(false);
  /** Whether there is no preview to try a symbol in. */
  let blind = $state(false);
  /** What latkit says of the preview. A symbol it calls invalid stays here. */
  function report(causes: readonly unknown[]) {
    fault = causes.map(cause => reasonOf(cause)).join(' ');
    refused = causes.some(cause => (cause as Partial<LatkitError> | null)?.code === 'invalid');
  }
  const { ground } = themeColors({ ground: '--color-surface-1' });
  /** Each path once, side by side, on the ground of the fields beside them. */
  const preview = $derived.by((): Scene => {
    const { paths, stroke } = trial, each = paths.map((_, index) => index);
    return { space: { plane: { grid: 'off' } }, ease: 0, controls: 'none', theme: { background: ground },
      tables: { Symbols: { fields: { x: each, index: each } } },
      marks: [{ vertices: 'Symbols', position: ['$x', 0], radius: 10, color: '#377da6', marker: { symbol: { paths, index: '$index', ...stroke !== undefined && { stroke } } } }] };
  });
  onMount(() => {
    const life = new AbortController();
    let opened: View | undefined;
    void (async () => {
      try {
        const signal = renderSignal(life.signal), made = await View.create(canvas, preview, { gpu: await latkit(signal), signal });
        if (life.signal.aborted) { made.destroy(); return; }
        view = opened = made;
        made.on('failures', () => report(made.failures));
        report(made.failures);
      } catch (cause) { if (!life.signal.aborted) { report([cause]); blind = true; } }
    })();
    return () => { life.abort(); opened?.destroy(); };
  });
  $effect(() => {
    const next = trial, live = view;
    if (blind && next !== symbol) onchange(next);
    if (!live || live.scene === preview) return;
    const signal = getAbortSignal();
    try { live.scene = preview; }
    catch (cause) { report([cause]); return; }
    // Until it draws, the view answers for the symbol before.
    live.fit(undefined, { signal }).then(() => {
      if (signal.aborted) return;
      report(live.failures);
      if (!refused && next !== symbol) onchange(next);
    }, () => {});
  });
</script>

<div class="property-row"><span>Preview</span><canvas bind:this={canvas} aria-label={name + ' preview'}></canvas></div>
{#if fault}<span role="status" {id}>{fault}</span>{/if}
<label class="property-row">SVG paths <textarea aria-label={name + ' SVG paths, one per line'} value={trial.paths.join('\n')}
  aria-invalid={refused || undefined} aria-describedby={fault ? id : undefined}
  onchange={({ currentTarget: input }) => {
    const paths = input.value.split('\n').map(path => path.trim()).filter(Boolean);
    if (paths.length) change({ paths }); else input.value = trial.paths.join('\n');
  }}></textarea></label>
<label class="property-row">Path index <ValueInput label={name + ' path index'} value={trial.index} parse={parse.index} placeholder="0"
  onchange={index => change({ index })} /></label>
<label class="property-row">Outline <input aria-label={name + ' outline'} type="checkbox" checked={trial.stroke !== undefined}
  onchange={({ currentTarget }) => change({ stroke: currentTarget.checked ? 1 : undefined })} /></label>
{#if trial.stroke !== undefined}
  <div class="property-row"><span>Stroke width</span><LengthInput label={name + ' stroke width'} min={Number.MIN_VALUE} value={trial.stroke} onchange={stroke => change({ stroke })} /></div>
{/if}

<style>
  canvas { width: 100%; height: 3rem; border: 1px solid var(--color-divider); border-radius: var(--radius-md); }
</style>
