import { expect, it } from 'vitest';
import { changed, restyled, stylesSchema, symbols } from './styles.js';

it('keeps only what a mark draws otherwise than latkit would', () => {
  const styles = restyled(restyled({}, 'buses', { marker: 'diamond' }), 'branches', { dash: true, markers: [{ marker: 'rectangle', at: 0.5 }] });
  expect(styles).toEqual({ buses: { marker: 'diamond' }, branches: { dash: true, markers: [{ marker: 'rectangle', at: 0.5 }] } });
  expect(restyled(styles, 'branches', { dash: false, markers: [] })).toEqual({ buses: { marker: 'diamond' } });
  expect(restyled(styles, 'buses', { marker: 'ellipse', visible: false })).toMatchObject({ buses: { visible: false } });
  expect(restyled({ branches: { blend: 0.5 } }, 'branches', { blend: undefined })).toEqual({});
  expect(changed({ marker: 'ellipse', at: 0.5, size: 4 }, { at: undefined, size: 6 })).toEqual({ marker: 'ellipse', size: 6 });
});

it('takes styles the network can draw and refuses the rest', () => {
  for (const styles of [{}, { buses: { marker: symbols.diamond, glow: { radius: 8, opacity: 0.5 } } }, { branches: { blend: [0, 1], markers: [{ marker: symbols.transformer, size: { units: 2 } }] } }])
    expect(stylesSchema.parse(styles)).toEqual(styles);
  for (const styles of [{ buses: { radius: 9 } }, { buses: { marker: '$name' } }, { branches: { glow: { radius: 100 } } }, { branches: { blend: 2 } },
    { branches: { markers: Array(5).fill({ marker: 'diamond' }) } }, { loads: {} }]) expect(stylesSchema.safeParse(styles).success, JSON.stringify(styles)).toBe(false);
});
