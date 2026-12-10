import type { Action, Controls, FocusTheme, Gestures } from 'latkit';
import type { Preferences } from '../preferences/definitions.js';

/**
 * What the pointer, wheel, and fingers do, over latkit's defaults (a drag pans, Shift or the secondary button turns, the wheel
 * and a pinch zoom): two fingers twist to turn and slide to tilt, which a plot takes as panning. With zoom on Ctrl
 * or Cmd, the wheel scrolls the view instead. Either way a trackpad's pinch, which a browser sends as the wheel with Ctrl,
 * zooms as far as the fingers spread.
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

// LatKit's JS type accepts any action for any key. Its renderer checks each physical input separately.
function gesturesFor(base: Gestures, custom: Gestures): Gestures {
  const gestures: Gestures = {};
  for (const layer of [base, custom]) for (const [key, action] of Object.entries(layer)) {
    const parts = key.split('+'), input = parts.pop()!;
    if (new Set(parts).size !== parts.length || parts.some(part => !['shift', 'control', 'alt', 'meta'].includes(part))) continue;
    if (!Object.hasOwn(actions, input) || (action !== 'none' && !actions[input]!.includes(action))) continue;
    gestures[key] = action;
  }
  return gestures;
}
const drag: Action[] = ['pan', 'turn', 'tilt', 'box', 'zoomBox', 'scrub', 'connect'];
const actions: Record<string, Action[]> = { primary: drag, secondary: drag, middle: drag,
  wheel: ['zoom', 'pan', 'turn', 'tilt'], pinch: ['zoom'], twist: ['turn'], slide: ['pan', 'tilt'] };

export function resolveControls(base: Exclude<Controls, string>, custom: Controls | undefined, reduce: boolean): Controls {
  if (typeof custom === 'string') {
    if (!reduce) return custom;
    // Both native presets turn off all camera gestures. Preserve that behavior when adding a motion preference.
    const gestures: Gestures = { primary: 'none', 'shift+primary': 'none', secondary: 'none', middle: 'none',
      wheel: 'none', pinch: 'none', twist: 'none', slide: 'none' };
    return { gestures, motion: 'reduced', ...(custom === 'none' && { keyboard: false, hover: false, press: 0 }) };
  }
  return { ...base, ...custom, gestures: gesturesFor(base.gestures ?? {}, custom?.gestures ?? {}), ...(reduce && { motion: 'reduced' }) };
}

/**
 * How every view shows what is hovered and selected, as Highlight's settings choose, in `palette` where they name no color. A
 * selection only glows: nothing else fades.
 */
export const focusOf = (v: Preferences, palette: { readonly hover: string; readonly selected: string }): FocusTheme => ({
  hover: v.hoverColor || palette.hover, selected: v.selectionColor || palette.selected, glow: v.hoverWidth, dim: 1, grow: v.hoverScale,
});
