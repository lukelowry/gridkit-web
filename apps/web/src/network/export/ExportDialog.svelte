<script module lang="ts">
  let lastKind: 'image' | 'video' = 'image';
</script>

<script lang="ts">
  import { Video } from 'latkit';
  import { onMount, untrack } from 'svelte';
  import {
    errorMessage, fileName, pictureSizes, preferenceFields, speeds, type ExportRequest, type PreferenceKey,
    type Preferences,
  } from 'workspace';
  import { reasonOf } from '../../ui/errors.js';
  import { getWorkspace } from '../../context.js';
  import { canCopyPng, copy, downloadBlob, generatedBlob } from '../../ui/files.js';
  import PreferenceControl from '../../preferences/PreferenceControl.svelte';
  import Dialog from '../../ui/Dialog.svelte';
  import Icon from '../../ui/Icon.svelte';
  import LoadingBar from '../../ui/LoadingBar.svelte';
  import ExportPreview from './ExportPreview.svelte';
  import {
    heightFor, layoutOf, picture, pixelsOf, video, videoAlignment, videoSize,
    type Drawing, type ExportFrame, type NetworkCamera, type PictureSize, type Placement,
  } from './export.js';

  let { request, name, onclose }: { request: ExportRequest; name: string; onclose: () => void } = $props();
  const { preferences } = getWorkspace();
  const id = $props.id();
  const kinds = [{ id: 'image', label: 'Image' }, { id: 'video', label: 'Video' }] as const;
  const bits = { standard: 0.15, high: 0.3, best: 0.6 } as const satisfies Record<Preferences['exportVideoQuality'], number>;
  const copyAvailable = canCopyPng();
  let ready = $state.raw<{ name: string; blob: Blob } | null>(null);
  const noVideo = $derived(!request.run ? 'Run a simulation to export a video.' : typeof VideoEncoder !== 'function' ? 'This browser cannot encode video.' : '');
  let kind = $state<'image' | 'video'>(untrack(() => noVideo ? 'image' : lastKind));
  const range = untrack(() => request.run?.range ?? [0, 0]);
  const shownTime = untrack(() => request.run?.playhead.time ?? request.view.at);
  let start = $state(range[0]), end = $state(range[1]), speed = $state(untrack(() => request.run?.playhead.speed ?? 1));
  let position = $state(shownTime);
  let progress = $state<number | null>(null);
  let placement = $state.raw<Placement>(), share = $state<number>();
  let error = $state(''), copied = $state(false);
  let previewExpanded = $state(false);
  let preview = $state.raw<{ url: string; drawing: Drawing; camera: NetworkCamera }>();
  let previewError = $state(''), drawing = $state(false);
  let working = $state<AbortController>();
  let previewUrl: string | undefined, copiedTimer: ReturnType<typeof setTimeout> | undefined;
  const sizes = preferenceFields.exportSize;
  const screens = sizes.options.filter((key): key is keyof typeof pictureSizes =>
    key !== 'view' && key !== 'custom' && sizes.groups[key] !== 'Paper');

  onMount(() => () => {
    working?.abort();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    clearTimeout(copiedTimer);
  });
  const settings = $derived(preferences.value);
  const busy = $derived(!!working);
  const movie = $derived(kind === 'video');
  const fields = $derived(movie ? {
    ...preferenceFields,
    exportSize: { ...sizes, options: ['view', ...screens, 'custom'] as const },
    exportWidth: { ...preferenceFields.exportWidth, step: videoAlignment.width },
    exportHeight: { ...preferenceFields.exportHeight, step: videoAlignment.height },
  } : preferenceFields);
  const unavailable = $derived(movie && !!noVideo);
  const locked = $derived(busy || !!ready);
  const sizeKey = $derived(movie && sizes.groups[settings.exportSize] === 'Paper' ? 'view' : settings.exportSize);
  const preset = $derived(sizeKey === 'view' || sizeKey === 'custom' ? null : pictureSizes[sizeKey]);
  const paper = $derived(preset && 'width' in preset ? preset : null);
  const format = $derived(settings.exportFormat);
  const type = $derived(movie ? 'MP4' : preferenceFields.exportFormat.labels[format]);
  const filename = $derived(fileName(name) + (movie ? '.mp4' : '.' + format));
  const shown = $derived<ExportRequest>({ ...request, at: shownTime, plot: settings.exportPlot ? request.plot : undefined });
  const requestedSize = $derived.by<PictureSize>(() => {
    const scale = Number(settings.exportScale);
    if (sizeKey === 'view') return { layout: layoutOf(shown), ratio: scale };
    if (sizeKey === 'custom') return { layout: [settings.exportWidth / scale, settings.exportHeight / scale], ratio: scale };
    return paper ? { layout: [paper.width, heightFor(shown, paper.width)], ratio: paper.ratio } : preset as PictureSize;
  });
  const size = $derived(movie ? videoSize(requestedSize) : requestedSize);
  const look = $derived<Drawing>({ size, framing: settings.exportFraming, text: Number(settings.exportText), placement, share: shown.plot ? share : undefined });
  const pixels = $derived(pixelsOf(size));
  const adjusted = $derived(movie && sizeKey === 'custom' && (pixels[0] !== settings.exportWidth || pixels[1] !== settings.exportHeight));
  const transparent = $derived(!movie && format !== 'jpeg' && settings.exportBackground === 'transparent');
  const fps = $derived(Number(settings.exportFrameRate));
  const timed = $derived(Number.isFinite(start) && Number.isFinite(end) && end > start);
  const bitrate = $derived(Math.round(bits[settings.exportVideoQuality] * pixels[0] * pixels[1] * fps));
  const recordable = $derived(!movie || (!noVideo && timed));
  const duration = $derived((end - start) / speed);
  const previewTime = $derived(timed ? Math.min(end, Math.max(start, position)) : start);
  const frame = $derived<ExportFrame | undefined>(movie && timed ? {
    at: previewTime, turn: (previewTime - start) / speed * Number(settings.exportOrbit), span: [start, end],
  } : undefined);
  $effect(() => {
    if (unavailable) return;
    lastKind = kind;
    if (movie) void Video.prepare().catch(() => {});
  });

  $effect(() => {
    if (locked) return;
    previewError = '';
    if (!recordable) {
      preview = undefined;
      drawing = false;
      return;
    }
    const making = shown, options = look, clear = transparent, at = frame;
    const bounds = previewExpanded ? [Math.min(1800, window.innerWidth), Math.min(1200, window.innerHeight)] : [760, 520];
    const scale = Math.min(2, devicePixelRatio), { layout } = size;
    const small = { layout, ratio: Math.min(size.ratio, bounds[0]! * scale / layout[0], bounds[1]! * scale / layout[1]) };
    const abort = new AbortController();
    drawing = true;
    const timer = setTimeout(() => { void draw(making, options, small, clear, at, abort.signal); }, 60);
    return () => { clearTimeout(timer); abort.abort(); };
  });
  async function draw(making: ExportRequest, options: Drawing, small: PictureSize, clear: boolean, at: ExportFrame | undefined, signal: AbortSignal) {
    try {
      let camera: NetworkCamera | undefined;
      const blob = await picture(making, { ...options, size: small, format: 'png', transparent: clear, frame: at, signal,
        oncamera: next => { camera = next; } });
      if (signal.aborted) return;
      if (!camera) throw new Error('Network camera unavailable.');
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = URL.createObjectURL(blob);
      preview = { url: previewUrl, drawing: options, camera };
    } catch (cause) {
      if (!signal.aborted) {
        preview = undefined;
        previewError = reasonOf(cause, 'The preview could not be drawn.');
      }
    } finally { if (!signal.aborted) drawing = false; }
  }

  async function exportFile() {
    if (busy) { working?.abort(); return; }
    if (ready) {
      error = '';
      try { downloadBlob(ready.name, ready.blob); }
      catch (cause) { error = errorMessage(cause, 'Could not start the download.'); }
      return;
    }
    if (!recordable) return;
    const outputName = filename;
    const making = shown, options = look, abort = working = new AbortController(), { signal } = abort;
    error = '';
    progress = 0;
    try {
      if (movie) {
        const blob = await generatedBlob('video/mp4', output => video({ ...making, run: making.run! }, output, {
          ...options, fps, from: start, to: end, speed, orbit: Number(settings.exportOrbit), bitrate, signal,
          progress: done => { progress = done; },
        }));
        signal.throwIfAborted();
        ready = { name: outputName, blob };
      } else {
        const blob = await picture(making, { ...options, format, transparent, signal,
          ...format === 'jpeg' && { quality: settings.exportQuality } });
        signal.throwIfAborted();
        downloadBlob(outputName, blob);
        onclose();
      }
    } catch (cause) {
      if (!signal.aborted) error = reasonOf(cause, 'Could not export.');
    } finally {
      working = undefined;
      progress = null;
    }
  }
  function copyPicture() {
    if (busy || !recordable || !copyAvailable) return;
    const abort = working = new AbortController(), { signal } = abort;
    const making = shown, options = { ...look, format: 'png' as const, transparent, signal };
    error = '';
    void copy(() => picture(making, options)).then(() => {
      if (signal.aborted) return;
      copied = true;
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => { copied = false; }, 1600);
    }, (cause: unknown) => {
      if (!signal.aborted) {
        error = reasonOf(cause, 'Could not copy the picture.');
        abort.abort();
      }
    })
      .finally(() => { if (working === abort) working = undefined; });
  }
  function close() { if (busy) working?.abort(); else onclose(); }
  function step(event: KeyboardEvent) {
    const next = event.key === 'ArrowLeft' || event.key === 'Home' ? 'image' : event.key === 'ArrowRight' || event.key === 'End' ? 'video' : null;
    if (!next) return;
    event.preventDefault(); kind = next;
    window.document.getElementById(`${id}-${next}`)?.focus();
  }
  const clamp = (time: number) => Number.isFinite(time) ? Math.min(range[1], Math.max(range[0], time)) : range[0];
