/**
 * Builds OffGrid's featured Massachusetts trails from open data and writes
 * one file per trail to backend/src/data/featured/<id>.json.
 *
 *   npm run data:featured                 (repo root; needs internet)
 *   npm run data:featured -- walden-pond  (just one trail)
 *
 * For each trail:
 *  - Paths and places: OpenStreetMap (© OpenStreetMap contributors, ODbL),
 *    from the main map API, one request per small area.
 *  - The main route: a loop from the trailhead through the listed places,
 *    following real mapped paths (shortest path, preferring the official
 *    trail where OpenStreetMap has it, and new ground over doubling back).
 *  - Side trails: other named paths near the route.
 *  - Elevation: the USGS 10 m terrain model (3DEP/NED) via OpenTopoData
 *    (free, no key), sampled along the route, for real elevation gain, which drives
 *    the easy/moderate/hard rating (packages/shared/src/difficulty.ts).
 *  - Photos: free-licensed Wikimedia Commons photos taken near each place
 *    (same rules as live trail photos: trailPhotoService.ts), credited.
 *
 * Blue Hills keeps its curated places and seasonal photos (built by
 * `npm run data:blue-hills`); only its route and elevation are rebuilt here.
 *
 * Set OFFGRID_DATA_CACHE=<dir> to reuse downloaded responses between runs
 * (be polite: these are free community services).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { difficultyFromElevation, hikingMinutes, isSafeText, LandmarkPhoto, LatLng, seasonOf, Trail, TrailBranch, Waypoint, WaypointKind } from '@offgrid/shared';
import { stitchWays } from '../src/services/osmImportService';
import { commonsSearches, distinctiveName, geosearchParams, photosFromCommons } from '../src/services/trailPhotoService';
import { haversineDistanceMeters } from '../src/geo';
import { OsmElement, PathGraph } from '../src/services/pathNetwork';
import { contextFromElements, mapBoxFor } from '../src/services/mapContext';
import { elevationGrid } from '../src/services/elevationService';

const UA = 'OffGrid-student-project/1.0 (class demo)';
const OUT_DIR = join(__dirname, '..', 'src', 'data', 'featured');
const CACHE = process.env.OFFGRID_DATA_CACHE;

interface Place {
  name: string;
  kind: WaypointKind;
  description: string;
  at: LatLng;
}
interface Spec {
  id: string;
  name: string;
  town: string;
  blurb: string;
  /** Areas to download, [west, south, east, north] (each under the API's 50,000-node limit). */
  areas: [number, number, number, number][];
  /** The loop: starts and ends at the first place. */
  via: Place[];
  /** Places shown on the map but not part of the loop. */
  extra?: Place[];
  /** Prefer these hiking-route relations / path names when routing. */
  preferRelations?: number[];
  preferNames?: RegExp;
  /** Reuse places + photos from an existing data file (Blue Hills). */
  keepFrom?: string;
}

const P = (name: string, kind: WaypointKind, lat: number, lng: number, description: string): Place => ({ name, kind, description, at: { lat, lng } });

