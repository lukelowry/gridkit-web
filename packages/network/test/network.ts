import type { OpenCase, OpenState } from 'case';
import { openTestCase } from 'case/test/case.ts';
import { targetKey, type Partition } from 'formats';
import { packedFile } from 'formats/test/files.ts';
import fixture from 'formats/test/small.case.json';
import { Tiles } from 'latkit';
import { Appearance, appearanceFields, createPreferences, type Values } from 'preferences';
import { rendererFields } from 'renderer';
import { networkFields } from '../src/fields.js';
import { Network, type NetworkInput } from '../src/network.svelte.js';
import { marks, type Mark } from '../src/marks.js';
import type { MapStyle } from '../src/geography.js';
import { siteSettings, type NetworkSite } from '../src/site.js';

const { signal } = new AbortController(), fields = { ...appearanceFields, ...rendererFields, ...networkFields };
export type Settings = Partial<Values<typeof fields>>;

const [line] = fixture.devices;
/** The small case with a DC line beside its branch, which has parameters of its own. */
export const withDc = { ...fixture, devices: [{ ...line, id: 'dc-1', class: 'Vhvdc1', params: { SETVL: 500 } }, ...fixture.devices] };

/** The page's tokens in each theme, by the role the network gives them. */
export const palettes: Readonly<Record<'light' | 'dark', Readonly<Record<string, string>>>> = {
  dark: { background: '#060404', vertex: '#d65b65', line: '#6d6767', text: '#e8e3e3', grid: '#282322', surface: '#1a1514', water: '#091821', hover: '#e8e3e380', selected: '#e8e3e3' },
  light: { background: '#f8f5f4', vertex: '#5b1c22', line: '#8a8584', text: '#1f1a1a', grid: '#ddd8d7', surface: '#ede9e8', water: '#deeef8', hover: '#1f1a1a80', selected: '#1f1a1a' },
};
/** Settings over a site's, and the look of a page in the light theme unless they say otherwise. */
export function testSettings(settings: Settings = {}, site: NetworkSite = {}) {
  const preferences = createPreferences(fields, { getItem: () => null, setItem() {} }, () => siteSettings(site) as Settings);
  preferences.set(settings);
  const appearance: Appearance = new Appearance(preferences, { media: () => ({ current: false }),
    colors: tokens => Object.fromEntries(Object.keys(tokens).map(role => [role, palettes[appearance.theme][role]!])) as never });
  return { preferences, appearance };
}

/** Outputs of the marks, as a run or what is monitored gives them. */
export const outputsOf = (outputs: Partial<Record<Mark, readonly string[]>>) =>
  new Map((Object.entries(outputs) as [Mark, readonly string[]][]).map(([mark, names]) => [targetKey(marks[mark].target), new Set(names)]));

/** How `source` is drawn, with the state and partition given, under `settings` and the site's own. */
export async function testNetwork({ source, state, partition, settings, site = {}, maps = {}, run = null, monitored = { buses: ['Va', 'Vm', 'busFrequency', 'frequencyDeviation'], branches: ['p1'] } }: {
  source?: unknown; state?: object; partition?: object; settings?: Settings; site?: NetworkSite; maps?: Readonly<Record<string, MapStyle>>;
  run?: ReturnType<NetworkInput['run']>; monitored?: Parameters<typeof outputsOf>[0];
} = {}) {
  const opened = await openTestCase(source), read = { state: null as OpenState | null, partition: null as Partition | null };
  if (state) read.state = await openState(opened, state);
  if (partition) read.partition = (await opened.openPartition(packedFile('test.partition.msgpack', partition), signal)).value;
  const own = testSettings(settings, site);
  const network = new Network({ opened, ...own, site: () => ({ network: site, geography: maps }), run: () => run, monitored: () => outputsOf(monitored), state: () => read.state, partition: () => read.partition });
  /** The panel's row of a property, such as `buses/color`. */
  const row = (key: string) => network.groups.flatMap(({ rows }) => rows).find(row => row.key === key)!;
  return { opened, network, row, read, ...own };
}
export const openState = async (opened: OpenCase, values: object) =>
  (await opened.openState(packedFile('test.state.msgpack', { header: {}, ...values }), signal)).value;

/** The mark `name` of a drawing, as latkit is given it. */
export const markOf = ({ scene }: ReturnType<Network['draw']>, name: string) =>
  scene.marks!.find(mark => mark.name === name) as unknown as Record<string, unknown> | undefined;
/** A map read from `url`, though nothing is. */
export const testMap = (url: string) => ({ url, lines: new Tiles('boundaries', url), fills: new Tiles('fills', url) });
