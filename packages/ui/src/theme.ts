let context: CanvasRenderingContext2D | null;

/** `value` as `#rrggbb`, or as `#rrggbbaa` when `alpha` asks and it is translucent; `null` for anything but a CSS color. */
export function colorHex(value: string, alpha = false): string | null {
  if (/^#[\da-f]{6}([\da-f]{2})?$/i.test(value)) return value.slice(0, alpha && !/ff$/i.test(value.slice(7)) ? 9 : 7).toLowerCase();
  const paint = context ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!paint) return null;
  // A canvas keeps the fill it had where it is given anything but a color.
  const [first, second] = ['#000', '#fff'].map(before => { paint.fillStyle = before; paint.fillStyle = value; return paint.fillStyle; });
  if (first !== second) return null;
  paint.clearRect(0, 0, 1, 1);
  paint.fillRect(0, 0, 1, 1);
  const channels = [...paint.getImageData(0, 0, 1, 1).data];
  return '#' + channels.slice(0, alpha && channels[3]! < 255 ? 4 : 3)
    .map(channel => channel.toString(16).padStart(2, '0')).join('');
}

/**
 * The page's theme tokens as colors a canvas can draw, under the names `tokens` gives them. They hold for the theme and contrast
 * shown, so whatever draws with them reads them again when either changes.
 */
export function themeColors<Role extends string>(tokens: Readonly<Record<Role, string>>): Record<Role, string> {
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(Object.entries<string>(tokens).map(([role, token]) =>
    [role, colorHex(style.getPropertyValue(token).trim(), true) ?? '#808080'])) as Record<Role, string>;
}
