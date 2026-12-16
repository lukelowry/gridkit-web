import { formats } from 'gridkit-adapter';
import { parseCase } from '../cases.js';
import { expect, it } from 'vitest';
import { field } from 'latkit';
import fixture from '../../../solver/test/small.case.json';
import { CaseDocument } from 'solver';
import { defaultMarks, type MarkDefinition } from '../../src/network/marks.js';
import { createPreferences } from '../../src/preferences/state.svelte.js';
import { changedStyle, resolveMappings } from '../../src/network/options.js';
import { monitorFields } from '../../src/simulation/sampled.js';

const target = { collection: 'buses', class: 'Bus' } as const;
const input = () => parseCase(JSON.stringify(fixture));

it('overrides one property without capturing the marks of the first case', () => {
  const inputs = defaultMarks();
  const extra = { ...inputs[0]!, id: 'other-edge' };
  const mappings = { buses: { radius: 9, 'label.text': '$name' } };
  const document = new CaseDocument(formats.reader.network, input());
  const resolved = resolveMappings([...inputs, extra], { mappings }, target => document.fields(target));
  expect(resolved.marks.map(mark => mark.id)).toEqual(['branches', 'buses', 'other-edge']);
  expect(resolved.marks[1]?.options).toMatchObject({ radius: 9, label: { text: '$name' } });
});

it('reads field presence and mixed kinds without losing absent schema fields', () => {
  const value = input(), document = new CaseDocument(formats.reader.network, { ...value, buses: value.buses.map((bus, index) => index ? bus : { ...bus, params: { ...bus.params, kv: 500, imported: 'text' } }) });
  const fields = document.fields(target);
  expect(document.fields(target)).toBe(fields);
  expect(fields.find(field => field.id === 'params.imported')).toMatchObject({ kind: 'text', presence: { present: 1, total: 2 } });
  expect(fields.find(field => field.id === 'placement.network.x')).toMatchObject({ kind: 'number', presence: { present: 0, total: 2 } });
  const mixed = new CaseDocument(formats.reader.network, { ...value, buses: value.buses.map((bus, index) => ({ ...bus, params: { kv: index ? 'unknown' : 230 } })) });
  expect(mixed.fields(target).find(field => field.id === 'params.kv')?.kind).toBeNull();
});

it('leaves a case override dormant when its field is absent and keeps the inherited value', () => {
  const document = new CaseDocument(formats.reader.network, input());
  const user = { marks: [{ id: 'buses', target, kind: 'vertices', options: { radius: 9 } }] };
  const saved = { marks: [{ id: 'buses', target, kind: 'vertices', options: { radius: '$params.missing' } }] };
  const resolved = resolveMappings(defaultMarks(), { site: user, mappings: { buses: saved.marks[0]!.options } }, target => document.fields(target));
  expect(resolved.diagnostics).toEqual([]);
  expect(resolved.marks.find(mark => mark.id === 'buses')?.options).toMatchObject({ radius: 9 });
});

it('allows native referenced fields and diagnoses cross-dataset simulation references', () => {
  const document = new CaseDocument(formats.reader.network, input());
  const mark = { id: 'branches', target: { collection: 'devices', class: 'Branch' }, kind: 'edges',
    options: { width: field('params.kv').of('ports.bus1').scale(1, 3).toJSON() } };
  const resolved = resolveMappings(defaultMarks(), { site: { marks: [mark] } }, target => document.fields(target));
  expect(resolved.diagnostics).toEqual([]);
  expect(resolved.marks[0]!.options).toMatchObject({ width: mark.options.width });
  const invalid = { ...mark, options: { width: { field: 'mon.Vm', of: 'ports.bus1' } } };
  expect(resolveMappings(defaultMarks(), { site: { marks: [invalid] } }, target => document.fields(target), true).diagnostics[0]?.message)
    .toContain('simulation joins');
});

