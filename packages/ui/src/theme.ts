let context: CanvasRenderingContext2D | null;

/** `value` as `#rrggbb`, or as `#rrggbbaa` when `alpha` asks and it is translucent; `null` for anything but a CSS color. */
export function colorHex(value: string, alpha = false): string | null {
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  if (!CSS.supports('color', value)) return null;
  context ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = value;
  context.fillRect(0, 0, 1, 1);
  const channels = [...context.getImageData(0, 0, 1, 1).data];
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
