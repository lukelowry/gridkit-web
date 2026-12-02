import { Data, Gpu, View, field, reference, type Scene } from 'latkit';
import { defaults } from '../src/preferences/definitions.js';
import { controlsOf } from '../src/ui/latkit.js';
import type { Lines } from 'latkit';

const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const percentile = (values: number[], fraction: number) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) * fraction)] ?? 0;
/** Animation frames each phase changes the view in. */
const phaseFrames = 24;

/**
 * Calls `change` in each of `count` animation frames, before the views draw, and resolves to the CPU time each frame took to record
 * and the time between frames.
 */
function frames(gpu: Gpu, view: View, count: number, change: (frame: number) => void) {
  const cpu: number[] = [], gaps: number[] = [];
  let previous = 0, frame = 0;
  return new Promise<{ cpu: number[]; gaps: number[] }>((resolve, reject) => {
    const timer = setTimeout(() => { off(); reject(new Error(`Performance frames timed out after ${frame} frames: ${JSON.stringify({ stats: view.stats, lost: gpu.lost, failures: view.failures })}`)); }, 30_000);
    const off = gpu.on('frame', now => {
      try {
        if (previous) gaps.push(now - previous);
        previous = now;
        cpu.push(view.stats.cpuMs);
        if (++frame > count) { off(); clearTimeout(timer); resolve({ cpu, gaps }); return; }
        change(frame);
      } catch (error) { off(); clearTimeout(timer); reject(error); }
    });
  });
}

/**
 * A phase's frames, once the last of them has drawn: the frames the view drew each second of it, which the controls' frame rate
 * caps while only time or comets move, and the GPU time, the median latkit keeps of the last frames measured.
 */
async function phase(gpu: Gpu, view: View, change: (frame: number) => void) {
  const drawn = view.stats.frames, started = performance.now();
  const { cpu, gaps } = await frames(gpu, view, phaseFrames, change);
  const fps = (view.stats.frames - drawn) * 1000 / (performance.now() - started);
  await view.done({ signal: AbortSignal.timeout(30_000) });
  return { fps, cpuP50: percentile(cpu, 0.5), cpuP95: percentile(cpu, 0.95), frameGapP95: percentile(gaps, 0.95), gpuMs: view.stats.gpuMs };
}