it('keeps a mapping of what a run records waiting until one has results, and takes any of its measures then', () => {
  const document = new CaseDocument(formats.reader.network, input());
  const fields = (target: Parameters<ReturnType<typeof monitorFields>>[0]) => monitorFields(document)(target);
  const color = { colormap: 'rdbu', value: '$mon.Vm~change', domain: [-0.1, 0.1] };
  const saved = { marks: [{ id: 'buses', target, kind: 'vertices', options: { color } }] };
  const waiting = resolveMappings(defaultMarks(), { site: saved }, fields);
  expect(waiting.diagnostics).toEqual([]);
  expect(waiting.marks.find(mark => mark.id === 'buses')?.options).not.toHaveProperty('color');
  const playing = resolveMappings(defaultMarks(), { site: saved }, fields, true);
  expect(playing.diagnostics).toEqual([]);
  expect(playing.marks.find(mark => mark.id === 'buses')?.options).toMatchObject({ color });
  const unknown = { marks: [{ id: 'buses', target, kind: 'vertices', options: { radius: '$mon.nope~change' } }] };
  expect(resolveMappings(defaultMarks(), { site: unknown }, fields, true).diagnostics[0]).toMatchObject({ code: 'missing-field' });
});

it('keeps the last valid setting and identifies the layer with the invalid override', () => {
  const resolved = resolveMappings([], { site: { ease: 4 }, browser: { ease: -1 } }, () => []);
  expect(resolved.ease).toBe(4);
  expect(resolved.diagnostics).toMatchObject([{ path: 'browser.network.ease' }]);
});

it('resets label text independently of its inherited position and width', () => {
  const document = new CaseDocument(formats.reader.network, input()), site = { marks: [{ id: 'buses', target, kind: 'vertices', options: {
    label: { text: '$name', place: 'left', maxWidth: 100 },
  } }] };
  const resolve = (mappings: Record<string, Record<string, unknown>>) =>
    resolveMappings(defaultMarks(), { site, mappings }, target => document.fields(target)).marks[0]!.options.label;
  expect(resolve({ buses: { 'label.text': '$number' } })).toEqual({ text: '$number', place: 'left', maxWidth: 100 });
  expect(resolve({})).toEqual({ text: '$name', place: 'left', maxWidth: 100 });
});

it('edits style slots without capturing sibling expressions from the current deployment', () => {
  const document = new CaseDocument(formats.reader.network, input());
  let styles = changedStyle({}, 'branches', 'markers.1.size', 9);
  styles = changedStyle(styles, 'branches', 'markers.0', null);
  styles = changedStyle(styles, 'buses', 'label.size', 12);
  const resolve = (field: string) => resolveMappings(defaultMarks(), { styles, site: { marks: [
    { id: 'buses', target, kind: 'vertices', options: { label: { field } } },
    { id: 'branches', target: { collection: 'devices', class: 'Branch' }, kind: 'edges',
      options: { markers: ['rectangle', { marker: 'ellipse', at: '$params.R' }] } },
  ] } }, target => document.fields(target));
  for (const field of ['name', 'number']) {
    const { marks, diagnostics } = resolve(field);
    expect(diagnostics).toEqual([]);
    expect(marks[0]?.options.label).toEqual({ text: { field }, size: 12 });
    expect(marks[1]?.options).toMatchObject({ markers: [{ marker: 'ellipse', at: '$params.R', size: 9 }] });
  }
  expect(styles).toEqual({ buses: { 'label.size': 12 }, branches: { 'markers.0': null, 'markers.1.size': 9 } });
  expect(changedStyle(styles, 'branches', 'markers.1', undefined).branches).toEqual({ 'markers.0': null });
});

it('edits the remaining marker by its original slot and resets styles for only that mark', () => {
  const preferences = createPreferences('{}');
  const [branch, bus] = defaultMarks();
  const mark: MarkDefinition = { ...branch!, kind: 'edges', options: { markers: ['rectangle', 'ellipse'] } };
  const editor = () => preferences.editor(mark);
  preferences.editor(bus!).set('radius', 10);
  editor().removeMarker(0);
  expect(editor().markerPath(0)).toBe('markers.1');
  editor().set('markers.1.size', 9);
  expect(editor().options).toMatchObject({ markers: [{ marker: 'ellipse', size: 9 }] });
  preferences.resetStyles(mark.id);
  expect(preferences.styles).toEqual({ buses: { radius: 10 } });
});
