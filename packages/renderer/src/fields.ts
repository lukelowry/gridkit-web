import { settings, type Values } from 'preferences';

const appearance = settings('appearance'), { bool, choice, color, num } = settings('interaction');
/** How every drawn view answers input, and shows what is hovered and selected. */
export const rendererFields = {
  // The most frames a second each view draws while only time or comets move it, as results play or are scrubbed; anything else
  // that changes draws on the next frame.
  frameRate: appearance.choice('', 'Animation frame rate', ['15', '30', '60'], '60', { 15: '15 fps', 30: '30 fps', 60: '60 fps' }),
  wheel: choice('Navigation', 'Wheel zoom', ['wheel', 'modifier'], 'wheel', { wheel: 'Always', modifier: 'With Ctrl or Cmd' }),
  keyboard: bool('Navigation', 'Keyboard navigation', true),
  cycle: bool('Navigation', 'Cycle overlapping', false),
  pickRadius: num('Navigation', 'Picking tolerance', 6, 1, 32, 1, 'px'),
  animationMs: num('Navigation', 'Animation duration', 300, 0, 1500, 10, 'ms'),
  hover: bool('Highlight', 'Hover', true),
  hoverColor: color('Highlight', 'Hover color'),
  selectionColor: color('Highlight', 'Selection color'),
  hoverWidth: num('Highlight', 'Glow width', 3, 0, 16, .5, 'px'),
  hoverScale: num('Highlight', 'Bus hover scale', 1.1, 1, 3, .1),
};
export type RendererSettings = Values<typeof rendererFields>;
