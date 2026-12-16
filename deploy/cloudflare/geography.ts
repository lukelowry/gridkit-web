import { naturalEarth, type NaturalEarthLayer } from '@gridkit/library/geography';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const release = 'v5.1.2';
const upstream = `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${release}/geojson/`;
const themes = {
  land: 'ne_50m_land', lakes: 'ne_50m_lakes', coastline: 'ne_50m_coastline',
  country_boundaries: 'ne_50m_admin_0_boundary_lines_land',
  state_province_boundaries: 'ne_50m_admin_1_states_provinces_lines', rivers: 'ne_50m_rivers_lake_centerlines',
} satisfies Record<Exclude<NaturalEarthLayer, 'lake_shores'>, string>;
const image = 'debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0';
const output = fileURLToPath(new URL('../../library/' + naturalEarth.path, import.meta.url));
await mkdir(dirname(output), { recursive: true });
const work = await mkdtemp(join(dirname(output), '.build-'));

type Lake = { type: 'Polygon'; coordinates: number[][][] } | { type: 'MultiPolygon'; coordinates: number[][][][] };
try {
  for (const [layer, theme] of Object.entries(themes)) {
    const answer = await fetch(upstream + theme + '.geojson');
    if (!answer.ok) throw new Error(`Natural Earth answered ${answer.status} for ${theme}.`);
    const bytes = Buffer.from(await answer.arrayBuffer());
    await writeFile(join(work, layer + '.geojson'), bytes);
    if (layer === 'lakes') {
      // Trace the original rings. Outlining clipped tiles would draw seams along their edges.
      const lakes: { features: { geometry: Lake }[] } = JSON.parse(bytes.toString());
      const features = lakes.features.map(({ geometry }) => ({ type: 'Feature', properties: {}, geometry: {
        type: 'MultiLineString', coordinates: geometry.type === 'Polygon' ? geometry.coordinates : geometry.coordinates.flat(),
      } }));
      await writeFile(join(work, 'lake_shores.geojson'), JSON.stringify({ type: 'FeatureCollection', features }));
    }
  }
  const name = basename(output);
  execFileSync('docker', ['run', '--rm', '-e', 'DEBIAN_FRONTEND=noninteractive', '-v', work + ':/build', '-w', '/build',
    image, 'sh', '-ec', 'apt-get update -qq && apt-get install -qq -y --no-install-recommends tippecanoe=2.53.0-1 >/dev/null && exec tippecanoe "$@"',
    'sh', '-q', '-o', name, '-Z0', '-z5', '-D9', '-pk', '-pf', '--exclude-all',
    '--name=Natural Earth 1:50m', '--attribution=Made with Natural Earth',
    `--description=Worldwide physical and administrative geography from Natural Earth ${release}.`,
    ...naturalEarth.layers.flatMap(layer => ['-L', layer + ':' + layer + '.geojson'])], { stdio: 'inherit' });
  await rename(join(work, name), output);
} finally { await rm(work, { recursive: true, force: true }); }
