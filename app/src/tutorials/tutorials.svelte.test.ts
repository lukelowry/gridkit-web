import { smallCase } from 'case/test/case.ts';
import { packedFile } from 'formats/test/files.ts';
import fixture from 'formats/test/small.case.json';
import { pickedCases, type Catalog, type Library } from 'library';
import { flushSync } from 'svelte';
import { expect, it, onTestFinished, vi } from 'vitest';
import { testHost, testLibrary, testWorkspace } from '../../test/workspace.js';
import { tutorials } from './steps.js';
import { Tutorials, tutorialCase } from './tutorials.svelte.js';

function start(options: Parameters<typeof testWorkspace>[0] = {}) {
  const parts = testWorkspace(options), guide = new Tutorials(parts.app);
  onTestFinished($effect.root(() => { $effect(() => guide.follow()); }));
  return { ...parts, guide };
}
const named = (id: string) => tutorials.find(tutorial => tutorial.id === id)!;
const library = () => testLibrary(...pickedCases([packedFile(`${tutorialCase}.case.msgpack`, fixture)]));

it('passes each step as the page shows it or its button is pressed, and keeps the tutorial finished in the browser', async () => {
  const host = testHost(), { app, guide } = start({ library: library(), host });
  const pass = () => { guide.pass(guide.current!.step); flushSync(); };
  await app.library.connect();
  expect(guide.current).toBeNull();
  await guide.start(named('fault')); flushSync();
  const { study } = app.session!;
  expect(guide.current).toMatchObject({ tutorial: { title: 'Simulate a fault' }, at: 0, step: { path: ['Dock', 'Config', 'Add bus fault'] }, button: undefined });
  guide.pass(named('map').steps[3]!); flushSync();
  study.update({ ...study.value, events: [{ type: 'out_of_service', time: 1, device: 'line' }] }); flushSync();
  expect(guide.current!.at).toBe(0);
  study.addEvent('fault_on'); flushSync();
  expect(guide.current).toMatchObject({ at: 1, step: { path: ['Dock', 'Config', 'Run'] } });
  pass();
  expect(guide.current).toMatchObject({ at: 2, step: { path: ['Dock', 'Results', 'Y', 'Bus', 'Vm'] }, button: undefined });
  pass();
  expect(guide.current).toMatchObject({ at: 3, step: { path: ['Dock', 'Results', 'Vm'] }, button: 'Done' });
  expect(guide.finished).toBeNull();
  pass();
  expect(guide.current).toBeNull();
  expect(guide.finished).toMatchObject({ tutorial: { id: 'fault' }, next: { id: 'map' } });
  expect(host.storage.getItem('gridkit.tutorials')).toBe('["fault"]');

  // Another starts on the case open, past what is done there already, and ends with the case.
  app.dialogs.open({ kind: 'tutorials' });
  await guide.start(named('map')); flushSync();
  expect(app.dialogs.showing('tutorials')).toBe(false);
  expect(guide.finished).toBeNull();
  expect(guide.current).toMatchObject({ tutorial: { id: 'map' }, at: 1 });
  app.closeCase(); flushSync();
  expect(guide.current).toBeNull();
  expect([...start({ host }).guide.completed]).toEqual(['fault']);
});

it('offers the next tutorial not yet finished after the one finished, and none once all are', async () => {
  const { app, guide } = start({ host: testHost({ 'gridkit.tutorials': JSON.stringify(['fault', 'gone', 'map', 'signals', 'line']) }) });
  expect([...guide.completed]).toEqual(['fault', 'map', 'signals', 'line']);
  await app.openCase({ files: [smallCase()] });
  for (const [id, next] of [['line', 'bus'], ['bus', undefined]] as const) {
    await guide.start(named(id)); flushSync();
    while (guide.current) { guide.pass(guide.current.step); flushSync(); }
    expect(guide.finished!.tutorial.id).toBe(id);
    expect(guide.finished!.next?.id).toBe(next);
  }
  guide.stop();
  expect(guide.finished).toBeNull();
  expect(guide.completed.size).toBe(tutorials.length);
  expect(start({ host: testHost({ 'gridkit.tutorials': '{' }) }).guide.completed.size).toBe(0);
});

it('says to hold a finger where the pointer is one, and to right-click elsewhere', async () => {
  for (const [touch, text] of [[true, 'Hold a finger on the selected bus.'], [false, 'Right-click the selected bus.']] as const) {
    const { app, guide } = start({ host: { ...testHost(), media: () => ({ current: touch }) } });
    await app.openCase({ files: [smallCase()] });
    await guide.start(named('bus')); flushSync();
    expect(guide.current!.text).toBe('Select a bus on the map.');
    guide.pass(guide.current!.step); flushSync();
    expect(guide.current!.text).toBe(text);
  }
});

it('is opening while it reads the library, and says so where that lacks its case', async () => {
  let finish!: (catalog: Catalog) => void;
  const list = vi.fn<Library['list']>(() => new Promise<Catalog>(resolve => { finish = resolve; })), { app, guide } = start({ library: { list } });
  await app.library.connect();
  const started = guide.start(named('fault'));
  expect(app.opening.busy).toBe(true);
  await guide.start(named('fault'));
  expect(list).toHaveBeenCalledOnce();
  finish({ cases: pickedCases([smallCase()]), favorites: [], collections: [] });
  await started;
  expect(app.opening.busy).toBe(false);
  expect(app.session).toBeNull();
  expect(guide.current).toBeNull();
  expect(app.notices.list.map(({ text }) => text)).toEqual([`${tutorialCase} is not in the library.`]);
});