const SPECS: Spec[] = [
  {
    id: 'walden-pond',
    name: 'Walden Pond Loop',
    town: 'Concord, MA',
    blurb: "Flat loop around Thoreau's pond, past his cabin site.",
    areas: [[-71.352, 42.432, -71.33, 42.446]],
    preferNames: /pond path/i,
    via: [
      P('Walden Pond Visitor Center (trailhead)', 'trailhead', 42.44031, -71.33387, 'Parking, restrooms and the visitor center; a replica of Thoreau\'s cabin is next to it.'),
      P("Thoreau's Cove", 'viewpoint', 42.44116, -71.34206, 'Quiet cove on the north shore.'),
      P('Thoreau Cabin site', 'landmark', 42.44208, -71.34248, 'Where Thoreau lived 1845–47; marked by stone posts and a cairn.'),
      P('Ice Fort Cove', 'viewpoint', 42.43892, -71.34466, 'West end of the pond.'),
      P('Long Cove', 'viewpoint', 42.43738, -71.3434, 'South shore cove.'),
      P('Deep Cove', 'viewpoint', 42.43821, -71.33594, 'East end, near the main beach.'),
    ],
  },
  {
    id: 'noanet-peak',
    name: 'Noanet Woodlands: Noanet Peak',
    town: 'Dover, MA',
    blurb: 'Woods and mill ponds to a rocky peak with a Boston skyline view.',
    areas: [[-71.292, 42.22, -71.25, 42.25]],
    via: [
      P('Caryl Park (trailhead)', 'trailhead', 42.24768, -71.27303, 'Parking at Caryl Park off Dedham Street, Dover; trails start behind the fields.'),
      P('Lower Mill Pond', 'landmark', 42.23912, -71.26247, 'Old mill ponds and dam on Noanet Brook (site of an 1815 ironworks).'),
      P('Sawmill Pond', 'landmark', 42.23097, -71.26486, 'Small pond in the southern woods.'),
      P('Noanet Peak', 'summit', 42.23523, -71.26572, 'Rocky top (387 ft) with a view to the Boston skyline.'),
    ],
    extra: [P('Upper Mill Pond', 'landmark', 42.23816, -71.26227, 'Upper of the two mill ponds.')],
  },
  {
    id: 'middlesex-fells-skyline',
    name: 'Middlesex Fells Skyline Trail',
    town: 'Medford / Stoneham, MA',
    blurb: 'Classic rocky ridge loop over a dozen hills, with Wright\'s Tower.',
    areas: [
      [-71.125, 42.43, -71.098, 42.447],
      [-71.125, 42.447, -71.098, 42.465],
    ],
    preferRelations: [317894],
    preferNames: /skyline/i,
    via: [
      P('Sheepfold (trailhead)', 'trailhead', 42.45333, -71.10685, 'Large parking area off Route 28; the usual start for the Skyline loop.'),
      P('Gerry Hill', 'summit', 42.44871, -71.10866, 'Rocky knob on the east side of the loop.'),
      P("Wright's Tower (Pine Hill)", 'viewpoint', 42.43273, -71.1049, 'Stone tower with views of the Boston skyline.'),
      P('Ramshead Hill', 'summit', 42.43669, -71.12084, 'West side of the loop.'),
      P('Grinding Rock Hill', 'summit', 42.4601, -71.12005, 'Northwest corner of the loop.'),
      P('Winthrop Hill', 'summit', 42.45982, -71.10672, 'Northern end of the loop.'),
    ],
    extra: [P('Bellevue Pond', 'landmark', 42.43159, -71.10744, 'Pond at the foot of Pine Hill.')],
  },
  {
    id: 'wachusett-summit',
    name: 'Mount Wachusett Summit Loop',
    town: 'Princeton, MA',
    blurb: 'Steep climbs to the highest point in eastern Massachusetts (2,006 ft).',
    areas: [[-71.905, 42.475, -71.87, 42.5]],
    via: [
      P('Wachusett Mountain Visitor Center (trailhead)', 'trailhead', 42.49145, -71.87959, 'Parking, restrooms and trail maps.'),
      P('Balance Rock', 'landmark', 42.4921, -71.88498, 'Glacial boulders balanced on each other.'),
      P('Mount Wachusett summit', 'summit', 42.48906, -71.88684, 'Highest point in Massachusetts east of the Connecticut River, with an observation tower.'),
      P('Echo Lake', 'landmark', 42.47772, -71.88859, 'Small lake on the south side of the mountain.'),
    ],
    // Its paths aren't connected to the rest in OpenStreetMap, so it's shown but not routed through.
    extra: [P('Pine Hill', 'summit', 42.48687, -71.87287, 'Steep, rocky shoulder of the mountain.')],
  },
  {
    id: 'blue-hills-great-blue-hill',
    name: 'Blue Hills: Great Blue Hill & Skyline Trail',
    town: 'Milton, MA',
    blurb: 'Skyline Trail over Great Blue Hill (635 ft) and Eliot Tower.',
    areas: [[-71.125, 42.205, -71.08, 42.222]],
    preferNames: /skyline/i,
    keepFrom: join(__dirname, '..', 'src', 'data', 'blueHills.json'),
    via: [], // from the kept places, below
  },
];

