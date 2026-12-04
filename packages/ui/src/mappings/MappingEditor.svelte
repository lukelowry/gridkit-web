<script lang="ts">
  import { untrack } from 'svelte';
  import { colormapCss, type ColormapCssOptions, type CustomColormap } from 'latkit';
  import { record, type FieldInfo } from '@gridkit/library';
  import Dialog from '../ui/Dialog.svelte';
  import IconToggles from '../ui/IconToggles.svelte';
  import SwatchRadio from '../ui/SwatchRadio.svelte';
  import CategoryColors from './CategoryColors.svelte';
  import { errorMessage } from '../ui/errors.js';
  import { signalDomain, measureUnit, deviates, fieldOf, flowReach, flowSign, measureOf, outputMeasure, percentable, rateable, type Basis } from '../domain/measure.js';
  import { sampledName } from '../simulation/sampled.js';
  import { encodingOf, nodeOf, type Domain, type Encoding } from './encoding.js';
  import { numericConstraint } from './numeric.js';
  import { categoryMap as colorCategories, type Destination } from './mappings.js';
  import { colormapOf, paletteLabel, palettes, themeKind, type PaletteSetting, type ThemeColormap } from '../ui/ramps.js';
  import type { Preferences } from '../preferences/definitions.js';
  import { isVoltage, magnitudeColor, reading, voltagePalette } from './defaults.js';

  let { destination, output, value, samples, fit, network, changeColor, onchange, onclose }: {
    destination: Destination; output: FieldInfo; value: unknown; samples: () => (string | number)[];
    fit: ColormapCssOptions; changeColor: Preferences['changeColor'];
    /** The network's palettes, by the kind of map each draws. */
    network: Record<ThemeColormap['kind'], PaletteSetting>;
    onchange: (node: unknown) => void; onclose: () => void;
  } = $props();
  const label = $derived(destination.label), control = $derived(destination.control), range = $derived(destination.range);
  const constraint = $derived(numericConstraint(destination.path));
  const id = $props.id();
  let next = $state.raw(untrack(() => value));
  let draft = $state<{ texts?: Record<string, string>; error?: string }>({});
  function ondraft(value: typeof draft) { draft = value; }
  function nodeFor(encoding: Encoding) {
    if (constraint && encoding.kind === 'field') throw new Error('Enter an output range to keep dimensions nonnegative.');
    return nodeOf(encoding, constraint);
  }
  const own = $derived(encodingOf(next, control === 'direct' ? 'number' : control));
  const mapped = $derived(own.kind === 'field' || own.kind === 'colormap' || own.kind === 'scale' ? own : null);
  const measure = $derived(mapped && measureOf(mapped.field));
  const recorded = $derived(measure && sampledName(measure.output));
  const deviating = $derived(!!recorded && deviates({ output: recorded, basis: measure!.basis }));
  const match = $derived(record(next));
  const pairs = $derived(Array.isArray(match?.cases) ? match.cases as [string | number, number][] : []);
  const categoriesFor = () => colorCategories(samples());
  const categoryMap = $derived(own.kind === 'colormap' && typeof own.colormap === 'object' && own.colormap.kind === 'categorical' ? own.colormap : null);
  function apply(encoding: Encoding) {
    try { next = nodeFor(encoding); ondraft({}); }
    catch (cause) { ondraft({ error: errorMessage(cause, 'Check this mapping.') }); }
  }
  const texts = $derived(draft?.texts ?? {});
  /** Takes what was typed, as `make` reads it, or keeps it to correct. */
  function typed(name: string, input: string, make: (value: number) => Encoding, named: string) {
    const kept = { ...texts, [name]: input }, number = Number(input);
    if (!input.trim() || !Number.isFinite(number)) { ondraft({ texts: kept, error: `Enter a number for ${named}.` }); return; }
    try { next = nodeFor(make(number)); ondraft({}); }
    catch (cause) { ondraft({ texts: kept, error: errorMessage(cause, 'Check this mapping.') }); }
  }
  /** Takes what was typed of one end of a pair, both ends set or, as `none`, both blank. */
  function typedEnd(names: readonly [string, string], end: 0 | 1, input: string, current: readonly [number, number] | null, make: (pair: [number, number]) => Encoding, none: Encoding, named: string) {
    const other = 1 - end as 0 | 1, otherText = texts[names[other]] ?? (current ? String(current[other]) : '');
    if (!input.trim() && !otherText.trim()) { apply(none); return; }
    if (!otherText.trim()) { ondraft({ texts: { ...texts, [names[end]]: input }, error: `Enter both ends of ${named}.` }); return; }
    typed(names[end], input, number => make(end === 0 ? [number, Number(otherText)] : [Number(otherText), number]), named);
  }

  /** Reads `basis` of its output afresh, as choosing it in Mappings reads it. */
  function setBasis(basis: Basis) {
    if (!measure) return;
    next = reading(destination, { ...output, id: fieldOf({ output: measure.output, basis }) });
    ondraft({});
  }
  /** Which way comets run for the output mapped: along what it measures, from a branch's from bus to its to bus. */
  const sign = $derived(recorded ? flowSign(recorded) : 1);
  /** ±as far as its output reaches, which a speed typed before its range moves across. */
  function reachOf(id: string): [number, number] {
    const reach = flowReach(outputMeasure(id));
    if (reach === undefined) throw new Error('Enter the range first.');
    return [-reach, reach];
  }
  const scaled = $derived(own.kind === 'scale' ? own : null);
  const ranged = $derived(own.kind === 'colormap' || own.kind === 'scale' ? own : null);
  const domain = $derived(ranged?.domain ?? (mapped && signalDomain(destination.path, mapped.field, !!scaled?.magnitude)));
  const colorMagnitude = $derived(own.kind === 'colormap' && magnitudeColor(changeColor, own.colormap, own.field, domain));
  const domainPair = $derived<[number, number] | null>(Array.isArray(domain)
    ? colorMagnitude ? [0, Math.max(Math.abs(domain[0]), Math.abs(domain[1]))] : domain : null);
  const inputUnit = $derived(measureUnit(output.unit, measure?.basis ?? 'value'));
  const band = $derived(deviating && domainPair && domainPair[1] > 0 && domainPair[0] === (scaled?.magnitude || colorMagnitude ? 0 : -domainPair[1]));
  const domained = (domain: Domain | undefined): Encoding => {
    const { domain: _, ...rest } = ranged!;
    return { ...rest, ...domain === undefined ? {} : { domain } } as Encoding;
  };
  const scaleTo = (scale: [number, number]): Encoding => ({ kind: 'scale', field: mapped!.field, scale, ...ranged?.domain ? { domain: ranged.domain } : {},
    ...scaled?.magnitude && { magnitude: true } });
  /** A deviation's band: either way from none, or out from none as far as it goes either way. */
  const across = (band: number): [number, number] => scaled?.magnitude ? [0, band] : [-band, band];
  const voltage = voltagePalette(false);
  // The network's palette of the kind this reads: a deviation's diverging one, unless it reads one already.
  const ownKind = $derived(own.kind === 'colormap' ? themeKind(own.colormap) ?? (deviating ? 'diverging' : 'sequential') : 'sequential');

