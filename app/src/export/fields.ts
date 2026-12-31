import { settings } from 'preferences';

/**
 * Picture sizes as the screens and pages they are for show them: laid out in CSS pixels and drawn at that device's pixels per
 * CSS pixel, so text and lines come out the size they read at there. A journal page sets only its width, at 600 dpi.
 */
export const pictureSizes = {
  slide: { group: 'Slides', layout: [960, 540], ratio: 2 },
  'slide-4k': { group: 'Slides', layout: [960, 540], ratio: 4 },
  phone: { group: 'Phone', layout: [360, 640], ratio: 3 },
  post: { group: 'Phone', layout: [360, 450], ratio: 3 },
  square: { group: 'Phone', layout: [360, 360], ratio: 3 },
  column: { group: 'Paper', label: 'Single column', width: 336, ratio: 6.25 },
  page: { group: 'Paper', label: 'Double column', width: 687, ratio: 6.25 },
} as const satisfies Record<string, { group: string; ratio: number } & ({ layout: readonly [number, number] } | { label: string; width: number })>;
const sized = Object.keys(pictureSizes) as (keyof typeof pictureSizes)[];

const { bool, choice, num } = settings('export');
/** The choices of the Export dialog, which edits them itself. */
export const exportFields = {
  exportFormat: choice('', 'Format', ['png', 'jpeg', 'webp'], 'png', { png: 'PNG', jpeg: 'JPEG', webp: 'WebP' }),
  exportQuality: num('', 'Quality', 90, 1, 100),
  exportBackground: choice('', 'Background', ['theme', 'transparent'], 'theme', { theme: 'Solid' }),
  exportFrameRate: choice('', 'Frame rate', ['24', '30', '60'], '30', { 24: '24 fps', 30: '30 fps', 60: '60 fps' }),
  exportVideoQuality: choice('', 'Quality', ['standard', 'high', 'best'], 'high'),
  // Each choice is the degrees a second the camera turns.
  exportOrbit: choice('', 'Camera', ['0', '6', '15'], '0', { 0: 'Still', 6: 'Slow orbit', 15: 'Fast orbit' }),
  exportSize: choice('', 'Size', ['view', ...sized, 'custom'], 'view', {
    view: 'Match view',
    ...Object.fromEntries(sized.map(key => {
      const size = pictureSizes[key];
      return [key, 'label' in size ? size.label : `${size.layout[0] * size.ratio} × ${size.layout[1] * size.ratio}`];
    })),
  }, Object.fromEntries(sized.map(key => [key, pictureSizes[key].group]))),
  // A screen's or page's size sets its own pixels per CSS pixel.
  exportScale: choice('', 'Scale', ['1', '2', '3', '4'], '2', { 1: '1×', 2: '2×', 3: '3×', 4: '4×' }),
  exportWidth: num('', 'Width', 1920, 16, 8192, 1, 'px'),
  exportHeight: num('', 'Height', 1080, 16, 8192, 1, 'px'),
  exportFraming: choice('', 'Framing', ['shown', 'fit'], 'shown', { fit: 'Fit all', shown: 'As shown' }),
  exportText: choice('', 'Text size', ['1', '1.25', '1.5', '2'], '1', { 1: '100%', 1.25: '125%', 1.5: '150%', 2: '200%' }),
  exportPlot: bool('', 'Include monitor plot', true),
};
