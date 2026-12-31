import { View, type Scene, type Source } from 'latkit';
import { monitorOptions, plotScene } from 'monitor';
import { loadGeography, Network, NetworkData } from 'network';
import { latkit, renderSignal } from 'renderer';
import { sampleRecording } from 'run';
import type { Workspace } from '../workspace.svelte.js';

const sample = new URL('./sample.case.json', import.meta.url).href;

/** Whether the browser compiles beside the page. One that stops it for each program, as Firefox, had better as a case opens than while one is chosen. */
const compilesBeside = () => !!document.createElement('canvas').getContext('webgl2')?.getExtension('KHR_parallel_shader_compile');

/** Draws a small case and a run of it off screen, so the GPU has compiled what they draw with before the first case opens. `life` ends it. */
export async function warm(workspace: Workspace, life: AbortSignal) {
  if (!compilesBeside()) return;
  const signal = renderSignal(life), { appearance, preferences, preferences: { value } } = workspace;
  const [gpu, file] = await Promise.all([latkit(signal), fetch(sample, { signal }).then(response => response.blob())]);
  const opened = await workspace.read(new File([file], 'sample.case.json'), signal), { document } = opened;
  const data = new NetworkData(opened), { quantity, band, source } = sampleRecording(document);
  try {
    const drawings = (['earth', 'plane'] as const).map(coordinates => new Network({
      opened, appearance, preferences: { ...preferences, value: { ...value, coordinates } },
      site: () => workspace.site, state: () => null, partition: () => null, run: () => null, monitored: () => new Map(),
    }));
    const [{ look, map }] = drawings as [Network], geography = map && await loadGeography(map.url);
    const networks = drawings.flatMap(network => [null, [{ table: quantity.scope, output: quantity.output }]].map(recorded => network.draw({ recorded, geography })));
    for (const network of networks) await data.install(network, signal);
    const trace = { x: null, y: quantity, color: null, basis: 'value', baseHz: document.details.baseHz, timeline: [0, 1] } as const;
    const plots = [null, band].map(band => plotScene({ ...trace, band }, monitorOptions(value.plot), { settings: value, appearance, palettes: look }));

    async function draw(scene: Scene, sources: readonly Source[]) {
      const view = await View.create(new OffscreenCanvas(64, 64), scene, { gpu, signal, sources: [...sources] });
      // What the view asks for behind its frames, as hovering does, is done with the GPU.
      try { await view.done({ signal }); await gpu.done({ signal }); } finally { view.destroy(); }
    }
    // Together, so the GPU compiles for them all at once.
    const views = [...networks.map(({ scene }) => draw(scene, [...data.sources, source])), ...plots.map(scene => draw(scene, [source]))];
    try { await Promise.all(views); } finally { await Promise.allSettled(views); }
  } finally {
    data.destroy();
    source.destroy();
    opened.close();
  }
  performance.mark('gridkit:warm');
}