</script>

<Dialog label={'Edit ' + label.toLowerCase()} compact {onclose}>
  <div class="details">
    <div class="line"><span>Column</span><strong>{output.label}</strong></div>
    {#each pairs as pair, i (i)}
      <label class="line">{pair[0]}<input type="number" step="any" min={constraint ? 0 : undefined} value={pair[1]}
        oninput={event => {
          const input = event.currentTarget;
          if (!input.validity.valid || !Number.isFinite(input.valueAsNumber)) { draft = { error: 'Enter a valid output.' }; return; }
          next = { ...match, cases: pairs.map((entry, index) => index === i ? [entry[0], input.valueAsNumber] : entry) }; draft = {};
        }} /></label>
    {/each}
  {#if recorded}
    <div class="line"><span class="property-label">Show</span>
      <IconToggles label={`${label} basis`} value={measure!.basis === 'value' ? null : measure!.basis} onchange={setBasis} onclear={() => setBasis('value')} options={[
        { value: 'change', label: 'Change', icon: 'delta' },
        { value: 'percent', label: percentable(output?.unit) ? 'Percent change' : 'An angle has no percent', icon: 'percent', disabled: !percentable(output?.unit) },
        { value: 'rate', label: rateable(recorded, output?.unit) ? 'Rate' : output?.unit === 'rad' ? 'An angle\'s rate is a frequency' : 'A derived output has no rate',
          icon: 'rate', disabled: !rateable(recorded, output?.unit) },
      ]} />
    </div>
  {/if}
  {#if own.kind === 'colormap'}
    {#if categoryMap}
      <CategoryColors map={categoryMap} numeric={output?.kind !== 'text'} onchange={colormap => apply({ kind: 'colormap', field: mapped!.field, colormap })} />
    {:else}
      <button type="button" onclick={() => apply({ kind: 'colormap', field: mapped!.field, colormap: categoriesFor() })}>Map distinct values</button>
    {/if}
    {#if output?.kind !== 'text'}
    <div class="palettes" role="radiogroup" aria-label={`${label} palette`}>
      {#if isVoltage(own.colormap) || mapped?.field === 'params.kv'}
        <SwatchRadio name={id + '-palette'} label="Voltage levels" checked={isVoltage(own.colormap)} background={colormapCss(voltage, fit)}
          onchange={() => apply({ ...own, colormap: voltage } as Encoding)} />
      {/if}
      <SwatchRadio name={id + '-palette'} label={ownKind === 'diverging' ? 'Diverging palette' : 'Sequential palette'} checked={!!themeKind(own.colormap)}
        background={colormapCss(colormapOf(network[ownKind], ownKind), fit)} onchange={() => apply({ ...own, colormap: { kind: ownKind } } as Encoding)} />
      {#if typeof own.colormap !== 'string' && !isVoltage(own.colormap) && !themeKind(own.colormap)}
        {@const custom = own.colormap as CustomColormap}
        <SwatchRadio name={id + '-palette'} label={paletteLabel(custom)} checked background={colormapCss(custom, fit)} />
      {/if}
      {#each palettes(deviating) as map (map.name)}
        <SwatchRadio name={id + '-palette'} label={map.label} checked={own.colormap === map.name} background={colormapCss(map.name, fit)}
          onchange={() => apply({ ...own, colormap: map.name } as Encoding)} />
      {/each}
    </div>
    {/if}
  {/if}
  {#if control === 'speed' && mapped}
    <!-- Either way at once: the field at ±its range moves at ±the speed, along what it measures, and no value moves nothing. -->
    <div class="line"><span class="property-label">Speed</span>
      <span class="c-field"><span class="c-field__suffix">±</span>
        <input aria-label={`${label} speed`} aria-invalid={!!draft?.error || undefined} aria-describedby={draft?.error ? `${id}-error` : undefined} type="number" min="0" step="any" value={texts.speed ?? (scaled ? String(Math.abs(scaled.scale[1])) : '')}
          oninput={event => typed('speed', event.currentTarget.value, speed => {
            if (speed < 0) throw new Error('Enter a speed of at least 0.');
            return { kind: 'scale', field: mapped!.field, scale: [-sign * speed, sign * speed], domain: domainPair ?? reachOf(mapped!.field) };
          }, 'the speed')} />
      </span>
    </div>
    <div class="line"><span class="property-label">Range{inputUnit ? ` (${inputUnit})` : ''}</span>
      <span class="c-field"><span class="c-field__suffix">±</span>
        <input aria-label={`${label} range`} aria-invalid={!!draft?.error || undefined} aria-describedby={draft?.error ? `${id}-error` : undefined} type="number" min="0" step="any" value={texts.reach ?? (domainPair ? String(domainPair[1]) : '')}
          oninput={event => typed('reach', event.currentTarget.value, reach => {
            if (!(reach > 0)) throw new Error('Enter a range greater than 0.');
            return { kind: 'scale', field: mapped!.field, scale: scaled?.scale ?? [range[0], range[1]], domain: [-reach, reach] };
          }, 'the range')} />
      </span>
    </div>
  {/if}
  {#if control === 'number' && mapped}
    <div class="line"><span class="property-label">Output</span>
      <div class="pair">
        <input aria-label={`${label} minimum`} aria-invalid={!!draft?.error || undefined} aria-describedby={draft?.error ? `${id}-error` : undefined} type="number" min={constraint ? 0 : undefined} step="any" placeholder="Direct" value={texts.low ?? (scaled ? String(scaled.scale[0]) : '')}
          oninput={event => typedEnd(['low', 'high'], 0, event.currentTarget.value, scaled?.scale ?? null, scaleTo, { kind: 'field', field: mapped!.field }, 'the output')} />
        <input aria-label={`${label} maximum`} aria-invalid={!!draft?.error || undefined} aria-describedby={draft?.error ? `${id}-error` : undefined} type="number" min={constraint ? 0 : undefined} step="any" placeholder="Direct" value={texts.high ?? (scaled ? String(scaled.scale[1]) : '')}
          oninput={event => typedEnd(['low', 'high'], 1, event.currentTarget.value, scaled?.scale ?? null, scaleTo, { kind: 'field', field: mapped!.field }, 'the output')} />
      </div>
    </div>
  {/if}
  {#if ranged && !categoryMap && control !== 'speed'}
    <div class="line"><span class="property-label">Range{inputUnit ? ` (${inputUnit})` : ''}</span>
      {#if band}
        <span class="c-field"><span class="c-field__suffix">{scaled?.magnitude || colorMagnitude ? '0 –' : '±'}</span>
          <input aria-label={`${label} band`} aria-invalid={!!draft?.error || undefined} aria-describedby={draft?.error ? `${id}-error` : undefined} type="number" min="0" step="any" value={texts.band ?? (domainPair ? String(Math.abs(domainPair[1])) : '')}
            oninput={event => { const input = event.currentTarget.value; if (!input.trim()) apply(domained(undefined)); else typed('band', input, band => domained(band > 0 ? across(band) : [band, band]), 'the band'); }} />
        </span>
      {:else}
        <div class="pair">
          <input aria-label={`${label} input minimum`} aria-invalid={!!draft?.error || undefined} aria-describedby={draft?.error ? `${id}-error` : undefined} type="number" step="any" placeholder="Auto" value={texts.min ?? (domainPair ? String(domainPair[0]) : '')}
            oninput={event => typedEnd(['min', 'max'], 0, event.currentTarget.value, domainPair, domained, domained(undefined), 'the range')} />
          <input aria-label={`${label} input maximum`} aria-invalid={!!draft?.error || undefined} aria-describedby={draft?.error ? `${id}-error` : undefined} type="number" step="any" placeholder="Auto" value={texts.max ?? (domainPair ? String(domainPair[1]) : '')}
            oninput={event => typedEnd(['min', 'max'], 1, event.currentTarget.value, domainPair, domained, domained(undefined), 'the range')} />
        </div>
      {/if}
    </div>
  {/if}
    {#if ranged && !categoryMap && !domainPair}
      <small>{domain === 'all' ? 'Entire recording' : 'Values shown'}</small>
    {/if}
    {#if draft.error}<p id={id + '-error'} role="alert">{draft.error}</p>{/if}
  </div>
  {#snippet footer()}
    <button type="button" onclick={onclose}>Cancel</button>
    <button type="button" class="primary" disabled={!!draft.error} onclick={() => { onchange(next); onclose(); }}>Apply</button>
  {/snippet}
</Dialog>

<style>
  .details { display: grid; gap: var(--spacing-sm); padding: var(--spacing-md); }
  .line { display: grid; grid-template-columns: 4rem minmax(0, 1fr); gap: var(--spacing-sm); align-items: center; min-height: var(--control-height); }
  .line > :global(.c-toolbar__group) { justify-self: end; }
  .pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--spacing-xs); }
  .palettes { display: grid; grid-template-columns: repeat(auto-fit, minmax(var(--spacing-touch-h), 1fr)); gap: var(--spacing-xs); max-height: calc(3 * var(--spacing-touch-h) + 2 * var(--spacing-xs)); overflow: auto; overscroll-behavior: contain; }
</style>
