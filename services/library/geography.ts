// Builds the library's geography, library/natural-earth.pmtiles: Natural Earth's 1:50m themes, tiled by tippecanoe into one
// PMTiles archive with a layer per theme. `pnpm deploy:library` publishes it beside the cases.
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const release = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/';
/** The archive's layers, each a Natural Earth theme. */
const layers = {
  land: 'ne_50m_land', lakes: 'ne_50m_lakes', coastline: 'ne_50m_coastline', borders: 'ne_50m_admin_0_boundary_lines_land',
  states: 'ne_50m_admin_1_states_provinces_lines', rivers: 'ne_50m_rivers_lake_centerlines',
};
// tippecanoe as Debian packages it, in a pinned image.
const image = 'debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0';
const tippecanoe = '2.53.0-1';
const library = fileURLToPath(new URL('../../library/', import.meta.url));

type Polygon = { type: 'Polygon'; coordinates: number[][][] } | { type: 'MultiPolygon'; coordinates: number[][][][] };
interface Collection { type: 'FeatureCollection'; features: { type: 'Feature'; properties: object; geometry: Polygon }[] }

const sources = await mkdtemp(join(tmpdir(), 'natural-earth-'));
try {
  const read: Record<string, Collection> = {};
  for (const [layer, name] of Object.entries(layers)) {
    const answer = await fetch(release + name + '.geojson');
    if (!answer.ok) throw new Error(`Natural Earth answered ${answer.status} for ${name}.`);
    const text = await answer.text();
    await writeFile(join(sources, layer + '.geojson'), text);
    read[layer] = JSON.parse(text) as Collection;
  }
  // Lakes' shores as lines: a tile clips a polygon at its edge, and an outline drawn from it would trace the cut.
  await writeFile(join(sources, 'shores.geojson'), JSON.stringify({
    type: 'FeatureCollection', features: read.lakes!.features.map(({ geometry }) => ({ type: 'Feature', properties: {}, geometry: {
      type: 'MultiLineString', coordinates: geometry.type === 'Polygon' ? geometry.coordinates : geometry.coordinates.flat(),
    } })),
  }));
  // Zooms 0 to 5 hold 1:50m whole, and views draw past them from zoom 5. No tile drops features to fit a size.
  const tile = `tippecanoe -q -f -o /library/natural-earth.pmtiles -Z0 -z5 -pk -pf `
    + [...Object.keys(layers), 'shores'].map(layer => `-L ${layer}:${layer}.geojson`).join(' ');
  execFileSync('docker', ['run', '--rm', '-e', 'DEBIAN_FRONTEND=noninteractive', '-v', `${sources}:/sources:ro`, '-v', `${library}:/library`,
    '-w', '/sources', image, 'sh', '-c',
    `apt-get update -qq && apt-get install -qq -y --no-install-recommends tippecanoe=${tippecanoe} >/dev/null && ${tile}`], { stdio: 'inherit' });
} finally { await rm(sources, { recursive: true, force: true }); }
