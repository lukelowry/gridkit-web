import { Data, Playhead, View, load } from 'latkit';
import { CaseDocument, parseCase } from '@gridkit/library';
import small from '../../../library/test/small.case.json';
import { testModels } from '../../../library/test/models.js';
import { paletteTokens } from '../../src/mappings/defaults.js';
import { themeColors } from '../../src/ui/color.js';
import { networkPlan } from '../../src/mappings/plan.js';
import { createPreferences } from '../../src/preferences/state.svelte.js';
import { networkScene } from '../../src/rendering/scene.js';
import { outputDataset, referenceDataset } from '../../src/simulation/sampled.js';

export async function busPositions(canvas: HTMLCanvasElement) {
  await load();
  const document = new CaseDocument(parseCase(JSON.stringify({ ...small, buses: small.buses.slice(0, 1), devices: [], signals: [] })), testModels);
  const id = document.rows('buses')[0]!.ref.id;
  const base = new Data('case').replace('Bus', [id], { 'placement.network.x': [0], 'placement.network.y': [0], 'params.kv': [230] });
  const times = [0, 1, 2, 3];
  const recording = (output: string, values: number[]) => new Data(outputDataset({ table: 'Bus', output })).axis('Time', 's')
    .replace('Bus', [id]).append('Bus', times, { [output]: Float32Array.from(values) });
  const sources = [base, recording('frequencyDeviation', [0, 0.01, 0.03, 0.01]), recording('Vm', [1, 1, 1, 1.04]),
    new Data(referenceDataset).replace('Bus', [id], { 'Vm~from': [1] })];
  const preferences = createPreferences('{}');
  const mappings = { buses: { elevation: { scale: [0, 1], value: '$sim.frequencyDeviation', domain: [-0.2, 0.2] },
    color: { colormap: 'rdbu', value: '$sim.Vm~change', domain: [-0.1, 0.1] } } };
  const plan = networkPlan({ document, preferences, palette: themeColors(paletteTokens), layers: { mappings }, simulation: true, geographic: false });
  const { scene } = networkScene(plan, { recorded: ['frequencyDeviation', 'Vm'].map(output => ({ table: 'Bus', output })) });
  const playhead = new Playhead({ span: [0, 3], at: 0 });
  const camera = { center: [0, 0, 0] as [number, number, number], zoom: 2, pitch: 55, bearing: 0 };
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
