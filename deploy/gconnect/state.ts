import { readFile, writeFile } from 'node:fs/promises';

// The standalone Python adapters need GridKit's field names even on a machine without GridKit.
type Field = { name: string };
type Model = { class: string; initial_values: Field[]; inputs: Field[]; outputs: Field[] };
const config = new URL('../static/dist/config.json', import.meta.url);
const { solvers } = JSON.parse(await readFile(config, 'utf8'));
const manifest = new URL('component-manifest.json', new URL(solvers[0].address, config));
const models: Model[] = JSON.parse(await readFile(manifest, 'utf8'));
const rows = models.map(model => {
  const fields = [...model.initial_values, ...model.inputs, ...model.outputs].map(field => field.name);
  return `  ${JSON.stringify(model.class)}: ${JSON.stringify([...new Set(fields)].sort())}`;
});
const file = new URL('../../packages/solver/engines/python/state-fields.json', import.meta.url);
await writeFile(file, '{\n' + rows.sort().join(',\n') + '\n}\n');
