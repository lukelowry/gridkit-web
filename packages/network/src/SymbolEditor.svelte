<script lang="ts">
  import { View, type LatkitError, type Scene } from 'latkit';
  import { latkit, reasonOf, renderSignal } from 'renderer';
  import { onMount } from 'svelte';
  import { themeColors } from 'ui';
  import LengthInput from 'ui/LengthInput.svelte';
  import { changed, type Change, type SymbolStyle } from './styles.js';
  import ValueInput from './ValueInput.svelte';
  import { parse, type Issue } from './values.js';

  let { symbol, name, onissue, onchange }: { symbol: SymbolStyle; name: string; onissue: Issue; onchange: (symbol: SymbolStyle) => void } = $props();
  const change = (next: Change<SymbolStyle>) => onchange(changed(symbol, next));
  const id = $props.id();
  let canvas: HTMLCanvasElement;
  let view = $state.raw<View>();
  let fault = $state(''), refused = $state(false);
  /** What latkit says of the preview. A symbol it calls invalid holds the settings back. A preview it cannot open does not. */
  function report(causes: readonly unknown[]) {
    fault = causes.map(cause => reasonOf(cause)).join(' ');
    refused = causes.some(cause => (cause as Partial<LatkitError> | null)?.code === 'invalid');
  }
  const { ground } = themeColors({ ground: '--color-surface-1' });
  /** Each path once, side by side, on the ground of the fields beside them. */
  const preview = $derived.by((): Scene => {
    const { paths, stroke } = symbol, each = paths.map((_, index) => index);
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
      } catch (cause) { if (!life.signal.aborted) report([cause]); }
    })();
    return () => { life.abort(); opened?.destroy(); onissue(id); };
  });
  $effect(() => {
    if (!view || view.scene === preview) return;
    try { view.scene = preview; report(view.failures); }
    catch (cause) { report([cause]); return; }
    void view.fit().catch(() => {});
  });
  // A symbol latkit refuses here is one it refuses on the network: the settings wait until it draws.
  $effect(() => onissue(id, refused ? fault : undefined));
</script>

<div class="settings-row"><span>Preview</span><canvas bind:this={canvas} aria-label={name + ' preview'}></canvas></div>
{#if fault}<span role="status" {id}>{fault}</span>{/if}
<label class="settings-row">SVG paths <textarea aria-label={name + ' SVG paths, one per line'} value={symbol.paths.join('\n')}
  aria-invalid={refused || undefined} aria-describedby={fault ? id : undefined}
  onchange={({ currentTarget: input }) => {
    const paths = input.value.split('\n').map(path => path.trim()).filter(Boolean);
    if (paths.length) change({ paths }); else input.value = symbol.paths.join('\n');
  }}></textarea></label>
<label class="settings-row">Path index <ValueInput label={name + ' path index'} value={symbol.index} parse={parse.index} placeholder="0" {onissue}
  onchange={index => change({ index })} /></label>
<label class="settings-row">Outline <input aria-label={name + ' outline'} type="checkbox" checked={symbol.stroke !== undefined}
  onchange={({ currentTarget }) => change({ stroke: currentTarget.checked ? 1 : undefined })} /></label>
{#if symbol.stroke !== undefined}
  <div class="settings-row"><span>Stroke width</span><LengthInput label={name + ' stroke width'} min={Number.MIN_VALUE} value={symbol.stroke} onchange={stroke => change({ stroke })} /></div>
{/if}

<style>
  canvas { width: 100%; height: 3rem; border: 1px solid var(--color-control-border); border-radius: var(--radius-md); }
</style>
