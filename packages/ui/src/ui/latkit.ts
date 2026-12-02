import { Gpu, type Budget, type Controls, type FocusTheme, type Gestures } from 'latkit';
import type { Preferences } from '../preferences/definitions.js';

let deadlineMs = 30_000;
let policy: Partial<Budget> = {};
let active: Gpu | undefined;
let initial: Budget | undefined;
let applied: Partial<Budget> = {};
let requestedBytes: number | undefined;
let ceiling = Infinity;
let startup: Promise<void> | undefined;

/** The site's first settings request shares startup time with GPU acquisition. */
export function rendererStartup(settings?: Promise<void>) { startup = settings; }

export function renderSignal(life?: AbortSignal): AbortSignal {
  const deadline = AbortSignal.timeout(deadlineMs);
  return life ? AbortSignal.any([life, deadline]) : deadline;
}

function applyPolicy(gpu: Gpu) {
  const current = gpu.budget;
  if (requestedBytes !== undefined && current.bytes < requestedBytes) ceiling = Math.min(ceiling, current.bytes);
  const next = { ...current };
  for (const key of ['bytes', 'tiles', 'uploadPerFrame', 'drawPerFrame'] as const) {
    if (applied[key] === policy[key]) continue;
    const value = policy[key] ?? initial?.[key];
    if (value === undefined) delete next[key];
    else next[key] = key === 'bytes' ? Math.min(ceiling, value) : value;
  }
  if (Object.keys({ ...current, ...next }).some(k => next[k as keyof Budget] !== current[k as keyof Budget])) gpu.budget = next;
  requestedBytes = gpu.budget.bytes;
  applied = policy;
}

export function configureRenderer(next: Partial<Budget>, deadline: number) {
  deadlineMs = deadline;
  policy = next;
  if (active && !active.lost) applyPolicy(active);
}

export function currentBudget() { return active && !active.lost ? active.budget : undefined; }

async function waitForSettings(signal: AbortSignal) {
  if (!startup) return;
  signal.throwIfAborted();
  let cancel!: () => void;
  const aborted = new Promise<never>((_, reject) => { cancel = () => reject(signal.reason); });
  signal.addEventListener('abort', cancel, { once: true });
  try { await Promise.race([startup, aborted]); }
  finally { signal.removeEventListener('abort', cancel); }
}

/** Latkit owns shared acquisition, cancellation and device recovery. */
export async function latkit(life?: AbortSignal): Promise<Gpu> {
  const signal = renderSignal(life);
  const [gpu] = await Promise.all([Gpu.shared({ signal }), waitForSettings(signal)]);
  signal.throwIfAborted();
  if (active !== gpu) {
    initial = gpu.budget;
    applied = {};
    ceiling = Infinity;
    requestedBytes = undefined;
    active = gpu;
  }
  applyPolicy(gpu);
  return gpu;
}

/** Starts loading the GPU before a view asks for it, as when a case is chosen. A failure shows where a view asks. */
export function preload() { latkit().catch(() => {}); }

/**
 * What the pointer, wheel, and fingers do, over latkit's defaults (a drag pans, Shift or the secondary button turns, the wheel
 * and a pinch zoom): two fingers twist to turn and slide to tilt, which a plot takes as panning. With zoom on Ctrl
 * or Cmd, the wheel scrolls the view instead, as a trackpad does.
 */
const gesturesOf = (wheel: Preferences['wheel']): Gestures => ({
  twist: 'turn', slide: 'tilt',
  ...wheel === 'modifier' && { wheel: 'pan', 'control+wheel': 'zoom', 'meta+wheel': 'zoom' },
});

/**
 * How every view answers input, as Interaction's settings choose, and how often it draws while only time or its comets move; a
 * view adds the gestures of its own.
 */
export const controlsOf = (v: Preferences, motion: 'reduce' | 'full'): Exclude<Controls, string> => ({
  gestures: gesturesOf(v.wheel), keyboard: v.keyboard, hover: v.hover, pickRadius: v.pickRadius, cycle: v.cycle,
  motion: motion === 'reduce' ? 'reduced' : 'full', fps: Number(v.frameRate),
});

export function resolveControls(base: Exclude<Controls, string>, custom: Controls | undefined, reduce: boolean): Controls {
  if (typeof custom === 'string') {
    if (!reduce) return custom;
    // Both native presets turn off all camera gestures. Preserve that behavior when adding a motion preference.
    const gestures: Gestures = { primary: 'none', 'shift+primary': 'none', secondary: 'none', middle: 'none',
      wheel: 'none', pinch: 'none', twist: 'none', slide: 'none' };
    return { gestures, motion: 'reduced', ...(custom === 'none' && { keyboard: false, hover: false, press: 0 }) };
  }
  return { ...base, ...custom, gestures: { ...base.gestures, ...custom?.gestures }, ...(reduce && { motion: 'reduced' }) };
}

/** How every view shows what is hovered and selected, as Highlight's settings choose, in `palette` where they name no color. */
export const focusOf = (v: Preferences, palette: { readonly hover: string; readonly selected: string }): FocusTheme => ({
  hover: v.hoverColor || palette.hover, selected: v.selectionColor || palette.selected, glow: v.hoverWidth, dim: v.unselectedAlpha, grow: v.hoverScale,
});
