<script lang="ts">
  import { onMount } from 'svelte';
  import { View, symbol, type LatkitError, type Marker, type Scene } from 'latkit';
  import { themeColors } from '../ui/theme.js';
  import { latkit } from '../ui/latkit.js';
  import { renderSignal, type InputIssue } from 'workspace';
  import { reasonOf } from '../ui/errors.js';
  import LengthInput from '../ui/LengthInput.svelte';
  import AppearanceValue from './AppearanceValue.svelte';

  type SymbolOptions = Extract<Marker, { symbol: unknown }>['symbol'];
  let { spec, name, onchange, onissue }: { spec: SymbolOptions; name: string; onissue: InputIssue; onchange: <K extends keyof SymbolOptions>(key: K, value: SymbolOptions[K]) => void } = $props();
  let canvas: HTMLCanvasElement;
  let view = $state.raw<View>();
  let fault = $state(''), refused = $state(false);
  const id = $props.id();
  /** What latkit says of the preview. A symbol it calls invalid holds the settings back; a preview it cannot open does not. */
  function report(causes: readonly unknown[]) {
    fault = causes.map(cause => reasonOf(cause)).join(' ');
    refused = causes.some(cause => (cause as Partial<LatkitError> | null)?.code === 'invalid');
  }
  const ground = themeColors({ ground: '--color-surface-1' }).ground;
  const preview = $derived.by((): Scene => {
    // Use each path once. Field-driven indices on the case do not apply to this local table.
    const indices = spec.paths.map((_, index) => index);
    // The symbols alone, on the ground the fields beside them have.
    return { space: { plane: { grid: 'off' } }, ease: 0, controls: 'none', theme: { background: ground },
      tables: { Symbols: { fields: { x: indices, index: indices } } },
      marks: [{ vertices: 'Symbols', position: ['$x', 0], radius: 10, color: '#377da6',
        marker: symbol(spec.paths, { index: '$index', ...spec.stroke != null && { stroke: spec.stroke } }) }],
    };
  });
  onMount(() => {
    const abort = new AbortController();
    let opened: View | undefined;
    void (async () => {
      try {
        const signal = renderSignal(abort.signal);
        const gpu = await latkit(signal);
        abort.signal.throwIfAborted();
        opened = await View.create(canvas, preview, { gpu, signal });
        if (abort.signal.aborted) { opened.destroy(); return; }
        const made = view = opened;
        made.on('failures', () => report(made.failures));
        report(made.failures);
      } catch (cause) { if (!abort.signal.aborted) report([cause]); }
    })();
    return () => { abort.abort(); opened?.destroy(); onissue(id); };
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
<label class="settings-row">SVG paths <textarea aria-label={name + ' SVG paths, one per line'} value={spec.paths.join('\n')}
  aria-invalid={refused || undefined} aria-describedby={fault ? id : undefined}
  onchange={({ currentTarget }) => {
    const paths = currentTarget.value.split('\n').map(path => path.trim()).filter(Boolean);
    if (paths.length) onchange('paths', paths); else currentTarget.value = spec.paths.join('\n');
  }}></textarea></label>
<label class="settings-row">Path index <AppearanceValue label={name + ' path index'} value={spec.index} kind="index" placeholder="0" {onissue}
  onchange={index => onchange('index', index)} /></label>
<label class="settings-row">Outline <input aria-label={name + ' outline'} type="checkbox" checked={spec.stroke != null}
  onchange={({ currentTarget }) => onchange('stroke', currentTarget.checked ? 1 : null)} /></label>
{#if spec.stroke != null}
  <div class="settings-row"><span>Stroke width</span><LengthInput label={name + ' stroke width'} min={Number.MIN_VALUE} value={spec.stroke} onchange={stroke => onchange('stroke', stroke)} /></div>
{/if}

<style>
  canvas { width: 100%; height: 3rem; border: 1px solid var(--color-control-border); border-radius: var(--radius-md); }
</style>
