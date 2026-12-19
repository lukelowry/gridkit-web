import { readFile, writeFile } from 'node:fs/promises';
import { modelsSchema, type Model } from '../src/model/models.ts';

// Standalone Python adapters need these names even when GridKit is not installed.
export function adapterFields(models: Iterable<Model>) {
  return Object.fromEntries(Array.from(models, model => {
    const fields = [...model.initial_values, ...model.inputs, ...model.outputs];
    return [model.class, [...new Set(fields.map(field => field.name))].sort()];
  }));
}

if (import.meta.main) {
  const path = process.argv[2];
  if (!path) throw new Error('Pass the path to component-manifest.json.');
  const models = modelsSchema.parse(JSON.parse(await readFile(path, 'utf8')));
  const rows = Object.entries(adapterFields(models)).map(([name, fields]) =>
    '  ' + JSON.stringify(name) + ': ' + JSON.stringify(fields));
  const file = new URL('../engines/python/state-fields.json', import.meta.url);
  await writeFile(file, '{\n' + rows.sort().join(',\n') + '\n}\n');
}