// ---- polite fetching -------------------------------------------------------------------

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function getJson(url: string, cacheKey: string): Promise<any> {
  const cached = CACHE ? join(CACHE, cacheKey.replace(/[^a-z0-9.-]+/gi, '_') + '.json') : null;
  if (cached && existsSync(cached)) return JSON.parse(readFileSync(cached, 'utf8'));
  for (let attempt = 0; ; attempt++) {
    await pause(1500);
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(90_000) });
    if (res.status === 429 && attempt < 2) {
      const wait = Math.min(30, Number(res.headers.get('retry-after')) || 20);
      console.warn(`  busy (HTTP 429), retrying in ${wait}s: ${url.slice(0, 60)}…`);
      await pause(wait * 1000);
      continue;
    }
    if (!res.ok) throw new Error(`${url.slice(0, 90)}… -> HTTP ${res.status}`);
    const body = await res.json();
    if (cached) {
      mkdirSync(CACHE!, { recursive: true });
      writeFileSync(cached, JSON.stringify(body));
    }
    return body;
  }
}

// ---- geometry --------------------------------------------------------------------------

const pathLength = (pts: LatLng[]) => pts.slice(1).reduce((d, p, i) => d + haversineDistanceMeters(pts[i], p), 0);
const round = (p: LatLng): LatLng => ({ lat: Math.round(p.lat * 1e6) / 1e6, lng: Math.round(p.lng * 1e6) / 1e6 });
function simplify(points: LatLng[], max: number): LatLng[] {
  if (points.length <= max) return points;
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => points[Math.round(i * step)]);
}
const slug = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Routing on the path network lives in src/services/pathNetwork.ts (shared with live park imports).

// ---- elevation ---------------------------------------------------------------------------------

async function elevationAlong(line: LatLng[], id: string): Promise<{ gain: number; profile: { lat: number; lng: number; elevationMeters: number }[] }> {
  const total = pathLength(line);
  // Every ~30 m, so the short climbs of a rocky ridge trail aren't skipped.
  const n = Math.min(800, Math.max(10, Math.round(total / 30)));
  const cum = [0];
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + haversineDistanceMeters(line[i - 1], line[i]));
  const samples: LatLng[] = Array.from({ length: n }, (_, k) => {
    const d = (total * k) / (n - 1);
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const t = cum[i] === cum[i - 1] ? 0 : (d - cum[i - 1]) / (cum[i] - cum[i - 1]);
    return round({ lat: line[i - 1].lat + t * (line[i].lat - line[i - 1].lat), lng: line[i - 1].lng + t * (line[i].lng - line[i - 1].lng) });
  });
  // USGS 3DEP / NED 10 m bare-earth terrain model, via OpenTopoData (free, no key, max 100 points per call).
  const raw: number[] = [];
  for (let k = 0; k < n; k += 100) {
    const batch = samples.slice(k, k + 100);
    const res = await getJson(`https://api.opentopodata.org/v1/ned10m?locations=${batch.map((s) => `${s.lat},${s.lng}`).join('|')}`, `ned10m-${id}-${n}-${k}`);
    raw.push(...(res.results ?? []).map((r: { elevation: unknown }) => Number(r.elevation)));
  }
  if (raw.length !== n || raw.some((e) => !Number.isFinite(e))) throw new Error('unexpected elevation answer');
  const elev = raw;
  // Light smoothing (3 samples, ~120 m) and a 3 m dead band, so a shoreline
  // path brushing the bank beside it isn't counted as climbing.
  const smooth = raw.map((_, i) => {
    const w = raw.slice(Math.max(0, i - 1), i + 2);
    return w.reduce((a, b) => a + b, 0) / w.length;
  });
  let gain = 0;
  let base = smooth[0];
  for (const e of smooth) {
    if (e > base + 3) {
      gain += e - base;
      base = e;
    } else if (e < base) base = e;
  }
  return { gain: Math.round(gain), profile: samples.map((s, i) => ({ ...s, elevationMeters: Math.round(elev[i]) })) };
}

// ---- build one trail ------------------------------------------------------------------------------