/** Browser-only probe, loaded by performance.probe.ts through the development server. Never included in the app build. */
export async function measureNetwork(size: number, budgetMiB: number, detail: 'plain' | 'markers' | 'halos' | 'labels' = 'plain', stage: 'vertices' | 'edges' | 'sampled' | 'playback' = 'playback') {
  const gpu = await Gpu.create();
  gpu.budget = { ...gpu.budget, bytes: Math.min(gpu.budget.bytes, budgetMiB * 1024 * 1024) };
  const data = new Data('benchmark'), samples = new Data('benchmark-results').axis('Time', 's');
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:10000;background:white';
  document.body.append(canvas);
  let view: View | undefined;
  try {
    const side = Math.ceil(Math.sqrt(size));
    data.replace('Bus', { count: size }, {
      ...(detail === 'labels' && { caption: Array.from({ length: size }, (_, i) => String(i)) }),
      x: Float64Array.from({ length: size }, (_, i) => i % side),
      y: Float64Array.from({ length: size }, (_, i) => Math.floor(i / side)),
    });
    if (stage !== 'vertices') data.replace('Branch', { count: size }, {
      from: reference('Bus', Uint32Array.from({ length: size }, (_, i) => i % 20 === 1 ? i - 1 : i)),
      to: reference('Bus', Uint32Array.from({ length: size }, (_, i) => Math.min(size - 1, i % 20 === 1 ? i : i + 1))),
    });
    // A recording of every bus, as a run's results are: four frames a second apart, each bus a step further around its range.
    const sampled = stage === 'sampled' || stage === 'playback';
    if (sampled) {
      const recorded = [0, 1, 2, 3];
      samples.replace('Bus', { count: size }, {});
      samples.append('Bus', recorded, { Vm: Float32Array.from({ length: size * recorded.length }, (_, k) => ((k % size) % 97 / 97 + Math.floor(k / size) / 3) % 1) });
    }
    const voltage = field('Vm').from(['benchmark-results', 'Bus']), started = performance.now();
    // Branches under buses, as the network draws them, with the editor's controls: comets draw at its default frame rate.
    const sceneWith = (flow: number): Scene => ({
      space: 'plane', layout: 'none', ease: 0, theme: { base: 'light', ...detail === 'halos' && { edge: { halo: 1 } } }, controls: controlsOf(defaults, 'full'),
      marks: [
        ...(stage === 'vertices' ? [] : [{ edges: ['benchmark', 'Branch'], ends: ['from', 'to'], width: 0.7, ...detail === 'markers' && { markers: [{ marker: 'rectangle', at: 0.5, size: 4 }] }, ...flow ? { flow } : {} } satisfies NonNullable<Scene['marks']>[number]]),
        { vertices: ['benchmark', 'Bus'], position: ['$x', '$y'], ...detail === 'labels' && { label: { text: '$caption', place: 'right' } },
          ...(sampled && { elevation: voltage.scale(0, 15).domain(0, 1), color: voltage.colormap('viridis').domain(0, 1) }),
          radius: { units: 0.15, atLeast: 0.5, atMost: 4 } },
      ],
    });
    view = await View.create(canvas, sceneWith(0), { gpu, sources: sampled ? [data, samples] : [data], camera: { pitch: 45 } });
    try { await view.done({ signal: AbortSignal.timeout(30_000) }); }
    catch (error) { throw new Error('Initial draw failed (' + (error instanceof Error ? error.message : String(error)) + '): ' + JSON.stringify({ waiting: view.waiting, resident: gpu.resident,
      frames: view.stats.frames, failures: view.failures.map(f => f.message) }), { cause: error }); }
    const openMs = performance.now() - started, before = gpu.work, camera = view.camera;
    if (view.failures.length || !view.stats.instances) throw new Error('Network failed to draw its initial contents.');
    if (stage !== 'playback') return { size, budgetMiB, detail, stage, openMs, resident: gpu.resident, frames: view.stats.frames, instances: view.stats.instances };
    const play = (frame: number) => { view!.at = (frame % 60) / 20; };
    // The camera and the time shown move every frame, so every mark draws, each frame.
    const moving = await phase(gpu, view, frame => {
      play(frame);
      if ('center' in camera) view!.camera = { center: [camera.center[0] + Math.sin(frame / 20) * side / 20, camera.center[1]], bearing: frame / 5 };
    });
    // As results play, only the time shown moves: the buses draw over the image kept of the branches, at the controls' frame rate.
    const playing = await phase(gpu, view, play);
    // A hover moving from bus to bus draws only the rows it lights over the image kept of every mark.
    const hovering = await phase(gpu, view, frame => { view!.hovered = { data: 'benchmark', table: 'Bus', id: (frame * 7919) % size }; });
    view.hovered = null;
    await view.done();
    const picks: number[] = [];
    for (let i = 0; i < 5; i++) {
      const at = performance.now();
      await view.pick([canvas.clientWidth / 2 + i, canvas.clientHeight / 2], { radius: 4 });
      picks.push(performance.now() - at);
    }
    await pause(250);
    const idleFrames = view.stats.frames;
    await pause(150);
    if (view.stats.frames !== idleFrames) throw new Error('An idle view kept drawing.');
    const stats = view.stats, work = gpu.work;
    if (view.failures.length) throw new Error(JSON.stringify(view.failures));
    // Comets along every branch while nothing else moves: the view draws at the controls' frame rate, and each frame only the comets.
    view.scene = sceneWith(40);
    await view.done({ signal: AbortSignal.timeout(30_000) });
    const cometsFrom = view.stats.frames, cometsStarted = performance.now();
    const cometFrames = await frames(gpu, view, 60, () => {});
    const comets = { fps: (view.stats.frames - cometsFrom) * 1000 / (performance.now() - cometsStarted),
      cpuP50: percentile(cometFrames.cpu, 0.5), gpuMs: view.stats.gpuMs };
    if (view.failures.length) throw new Error(JSON.stringify(view.failures));
    const recovery = performance.now();
    gpu.lose();
    // A previously complete frame predates the reset; wait for the replacement device first.
    while (gpu.lost) {
      if (performance.now() - recovery > 30_000) throw new Error('GPU recovery timed out.');
      await pause(10);
    }
    await view.done({ signal: AbortSignal.timeout(30_000) });
    return { size, budgetMiB, detail, openMs, moving, playing, hovering, comets, pickP50: percentile(picks, 0.5),
      instances: stats.instances, resident: gpu.resident, uploaded: work.uploaded - before.uploaded,
      evaluated: work.evaluated - before.evaluated, late: work.late - before.late,
      recoveryMs: performance.now() - recovery, idle: true };
  } finally { view?.destroy(); samples.destroy(); data.destroy(); gpu.destroy(); canvas.remove(); }
}

