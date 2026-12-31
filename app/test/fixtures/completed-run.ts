import { testModels } from 'formats/test/models.ts';
import type { Page, Request } from '@playwright/test';
import { inputs, type Monitors } from 'formats';
import example from 'formats/test/small.case.json' with { type: 'json' };

// The case parser fixture includes an unknown device for inspection tests.
export const small = { ...example, devices: example.devices.filter(device => device.class === 'Branch'), signals: [] };

/** The file `name` of the GridKit the page runs. */
export const engineFile = (name: string) => '**/engines/gridkit/' + name;
/** Where a stand-in's run asks what it records. */
export const runs = engineFile('run');
/** GridKit's module, as its worker uses it. Main holds that worker, as GridKit's does, until the test answers with what to record. */
const module = `export default async ({ print }) => {
  const files = {};
  let record;
  return {
    FS: { mkdir() {}, mkdev() {}, makedev() {}, registerDevice(_, { write }) { record = write; }, writeFile(path, data) { files[path] = data; } },
    callMain([solver]) {
      const request = new XMLHttpRequest();
      request.open('POST', new URL('run', import.meta.url), false);
      request.responseType = 'arraybuffer';
      request.send(files[solver]);
      const bytes = new Int8Array(request.response);
      if (request.status !== 200) { print('[ERROR] ' + new TextDecoder().decode(bytes)); return 1; }
      print('Solver log');
      record(null, bytes, 0, bytes.length);
      return 0;
    },
  };
};`;

/** What the first row holds of each element a study can monitor. */
const values: Record<string, Record<string, Record<string, number>>> = {
  Branch: { 'line-1': { p1: 1.8 } },
  Bus: { 1: { Va: 1.2, Vi: 1.6, Vm: 1, Vr: 1.4 }, 2: { Va: 1.3, Vi: 1.7, Vm: 1.1, Vr: 1.5 } },
  Genrou: { round: { omega: 0.01 } },
  Gensal: { salient: { omega: -0.02 } },
};
/** The fields `monitors` names and their first row, a block for each variable of each class as GridKit writes them. */
function recorded(monitors: Monitors) {
  const blocks = Object.entries(monitors).flatMap(([kind, byId]) => [...new Set(Object.values(byId).flat())].sort().map(variable => ({
    class: kind, variables: [variable], ids: Object.keys(values[kind]!).filter(id => (byId[id] ?? byId['*'] ?? []).includes(variable)),
  })));
  const fields = blocks.filter(({ ids }) => ids.length);
  return { fields, initial: fields.flatMap(({ class: kind, variables: [variable], ids }) => ids.map(id => values[kind]![id]![variable!]!)) };
}

/** The solver file a run was given: what the engine adds left out, and each file by its name. */
function given(request: Request) {
  const { output_file, output_format, ...solver } = request.postDataJSON() as Record<string, unknown>;
  for (const key of Object.values(inputs)) if (key in solver) solver[key] = String(solver[key]).split('/').at(-1);
  return solver;
}

/** A GridKit whose runs complete with two real rows. Answers the solver files they took, and how many files those name. */
export async function completedRun(page: Page) {
  const taken: Record<string, unknown>[] = [];
  await page.route(engineFile('versions.json'), route => route.fulfill({ json: { GridKit: 'test' } }));
  await page.route(engineFile('component-manifest.json'), route => route.fulfill({ json: [...testModels] }));
  await page.route(engineFile('DynamicSimulation.mjs'), route => route.fulfill({ contentType: 'text/javascript', body: module }));
  await page.route(engineFile('DynamicSimulation.wasm'), route => route.fulfill({ contentType: 'application/wasm', body: Buffer.from('\0asm\x01\0\0\0', 'latin1') }));
  await page.route(runs, route => {
    const solver = given(route.request());
    taken.push(solver);
    const { fields, initial } = recorded(solver.monitors as Monitors);
    const rows = Float64Array.from([0, 1].flatMap(time => [time, ...initial.map(start => start - time * .3)]));
    return route.fulfill({ body: Buffer.concat([Buffer.from(JSON.stringify(fields) + '\n'), Buffer.from(rows.buffer)]) });
  });
  const files = () => new Set(taken.flatMap(solver => Object.values(inputs).flatMap(key => solver[key] ?? []))).size;
  return { taken, submitted: () => taken.length, files };
}

/** A GridKit whose runs go on until they are stopped, which ends their worker. */
export async function runningRun(page: Page) {
  await completedRun(page);
  let submitted = 0, stopped = 0;
  page.on('requestfailed', request => { if (request.url().endsWith('/engines/gridkit/run')) stopped++; });
  await page.route(runs, () => { submitted++; });
  return { submitted: () => submitted, stopped: () => stopped };
}
