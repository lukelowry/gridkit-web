/** PMTiles archives published directly beneath this library folder. */
export const geographyFolder = 'geography/';

export const naturalEarth = {
  path: geographyFolder + 'natural-earth-50m.pmtiles',
  layers: ['land', 'lakes', 'coastline', 'country_boundaries', 'state_province_boundaries', 'rivers', 'lake_shores'],
} as const;

export type NaturalEarthLayer = typeof naturalEarth.layers[number];

/** One visible archive filename, never a directory or an external URL. */
export const geographyFilename = /^[^./\\\0][^/\\\0]*\.pmtiles$/;