/** Identical seeded signals, camera intervals, dimensions and frame times for two package versions. */
export async function measureMonitor(version: '0.13' | '0.14', tight: boolean, signals = 256, samples = 512) {
  const gpu = await Gpu.create(), data = new Data('monitor').axis('Time', 's');
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:fixed;inset:0;width:640px;height:320px;background:white';
  document.body.append(canvas);
  let view: View | undefined, clock = performance.now();
  const wait = () => ({ signal: AbortSignal.timeout(30_000) });
  const groups = Math.min(8, signals), times = Array.from({ length: samples }, (_, i) => i / 60);
  const xWidth = (samples / 2 - 1) / 60, start = times[Math.floor(samples / 2)]!;
  const ys: [number, number] = [-1.5, 1.5];
  const series = Float32Array.from({ length: signals }, (_, i) => i % groups);
  const trace: Lines = { lines: ['monitor', 'Trace'], trace: 'value', width: 1, color: field('series').colormap('viridis').domain(0, groups - 1) };
  const scene = (marks: Lines[]): Scene => ({ ease: 0, controls: { motion: 'full', fps: 60 }, theme: 'light', space: { plot: {} }, marks });
  try {
    if (tight) gpu.budget = { ...gpu.budget, bytes: 32 << 20, uploadPerFrame: 2 << 20, ...(version === '0.14' && { drawPerFrame: 4000 }) };
    const individual = new Float32Array(signals * samples);
    const low = new Float32Array(groups * samples).fill(Infinity), high = new Float32Array(groups * samples).fill(-Infinity);
    const means = new Float64Array(groups * samples), members = new Uint32Array(groups);
    for (let j = 0; j < signals; j++) members[j % groups] = members[j % groups]! + 1;
    for (let i = 0; i < samples; i++) for (let j = 0; j < signals; j++) {
      const v = Math.sin(i * .012 + j * .047) + .12 * Math.cos((i + 1) * (j % 19 + 1) * .013);
      individual[i * signals + j] = v;
      const cell = i * groups + j % groups;
      low[cell] = Math.min(low[cell]!, v); high[cell] = Math.max(high[cell]!, v); means[cell] = means[cell]! + v;
    }
    data.replace('Trace', { count: signals }, { series }).append('Trace', times, { value: individual });
    if (version === '0.14') data.replace('Group', { count: groups }, {}).append('Group', times,
      { least: low, greatest: high, mean: Float32Array.from(means, (sum, i) => sum / members[i % groups]!) });
    view = await View.create(canvas, scene([trace]), { gpu, sources: [data], camera: { x: [start - xWidth, start], y: ys } });
    view.at = start;
    const v = view, step = () => gpu.step(clock += 1000 / 60, wait());
    const settle = async () => {
      for (let i = 0; i < 180; i++) {
        if (v.failures.length) throw new Error(v.failures.map(e => e.message).join('. '));
        if (v.wantsFrame) {
          await step();
          if (v.waiting.includes('compiling')) await gpu.done(wait());
          if (!v.complete) await pause(4);
        }
        else if (v.complete) return;
        else await gpu.landed(wait());
      }
      throw new Error('Monitor failed to settle: ' + v.waiting.join(', '));
    };
    await step(); await settle();
    const phases: Record<string, number | string | null>[] = [];
    async function samplePhase(name: string, prepare: () => void, action: (i: number) => void) {
      prepare(); await step(); await settle();
      const before = gpu.work, instances: number[] = [], cpu: number[] = [], gpuTime: number[] = [], walls: number[] = [], draws: number[] = [];
      const first = v.stats.frames;
      for (let i = 0; i < 20; i++) {
        const last = v.stats.frames, begun = performance.now();
        action(i); await step();
        const stats = v.stats;
        if (i < 4 || stats.frames === last) continue;
        walls.push(performance.now() - begun); instances.push(stats.instances); cpu.push(stats.cpuMs); draws.push(stats.draws);
        if (stats.gpuMs > 0) gpuTime.push(stats.gpuMs);
      }
      const frames = v.stats.frames - first;
      await settle(); await gpu.done(wait());
      if (!instances.some(count => count > 0)) throw new Error(`No content drawn for ${name}.`);
      const after = gpu.work;
      phases.push({ name, frames, measured: instances.length, instancesP50: percentile(instances, .5), drawsP50: percentile(draws, .5),
        cpuP50: percentile(cpu, .5), cpuP95: percentile(cpu, .95), gpuP50: gpuTime.length ? percentile(gpuTime, .5) : null,
        wallP50: percentile(walls, .5), wallP95: percentile(walls, .95), uploaded: after.uploaded - before.uploaded,
        late: after.late - before.late, resident: gpu.resident });
    }
    const coordinate = (i: number) => start + (i + 1) / 60;
    const current = () => { v.scene = scene([trace]); v.at = start; v.camera = { x: [start - xWidth, start], y: ys, ...(version === '0.14' && { follow: null }) }; };
    await samplePhase('fixed', current, i => { v.at = coordinate(i); });
    await samplePhase('js-trail', current, i => { const at = coordinate(i); v.at = at; v.camera = { x: [at - xWidth, at], y: ys }; });
    if (version === '0.14') {
      await samplePhase('native-trail', () => { current(); v.camera = { follow: 'trail' }; }, i => { v.at = coordinate(i); });
      const camera = v.camera;
      if (!('x' in camera) || Math.abs(camera.x[1] - coordinate(19)) > 1e-5) throw new Error('Trailing camera missed the playhead.');
    }
    await samplePhase('sampled-color', () => {
      current(); v.scene = scene([{ ...trace, color: field('value').colormap('viridis').domain(...ys) }]);
    }, i => { v.at = coordinate(i); });
    if (version === '0.14') await samplePhase('sampled-color-glow', () => {
      current(); v.scene = scene([{ ...trace, color: field('value').colormap('viridis').domain(...ys), glow: { radius: 3 } }]);
    }, i => { v.at = coordinate(i); });
    if (version === '0.14') await samplePhase('grouped-band', () => {
      current(); v.scene = scene([{ lines: ['monitor', 'Group'], trace: 'greatest', fill: 'least' }, { lines: ['monitor', 'Group'], trace: 'mean' }]);
      v.camera = { follow: 'trail' };
    }, i => { v.at = coordinate(i); });
    const end = times.at(-1)!;
    await samplePhase('live-append', () => {
      current(); v.at = end;
      v.camera = { x: [end - xWidth, end], y: ys, ...(version === '0.14' && { follow: 'trail' }) };
    }, i => {
      const at = end + (i + 1) / 60;
      data.append('Trace', at, { value: Float32Array.from(series, (_, j) => Math.sin((samples + i) * .012 + j * .047)) });
      v.at = at;
      if (version === '0.13') v.camera = { x: [at - xWidth, at], y: ys };
    });
    current(); await step(); await settle();
    const begun = performance.now(), beforeResize = v.stats.frames;
    canvas.style.width = '704px';
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    await step(); await settle();
    const resize = { ms: performance.now() - begun, frames: v.stats.frames - beforeResize, complete: v.complete };
    const beforeIdle = v.stats.frames;
    for (let i = 0; i < 8; i++) await step();
    const idleFrames = v.stats.frames - beforeIdle;
    if (idleFrames || !resize.complete || v.failures.length) throw new Error('Monitor did not refine and sleep.');
    return { version, tight, signals, samples, groups, budget: gpu.budget, phases, resize, idleFrames };
  } finally { view?.destroy(); data.destroy(); gpu.destroy(); canvas.remove(); }
}
