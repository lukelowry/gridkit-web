import { Data } from 'latkit';
import { CaseDocument, type NetworkModel } from 'solver';
import small from '../../solver/test/small.case.json';
import { testModels } from '../../solver/test/models.js';
import { summaryOf } from '../src/case/worker.js';
import { paletteTokens, type Palette } from '../src/network/defaults.js';
import { networkPlan } from '../src/network/plan.js';
import { networkScene } from '../src/network/scene.js';
import { createPreferences } from '../src/preferences/state.svelte.js';
const runDataset = 'test', referenceDataset = 'test:reference';

/** A single mapped bus in a recording with subthreshold changes. */
export function motionFixture(network: NetworkModel, colors: (tokens: typeof paletteTokens) => Palette) {
  const document = new CaseDocument(network, { ...small, buses: small.buses.slice(0, 1), devices: [], signals: [] }, testModels);
  const id = document.rows('buses')[0]!.ref.id;
  const base = new Data('case').replace('Bus', [id], { 'placement.network.x': [0], 'placement.network.y': [0], 'params.kv': [230] });
  const times = [0, 1, 2, 3];
  const run = new Data(runDataset).axis('Time', 's').replace('Bus', [id])
    .append('Bus', times, { frequencyDeviation: Float32Array.of(0, 0.01, 0.03, 0.01), Vm: Float32Array.of(1, 1, 1, 1.04) });
  const sources = [base, run, new Data(referenceDataset).replace('Bus', [id], { 'Vm~from': [1] })];
  const preferences = createPreferences('{}');
  const mappings = { buses: { elevation: { scale: [0, 1], value: '$derived.frequencyDeviation', domain: [-0.2, 0.2] },
    color: { colormap: 'rdbu', value: '$mon.Vm~change', domain: [-0.1, 0.1] } } };
  const plan = networkPlan({ document, preferences, palette: colors(paletteTokens), layers: { mappings }, simulation: true,
    summary: { ...summaryOf(document, new Map()), geographic: false } });
  const { scene } = networkScene(plan, { recorded: ['frequencyDeviation', 'Vm'].map(output => ({ table: 'Bus', output, name: output, data: runDataset })) });
  return { scene, sources, id, times };
}