async function build(spec: Spec): Promise<{ trail: Trail; photos: LandmarkPhoto[] }> {
  const elements: OsmElement[] = [];
  for (const [w, s, e, n] of spec.areas) {
    const data = await getJson(`https://api.openstreetmap.org/api/0.6/map.json?bbox=${w},${s},${e},${n}`, `osm-${spec.id}-${w}-${s}`);
    elements.push(...data.elements);
  }
  const preferredWays = new Set<number>();
  for (const r of elements) if (r.type === 'relation' && spec.preferRelations?.includes(r.id)) r.members?.forEach((m) => m.type === 'way' && preferredWays.add(m.ref));
  const graph = new PathGraph(elements, (w) => preferredWays.has(w.id) || !!(spec.preferNames && spec.preferNames.test(w.tags?.name ?? '')));

  let kept: { trail: Trail; photos: LandmarkPhoto[] } | null = null;
  let via = spec.via;
  if (spec.keepFrom) {
    kept = JSON.parse(readFileSync(spec.keepFrom, 'utf8'));
    const wp = kept!.trail.waypoints;
    const byName = (re: RegExp) => wp.find((w) => re.test(w.name))!;
    // Trailside Museum -> Great Blue Hill / Eliot Tower -> Wolcott -> Hemenway, and back along the Skyline.
    via = [byName(/trailside/i), byName(/eliot/i), byName(/summit/i), byName(/wolcott/i), byName(/hemenway/i)].map((w) => ({ name: w.name, kind: w.kind ?? 'point', description: w.description ?? '', at: w.location }));
  }

  // Route: trailhead -> each place -> back to the trailhead.
  const order = [...via, via[0]];
  const stops = order.map((p) => {
    const n = graph.nearest(p.at);
    if (n.d > 350) throw new Error(`${p.name} is ${Math.round(n.d)} m from any mapped path`);
    return n.id;
  });
  const used = new Set<string>();
  const nodeIds: number[] = [];
  for (let i = 1; i < stops.length; i++) {
    let leg: number[];
    try {
      leg = graph.route(stops[i - 1], stops[i], used);
    } catch {
      throw new Error(`${spec.name}: no mapped path from "${order[i - 1].name}" to "${order[i].name}"`);
    }
    for (let k = 1; k < leg.length; k++) used.add(leg[k - 1] < leg[k] ? `${leg[k - 1]}-${leg[k]}` : `${leg[k]}-${leg[k - 1]}`);
    nodeIds.push(...(nodeIds.length ? leg.slice(1) : leg));
  }
  const fullLine = nodeIds.map((id) => graph.nodes.get(id)!);
  const routeLine = simplify(fullLine, 400).map(round);
  const distanceMeters = Math.round(pathLength(fullLine));
  const usedWays = new Set<number>();
  for (let k = 1; k < nodeIds.length; k++) {
    const e = graph.adj.get(nodeIds[k - 1])!.find((x) => x.to === nodeIds[k]);
    if (e) usedWays.add(e.way);
  }

  // Side trails: other named paths near the route.
  const byName = new Map<string, LatLng[][]>();
  for (const w of graph.ways.values()) {
    const name = w.tags?.name;
    if (!name || !isSafeText(name, 80) || usedWays.has(w.id)) continue;
    const line = (w.nodes ?? []).map((id) => graph.nodes.get(id)).filter((p): p is LatLng => !!p);
    if (line.length >= 2) byName.set(name, [...(byName.get(name) ?? []), line]);
  }
  const near = (line: LatLng[]) => line.some((p) => routeLine.some((q) => haversineDistanceMeters(p, q) < 250));
  const branches: TrailBranch[] = [];
  for (const [name, lines] of byName) {
    let remaining = lines;
    let n = 0;
    while (remaining.length && n < 4) {
      const chain = stitchWays(remaining);
      remaining = remaining.filter((l) => !l.every((p) => chain.some((c) => c.lat === p.lat && c.lng === p.lng)));
      if (pathLength(chain) >= 120 && near(chain)) branches.push({ id: `${spec.id}-${slug(name)}-${++n}`, name, line: simplify(chain, 80).map(round) });
      else n++;
    }
  }
  branches.sort((a, b) => pathLength(b.line) - pathLength(a.line));

  const along = (p: LatLng) => {
    let best = 0, bestD = Infinity, acc = 0;
    routeLine.forEach((q, i) => {
      if (i) acc += haversineDistanceMeters(routeLine[i - 1], q);
      const d = haversineDistanceMeters(p, q);
      if (d < bestD) [bestD, best] = [d, acc];
    });
    return Math.round(best);
  };
  const waypoints: Waypoint[] = kept
    ? kept.trail.waypoints.map((w) => ({ ...w, distanceFromStartMeters: along(w.location) }))
    : [...via, ...(spec.extra ?? [])].map((p, i) => ({
        id: `${spec.id}-${slug(p.name)}`,
        trailId: spec.id,
        name: p.name,
        kind: p.kind,
        description: p.description,
        location: round(p.at),
        distanceFromStartMeters: i === 0 ? 0 : along(p.at),
      }));
  waypoints.sort((a, b) => a.distanceFromStartMeters - b.distanceFromStartMeters);

  const { gain, profile } = await elevationAlong(fullLine, spec.id);
  const rating = difficultyFromElevation(distanceMeters, gain);
  const trail: Trail = {
    id: spec.id,
    name: spec.name,
    region: 'US-MA',
    town: spec.town,
    blurb: spec.blurb,
    featured: true,
    distanceMeters,
    elevationGainMeters: gain,
    difficulty: rating.difficulty,
    difficultyScore: rating.score,
    estimatedMinutes: hikingMinutes(distanceMeters, gain),
    dataSource: 'openstreetmap',
    routeLine,
    branches: branches.slice(0, 20),
    waypoints,
    elevationProfile: profile,
    version: (kept?.trail.version ?? 0) + 1,
  };

  // The land around it for the map (offline): a 32 x 32 elevation grid, and ponds, streams, roads, parking.
  const box = mapBoxFor(trail);
  const terrain = await elevationGrid(box, 32, 32);
  if (terrain) trail.terrain = terrain;
  trail.context = contextFromElements(elements, box);

  // Photos: keep Blue Hills' curated set; otherwise Commons photos near each place,
  // plus the trail's name searched with each season's words, balanced by season.
  let photos: LandmarkPhoto[];
  if (kept) photos = kept.photos;
  else {
    const responses: unknown[] = [];
    for (const wp of waypoints) {
      try {
        responses.push(await getJson(`https://commons.wikimedia.org/w/api.php?${new URLSearchParams({ ...geosearchParams(wp.location), ggslimit: '50' })}`, `commons-${wp.id}`));
      } catch (e) {
        console.warn(`  photos near ${wp.name}: ${(e as Error).message}`);
      }
    }
    const named: unknown[] = [];
    for (const params of commonsSearches(trail).named) {
      try {
        named.push(await getJson(`https://commons.wikimedia.org/w/api.php?${new URLSearchParams(params)}`, `commons-named-${spec.id}-${params.gsrsearch}`));
      } catch (e) {
        console.warn(`  photos named ${params.gsrsearch}: ${(e as Error).message}`);
      }
    }
    photos = photosFromCommons(trail, responses, { maxTotal: 16, maxPerPlace: 4, balanceSeasons: true, name: distinctiveName(trail.name), namedResponses: named });
  }
  return { trail, photos };
}

