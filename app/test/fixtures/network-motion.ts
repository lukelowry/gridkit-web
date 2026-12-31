import { openCase, recordingName, referenceName } from 'case';
import { targetKey } from 'formats';
import { testModels } from 'formats/test/models.ts';
import { Data, load, Playhead, View } from 'latkit';
import { linearCurve } from 'mapping';
import { Network } from 'network';
import { Appearance, createPreferences } from 'preferences';
import { fields } from '../../src/preferences.js';
import { page } from '../../src/page.js';

/** Where the one bus of `file` is drawn on `canvas` at each time of a recording that raises it by less than any color shows. */
export async function busPositions(canvas: HTMLCanvasElement, file: File) {
  await load();
  const { signal } = new AbortController();
  const opened = await openCase(file, new Worker(new URL('../../src/case.worker.ts', import.meta.url), { type: 'module' }), signal, testModels);
  const preferences = createPreferences(fields, { getItem: () => null, setItem() {} }, () => ({ coordinates: 'plane' as const })), outputs = ['frequencyDeviation', 'Vm'];
  const network = new Network({ opened, preferences, appearance: new Appearance(preferences, page), site: () => ({}), state: () => null, partition: () => null,
    monitored: () => new Map(), run: () => ({ outputsByTarget: new Map([[targetKey({ collection: 'buses' }), new Set(outputs)]]), extent: async () => null, watch() {} }) });
  const row = (property: string) => network.groups.flatMap(({ rows }) => rows).find(({ key }) => key === 'buses/' + property)!;
  row('elevation').set({ kind: 'scale', field: 'derived.frequencyDeviation', magnitude: false, curve: linearCurve([0, 1], [-0.2, 0.2], null) });
  row('color').set({ kind: 'colormap', field: 'mon.Vm~change', magnitude: false, palette: 'rdbu', curve: linearCurve([0, 1], [-0.1, 0.1], null) });

  const { id } = opened.document.rowAt('buses', 0)!.ref, times = [0, 1, 2, 3];
  const sources = [
    new Data('case').replace('Bus', [id], { 'placement.network.x': [0], 'placement.network.y': [0], 'params.kv': [230] }),
    new Data(recordingName).axis('Time', 's').replace('Bus', [id])
      .append('Bus', times, { frequencyDeviation: Float32Array.of(0, 0.01, 0.03, 0.01), Vm: Float32Array.of(1, 1, 1, 1.04) }),
    new Data(referenceName).replace('Bus', [id], { 'Vm~from': [1] }),
  ];
  const { scene } = network.draw({ recorded: outputs.map(output => ({ table: 'Bus', output })) });
  const playhead = new Playhead({ span: [0, 3], at: 0 });
  const view = await View.create(canvas, scene, { sources, playhead, camera: { center: [0, 0], zoom: 2, pitch: 55, bearing: 0 }, signal });
  try {
    const y = [];
    for (const time of times) {
      playhead.at = time;
      await new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
      const point = await view.screenOf({ data: 'case', table: 'Bus', id }, { signal });
      if (!point) throw new Error('The mapped bus has no screen position.');
      y.push(point[1]);
    }
    return { y, failures: view.failures.map(error => error.reason) };
  } finally {
    view.destroy();
    opened.close();
    for (const source of sources) source.destroy();
  }
}
