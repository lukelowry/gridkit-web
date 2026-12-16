import { z } from 'zod';
import type { Channel } from './recording.js';
import type { Model } from './models.js';

const tables = z.record(z.string(), z.array(z.record(z.string(), z.unknown())));
const index = z.union([z.number().int(), z.string().min(1)]);
const branchFields = new Map(Object.entries({ r: 'R', x: 'X', tap: 'ratio', phi: 'shift' }));
const busFields = new Set(['bus', 'bus1', 'bus2', 'busr', 'busa', 'busb', 'busc', 'igreg']);

async function seriesFiles(paths: Set<string>, sources: readonly File[]) {
  const files: Record<string, string> = Object.create(null);
  let size = 0;
  for (const path of paths) {
    const file = sources.find(file => file.name === path);
    if (!file) throw new Error(`Open ${path} with the ANDES case.`);
    size += file.size;
    if (size > 32 * 1024 * 1024) throw new Error('Time-series files exceed 32 MiB.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    files[path] = btoa(binary);
  }
  return files;
}

/** Map the native AC line onto the existing two-terminal network layer. */
export function networkModel(model: Model): Model {
  if (model.class !== 'Line') return model;
  return { ...model, class: 'Branch', parameters: model.parameters.map(field =>
    ({ ...field, name: branchFields.get(field.name) ?? field.name })) };
}

/** Keep the native tables for the engine. Only the indexed view uses network row identities. */
export function andesCase(bytes: Uint8Array, title: string, sources: readonly File[]) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  // The ANDES JSON exporter emits bare NaN for missing optional values. Leave quoted names intact.
  const json = text.includes('NaN') ? text.replace(/"(?:[^"\\]|\\.)*"|\bNaN\b/g, token => token === 'NaN' ? 'null' : token) : text;
  const data = tables.parse(JSON.parse(json));
  if (!data.Bus?.length) throw new Error('Expected an ANDES JSON case with a Bus table.');
  const settings = new Map(data._config?.filter(row => row.section === 'System').map(row => [row.key, row.value]));
  const numbers = new Map<string | number, number>();
  const buses = data.Bus.map((row, i) => {
    const idx = index.parse(row.idx), number = i + 1;
    if (numbers.has(idx)) throw new Error('Duplicate ANDES bus identifier.');
    numbers.set(idx, number);
    return { number, class: 'Bus', name: String(row.name ?? idx), params: { ...row, kv: row.Vn ?? 110 } };
  });
  const paths = new Set(data.TimeSeries?.map(row => z.string().parse(row.path)));
  const outputs = new Map<string, Set<string | null>>();
  for (const row of data.Output ?? []) {
    if (row.u === 0) continue;
    const key = row.dev == null ? String(row.model) : row.model + ':' + row.dev;
    const names = outputs.get(key) ?? new Set();
    names.add(row.varname == null ? null : z.string().parse(row.varname));
    outputs.set(key, names);
  }
  const devices = [];
  const ids = new Map<string, { model: string; dev: string | number }>();
  for (const [model, rows] of Object.entries(data)) {
    if (['Bus', 'Output', '_config', 'Summary'].includes(model)) continue;
    for (const row of rows) {
      const dev = index.parse(row.idx), id = model + ':' + dev;
      if (ids.has(id)) throw new Error('Duplicate ANDES device identifier.');
      ids.set(id, { model, dev });
      const ports: Record<string, number> = {}, params: Record<string, unknown> = Object.create(null);
      for (const [key, value] of Object.entries(row)) {
        if (busFields.has(key) && value != null) {
          const number = numbers.get(index.parse(value));
          if (!number) throw new Error(`Unknown bus on ${id}.`);
          ports[key] = number;
        } else params[model === 'Line' ? branchFields.get(key) ?? key : key] = value;
      }
      const names = [...outputs.get(model) ?? [], ...outputs.get(id) ?? []];
      const mon = names.filter(name => name !== null);
      if (!data.Output?.length && (model === 'GENROU' || model === 'GENCLS')) mon.push('omega', 'delta');
      devices.push({ class: model === 'Line' ? 'Branch' : model, id, params, ports, mon,
        ...names.includes(null) && { monitorAll: true } });
    }
  }
  const view = { header: { case_name: title, case_description: '', case_comments: '' },
    params: { freq_base: Number(settings.get('freq') ?? 60), va_base: Number(settings.get('mva') ?? 100) * 1e6 },
    buses, devices };
  return {
    bytes: new TextEncoder().encode(JSON.stringify(view)),
    async write(channels: readonly Channel[]) {
      const Output = channels.flatMap(c => {
        if (c.element.collection === 'devices') return [{ ...ids.get(c.label)!, varname: c.output }];
        if (c.output !== 'Vr' && c.output !== 'Vi') return [];
        return [{ model: 'Bus', dev: index.parse(data.Bus![Number(c.label) - 1]!.idx), varname: c.output }];
      });
      const series = paths.size ? { _files: await seriesFiles(paths, sources) } : {};
      return new Blob([JSON.stringify({ ...data, Output, ...series })], { type: 'application/json' });
    },
  };
}