(async () => {
  const only = process.argv[2];
  mkdirSync(OUT_DIR, { recursive: true });
  for (const spec of SPECS.filter((s) => !only || s.id === only)) {
    const { trail, photos } = await build(spec);
    const seasons = photos.reduce<Record<string, number>>((m, p) => ((m[p.season ?? seasonOf(new Date(p.capturedAt))] = (m[p.season ?? ''] ?? 0) + 1), m), {});
    console.log(
      `${trail.name}: ${(trail.distanceMeters / 1609.344).toFixed(1)} mi, +${Math.round(trail.elevationGainMeters * 3.28084)} ft, ` +
        `${trail.difficulty} (score ${trail.difficultyScore}), ~${trail.estimatedMinutes} min, ${trail.branches!.length} side trails, ` +
        `${trail.waypoints.length} places, ${photos.length} photos ${JSON.stringify(seasons)}, terrain ${trail.terrain ? `${trail.terrain.rows}x${trail.terrain.cols}` : 'none'}, ` +
        `map: ${trail.context?.water.length ?? 0} water, ${trail.context?.streams.length ?? 0} streams, ${trail.context?.roads.length ?? 0} roads`,
    );
    writeFileSync(
      join(OUT_DIR, `${trail.id}.json`),
      JSON.stringify({ generatedAt: new Date().toISOString(), sources: ['© OpenStreetMap contributors (ODbL)', 'Elevation and terrain: USGS 3DEP 10 m via OpenTopoData', 'Wikimedia Commons (individual licences per photo)'], trail, photos }, null, 1) + '\n',
    );
  }
})().catch((e) => {
  console.error('Failed:', e.message);
  process.exit(1);
});
