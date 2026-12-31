import { expect, it } from 'vitest';
import { testNetwork, testSettings } from '../test/network.js';
import { geographySchema, networkSchema, siteSettings } from './site.js';

it('takes the options of a scene and refuses what it does not know', () => {
  const site = { space: { earth: { projection: 'globe', grid: { dots: { step: 3 } }, daylight: 120 } }, camera: { zoom: 5, pitch: 30 }, layout: { stress: { gap: 3 } },
    controls: { gestures: { wheel: 'zoom' }, reach: 'fit' }, theme: { vertex: { radius: 7 } }, ease: 0.2, title: 'Texas' };
  expect(networkSchema.parse(site)).toEqual(site);
  for (const wrong of [{ marks: [] }, { ease: -1 }, { camera: { zoom: 'far' } }, { space: { earth: null } }, { space: 'mars' }])
    expect(networkSchema.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false);
});

it('takes maps served over HTTPS without credentials, and none named for having no map', () => {
  const map = { url: 'https://maps.example/region.pmtiles', label: 'Region', lines: ['rivers'] };
  expect(geographySchema.parse({ region: map })).toEqual({ region: map });
  for (const wrong of [{ none: map }, { region: { ...map, url: 'http://maps.example/region.pmtiles' } }, { region: { ...map, url: 'https://user:key@maps.example/a' } },
    { region: { ...map, lines: [] } }]) expect(geographySchema.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false);
});

it('sets what a site says of the space and camera under what its user does', async () => {
  expect(siteSettings({})).toEqual({});
  expect(siteSettings({ space: 'plane' })).toEqual({ coordinates: 'plane' });
  expect(siteSettings({ space: { plane: { y: 'down' } } })).toEqual({ coordinates: 'plane', planeY: 'down' });
  expect(siteSettings({ camera: { pitch: 30 } })).toEqual({ defaultProjection: 'tilt' });
  const site = { space: { earth: { projection: 'globe', daylight: 120 } }, camera: { pitch: 30, zoom: 6 } } as const;
  const { network, preferences } = await testNetwork({ site });
  const drawn = () => { const { camera, scene: { space }, space: kind } = network.draw({ recorded: null }); return { camera, space, kind }; };
  expect(drawn()).toMatchObject({ camera: { pitch: 30, zoom: 6 }, space: { earth: { projection: 'globe', daylight: 120 } }, kind: 'globe' });
  preferences.set({ defaultProjection: 'flat' });
  expect(drawn()).toMatchObject({ camera: { pitch: 0, zoom: 6 }, space: { earth: { projection: 'mercator' } }, kind: 'mercator' });
  preferences.reset(['defaultProjection']);
  expect(drawn().camera).toEqual({ pitch: 30, zoom: 6 });
  expect(testSettings({}, site).preferences.value).toMatchObject({ coordinates: 'earth', defaultProjection: 'globe' });
});
