import { Data, Playhead, View, load } from 'latkit';
import { CaseDocument, parseCase } from '@gridkit/library';
import small from '../../../../packages/library/test/small.case.json';
import { testModels } from '../../../../packages/library/test/models.js';
import { createPreferences, networkScene, runDataset } from '@gridkit/workspace';
import { themeColors } from '../../src/ui/theme.js';
// The plan and the case summary are the workspace's own: this probe reads them from its sources.
import { paletteTokens } from '../../../../packages/workspace/src/network/defaults.js';
import { networkPlan } from '../../../../packages/workspace/src/network/plan.js';
import { summaryOf } from '../../../../packages/workspace/src/case/serve.js';
import { referenceDataset } from '../../../../packages/workspace/src/simulation/sampled.js';

export async function busPositions(canvas: HTMLCanvasElement) {
  await load();
  const document = new CaseDocument(parseCase(JSON.stringify({ ...small, buses: small.buses.slice(0, 1), devices: [], signals: [] })), testModels);
  const id = document.rows('buses')[0]!.ref.id;
  const base = new Data('case').replace('Bus', [id], { 'placement.network.x': [0], 'placement.network.y': [0], 'params.kv': [230] });
  const times = [0, 1, 2, 3];
  const run = new Data(runDataset).axis('Time', 's').replace('Bus', [id])
    .append('Bus', times, { frequencyDeviation: Float32Array.of(0, 0.01, 0.03, 0.01), Vm: Float32Array.of(1, 1, 1, 1.04) });
  const sources = [base, run, new Data(referenceDataset).replace('Bus', [id], { 'Vm~from': [1] })];
  const preferences = createPreferences('{}');
  const mappings = { buses: { elevation: { scale: [0, 1], value: '$derived.frequencyDeviation', domain: [-0.2, 0.2] },
    color: { colormap: 'rdbu', value: '$mon.Vm~change', domain: [-0.1, 0.1] } } };
  const plan = networkPlan({ document, preferences, palette: themeColors(paletteTokens), layers: { mappings }, simulation: true,
    summary: { ...summaryOf(document), geographic: false } });
  const { scene } = networkScene(plan, { recorded: ['frequencyDeviation', 'Vm'].map(output => ({ table: 'Bus', output })) });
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