</script>

{#snippet row(key: PreferenceKey)}
  {@const label = preferenceFields[key].label}
  {@const value = key === 'exportSize' ? sizeKey : key === 'exportWidth' ? pixels[0] : key === 'exportHeight' ? pixels[1] : settings[key]}
  <div class="property-row">
    <label for="{id}-{key}">{label}</label>
    <div class="property-control">
      <PreferenceControl preference={fields[key]} {value} {label} id="{id}-{key}" onchange={next => {
        if (key === 'exportFraming') placement = undefined;
        preferences.set(key, next);
      }} />
    </div>
  </div>
{/snippet}

{#snippet editor(expanded: boolean)}
  <ExportPreview request={shown} drawing={look} image={preview} {transparent} {locked}
    alt={movie ? 'The video at the selected time' : 'The picture as it will be saved'}
    time={!movie && request.run ? shownTime : undefined}
    enlarge={expanded ? undefined : () => { previewExpanded = true; }}
    onplace={next => { placement = next; }} onresize={next => { share = next; }} />
  <LoadingBar busy={drawing && !locked} label="Drawing preview" />
  {#if previewError}<span class="problem" role="alert">{previewError}</span>{/if}
{/snippet}

{#snippet timeInput(label: 'Start' | 'End', value: number)}
  <label>{label}
    <span class="c-field"><input aria-label={label} type="number" min={range[0]} max={range[1]} step="any" {value}
      aria-invalid={!timed} aria-describedby={!timed ? `${id}-time-error` : undefined}
      onchange={event => {
        const next = clamp(event.currentTarget.valueAsNumber);
        if (label === 'Start') start = next;
        else end = next;
        event.currentTarget.value = String(next);
      }} /><span class="c-field__suffix">s</span></span>
  </label>
{/snippet}

<Dialog label="Export" closeLabel="Close export" {busy} onclose={close} --dialog-max-width="66rem" --dialog-max-height="41rem">
  {#snippet titleControls()}
    <div class="kinds" role="tablist" aria-label="Export as">
      {#each kinds as option (option.id)}
        <button type="button" role="tab" id="{id}-{option.id}" aria-selected={kind === option.id} aria-controls="{id}-panel"
          tabindex={kind === option.id ? 0 : -1} disabled={locked} onclick={() => { kind = option.id; }} onkeydown={step}>{option.label}</button>
      {/each}
    </div>
  {/snippet}
  <div class="export">
    {#if unavailable}
      <div class="unavailable" id="{id}-panel" role="tabpanel" aria-labelledby="{id}-{kind}">
        <p role="status">{noVideo}</p>
      </div>
    {:else}
      <figure aria-busy={drawing && !locked} style:--preview-height={`calc((100vw - 2 * var(--spacing-md)) * ${size.layout[1] / size.layout[0]})`}>
        {#if !movie || timed}
          {@render editor(false)}
        {:else}
          <p class="problem" role="alert" id="{id}-time-error">End must be after start.</p>
        {/if}
        {#if movie}
          <fieldset class="clip" disabled={locked}>
            {#if timed}
              <div class="timeline">
                <input type="range" aria-label="Preview time" min={start} max={end} step="any" value={previewTime}
                  oninput={event => { position = event.currentTarget.valueAsNumber; }} />
                <span>{previewTime.toFixed(2)} s</span>
              </div>
            {/if}
            <div class="interval">
              {@render timeInput('Start', start)}
              {@render timeInput('End', end)}
              <label>Speed<select aria-label="Speed" bind:value={speed}>{#each speeds as rate (rate)}<option value={rate}>{rate}&times;</option>{/each}</select></label>
              <button type="button" disabled={start === range[0] && end === range[1]}
                onclick={() => { start = range[0]; end = range[1]; }}><Icon name="undo" />Whole simulation</button>
            </div>
          </fieldset>
        {/if}
      </figure>
      <div class="panel" id="{id}-panel" role="tabpanel" aria-labelledby="{id}-{kind}" tabindex={locked ? 0 : undefined}>
        <fieldset disabled={locked}>
          <legend>Composition</legend>
          {@render row('exportFraming')}
          {#if request.plot}
            <div class="property-row">
              <span>Plot</span>
              <label class="include"><input type="checkbox" checked={settings.exportPlot}
                onchange={event => preferences.set('exportPlot', event.currentTarget.checked)} />{preferenceFields.exportPlot.label}</label>
            </div>
          {/if}
          {@render row('exportText')}
          {#if movie}{@render row('exportOrbit')}{/if}
        </fieldset>
        <fieldset disabled={locked}>
          <legend>Output</legend>
          {#if !movie}{@render row('exportFormat')}{/if}
          {@render row('exportSize')}
          {#if sizeKey === 'custom'}
            {@render row('exportWidth')}
            {@render row('exportHeight')}
            {#if adjusted}<p class="adjustment" role="status">Adjusted to {pixels[0]} × {pixels[1]} px for MP4.</p>{/if}
          {/if}
          {#if !preset}{@render row('exportScale')}{/if}
          {#if movie}
            {@render row('exportFrameRate')}
            {@render row('exportVideoQuality')}
          {:else if format === 'jpeg'}
            {@render row('exportQuality')}
          {:else}
            {@render row('exportBackground')}
          {/if}
        </fieldset>
      </div>
    {/if}
  </div>
  {#snippet leading()}
    {#if !unavailable}
      <div class="details">
        <strong title={filename}>{filename}</strong>
        <span class="summary">{pixels[0]} × {pixels[1]} px</span>
        {#if movie && timed}<span>{Number(duration.toFixed(3))} s video</span>{/if}
      </div>
    {/if}
    {#if error}<span class="problem" role="alert">{error}</span>{/if}
  {/snippet}
  {#snippet footer()}
    {#if !unavailable}
      {#if progress !== null}<progress class="export-progress" max="1" value={progress} aria-label={movie ? 'Rendering' : 'Saving'}></progress>{/if}
      <div class="actions">
        {#if !movie}
          <button type="button" title={copyAvailable ? 'Copy as PNG' : 'Clipboard unavailable. Use Download.'}
            disabled={busy || !copyAvailable} onclick={copyPicture}>{copied ? 'Copied' : 'Copy PNG'}</button>
        {/if}
        {#if ready}
          <span role="status">Video ready</span>
          <button type="button" onclick={() => { ready = null; error = ''; }}>Edit</button>
        {/if}
        <button type="button" class="primary" disabled={!busy && !ready && !recordable} onclick={exportFile}>
          {busy ? 'Stop' : movie && !ready ? 'Render MP4' : 'Download ' + type}
        </button>
      </div>
    {:else}
      <button type="button" onclick={() => { kind = 'image'; }}>Export image</button>
    {/if}
  {/snippet}
</Dialog>
{#if previewExpanded}
  <Dialog label="Export preview" closeLabel="Close preview" onclose={() => { previewExpanded = false; }}
    --dialog-max-width="100vw" --dialog-max-height="100dvh">
    <figure aria-busy={drawing}>{@render editor(true)}</figure>
  </Dialog>
{/if}

<style>
  .kinds { display: flex; gap: var(--spacing-2xs); }
  .kinds button { min-height: 26px; padding: var(--spacing-2xs) var(--spacing-sm); color: var(--color-text-2); font: var(--type-label); }
  .kinds button[aria-selected="true"] { background: var(--color-selected); color: var(--color-primary-text); }
  .export { display: grid; grid-template-columns: minmax(0, 1fr) clamp(19rem, 32%, 22rem); flex: 1; min-height: 0; }
  .unavailable { grid-column: 1 / -1; place-self: center; margin: var(--spacing-lg); }
  figure { position: relative; display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; gap: var(--spacing-md);
    margin: 0; padding: var(--spacing-md) var(--spacing-lg) var(--spacing-lg); background: var(--color-surface-2); }
  .clip { flex: none; display: grid; gap: var(--spacing-sm); font: var(--type-compact); }
  .timeline, .interval, .interval label, .interval button, .include { display: flex; align-items: center; gap: var(--spacing-sm); }
  .timeline input { flex: 1; min-width: 0; padding-inline: 0; accent-color: var(--color-primary-text); }
  .timeline span { min-width: 5.5em; text-align: right; font-variant-numeric: tabular-nums; }
  .interval { flex-wrap: wrap; gap: var(--spacing-sm) var(--spacing-lg); }
  .interval .c-field { width: 6.25rem; }
  .interval select { width: 5.75rem; }
  .interval button { margin-inline-start: auto; padding-inline: var(--spacing-xs); }
  .panel { min-height: 0; padding: var(--spacing-lg); overflow: auto; overscroll-behavior: contain; border-left: 1px solid var(--color-border); }
  fieldset + fieldset { margin-top: var(--spacing-xl); }
  legend { margin-bottom: var(--spacing-sm); font: var(--type-title); }
  .panel fieldset { gap: 0; }
  .property-row { grid-template-columns: 32% minmax(0, 1fr); gap: var(--spacing-sm); font: var(--type-compact); }
  .property-control :global(.c-field input), .clip input[type="number"] { text-align: right; }
  .include { min-height: var(--control-height); cursor: pointer; }
  .problem { font: var(--type-compact); color: var(--color-error); }
  figure > p.problem { margin: auto 0 0; }
  .adjustment { margin: 0; color: var(--color-text-2); font: var(--type-compact); }
  .actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--spacing-sm); }
  .details { display: flex; flex-wrap: wrap; align-items: center; gap: var(--spacing-xs) var(--spacing-md);
    max-width: 100%; font: var(--type-compact); font-variant-numeric: tabular-nums; }
  .details strong { max-width: min(26ch, 100%); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .details span { border-left: 1px solid var(--color-border); padding-inline-start: var(--spacing-md); color: var(--color-text-2); white-space: nowrap; }
  .export-progress { position: absolute; inset: 0 0 auto; appearance: none; width: 100%; height: 2px; margin: 0; border: 0; background: var(--color-divider); overflow: hidden; }
  .export-progress::-webkit-progress-bar { background: var(--color-divider); }
  .export-progress::-webkit-progress-value { background: var(--color-primary-text); }
  .export-progress::-moz-progress-bar { background: var(--color-primary-text); }
  @media (max-width: 767px) {
    .export { display: flex; flex-direction: column; overflow: auto; overscroll-behavior: contain; }
    .export figure { flex: none; }
    figure { gap: var(--spacing-sm); padding: var(--spacing-sm) var(--spacing-md) var(--spacing-md); }
    .export figure :global(.picture-area) { flex: none; height: clamp(168px, min(38dvh, var(--preview-height)), 380px); }
    .panel { flex: none; overflow: visible; padding: var(--spacing-md); border-left: 0; border-top: 1px solid var(--color-border); }
    .interval { display: grid; grid-template-columns: 1fr 1fr; gap: var(--spacing-sm); }
    .interval label { justify-content: space-between; min-width: 0; }
    .interval select, .interval .c-field { min-width: 0; width: min(66%, 6.25rem); }
    .interval .c-field input { padding-inline: 0; }
    .interval button { padding-inline: 0; }
    .kinds button { min-height: var(--spacing-touch-h); }
    .details { column-gap: var(--spacing-sm); }
    .details span { border: 0; padding: 0; }
    .unavailable { margin: auto; padding: var(--spacing-lg); }
  }
</style>
