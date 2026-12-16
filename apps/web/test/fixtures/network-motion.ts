import { application } from 'virtual:solver';
import { Playhead, View, load } from 'latkit';
import { motionFixture } from '../../../../packages/workspace/test/network-motion.js';
import { themeColors } from '../../src/ui/theme.js';

export async function busPositions(canvas: HTMLCanvasElement) {
  await load();
  const { scene, sources, id, times } = motionFixture(application.network, themeColors);
  const playhead = new Playhead({ span: [0, 3], at: 0 });
  const camera = { center: [0, 0] as [number, number], zoom: 2, pitch: 55, bearing: 0 };
  const view = await View.create(canvas, scene, { sources, playhead, camera, signal: AbortSignal.timeout(10000) });
  try {
    const y = [];
    for (const time of times) {
      playhead.at = time;
      await new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
      const point = await view.screenOf({ data: 'case', table: 'Bus', id }, { signal: AbortSignal.timeout(4000) });
      if (!point) throw new Error('The mapped bus has no screen position.');
      y.push(point[1]);
    }
    return { y, failures: view.failures.map(error => error.reason) };
  } finally {
    view.destroy();
    for (const source of sources) source.destroy();
  }
}
