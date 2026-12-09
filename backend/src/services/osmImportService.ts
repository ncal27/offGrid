import { isSafeText, isValidLatLng, LatLng, resolvePlace, Trail, Waypoint } from '@offgrid/shared';
import { haversineDistanceMeters } from '../geo';
import { parkLoop, PathGraph, OsmElement, routeThrough } from './pathNetwork';

/**
 * Imports a hiking trail from OpenStreetMap by name, for the live class demo
 * ("shout out a trail you like and we'll plan it"). Uses the free Overpass
 * API. OSM data is © OpenStreetMap contributors (ODbL); the app shows that
 * credit.
 *
 * Everything crossing this boundary is untrusted in BOTH directions:
 *  - the user's search text is restricted to a small character set and
 *    escaped before it goes into the Overpass query, so it can't change the
 *    query (no "query injection");
 *  - whatever comes back from Overpass is validated: coordinates must be real
 *    and inside the search area, names must pass isSafeText, and sizes are
 *    capped.
 *
 * What it builds: the named paths' pieces ("ways") stitched end to end into
 * one route line, plus three generated waypoints (trailhead, midway, end).
 * Real landmark waypoints and elevation aren't in this data; see HANDOFF.md.
 */

/** Where the search looks: Wellesley and the surrounding MetroWest area. */
export const IMPORT_BBOX = { south: 42.15, west: -71.55, north: 42.45, east: -71.05 };
export type BBox = typeof IMPORT_BBOX;
/** Largest area a town search may cover (degrees per side), so "Massachusetts" can't trigger a state-wide query. */
export const MAX_SEARCH_SPAN = 0.6;
/** Smallest half-size of a "near" search area, in degrees (~5 miles north-south). */
export const MIN_HALF_SPAN = 0.075;
export const GEOCODER_URL = process.env.OFFGRID_GEOCODER_URL ?? 'https://nominatim.openstreetmap.org/search';
/**
 * OpenStreetMap's free Overpass servers are often busy (HTTP 429/504) or slow,
 * so try the main one, then public mirrors (BUG-025: one busy server used to
 * mean "can't reach OpenStreetMap" with no reason given).
 */
export const OVERPASS_URLS = process.env.OFFGRID_OVERPASS_URL
  ? [process.env.OFFGRID_OVERPASS_URL]
  : [
      'https://overpass-api.de/api/interpreter', // main (two machines behind it, below)
      'https://maps.mail.ru/osm/tools/overpass/api/interpreter', // VK Maps' public mirror: large and usually quick
      'https://lz4.overpass-api.de/api/interpreter', // the main server's machines, asked directly
      'https://z.overpass-api.de/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter',
      'https://overpass.private.coffee/api/interpreter',
    ];
/** Town lookups (Nominatim) are quick. */
const REQUEST_TIMEOUT_MS = 15_000;
/**
 * Trail searches (Overpass) can queue and run for a while on busy days. Must be
 * longer than the query's own server-side limit ([timeout:25]): at 15 s OffGrid
 * gave up on every server just before it answered (BUG-031).
 */
export const OVERPASS_TIMEOUT_MS = 30_000;
/** If a server hasn't answered after this long, also ask the next mirror; first answer wins. */
export const OVERPASS_HEDGE_MS = 4_000;
/** Answers are remembered this long, so repeating a search (e.g. in the demo) is instant. */
export const OVERPASS_CACHE_MS = 30 * 60_000;
const MAX_ELEMENTS = 2_000;
const MAX_ROUTE_POINTS = 400;
const JOIN_TOLERANCE_METERS = 15;
const QUERY_PATTERN = /^[A-Za-z0-9 .'&-]{2,60}$/;

export interface OverpassWay {
  type: string;
  id: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
}
export type OverpassFetcher = (query: string) => Promise<{ elements?: unknown }>;

/** An OpenStreetMap service didn't answer usefully; `message` says which server and why. */
export class UpstreamError extends Error {}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
const why = (e: unknown) => {
  const err = e as { name?: string; cause?: { code?: string }; message?: string };
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return 'timed out';
  return err?.cause?.code ?? err?.message ?? 'failed';
};

/**
 * Asks the Overpass servers for an answer: the main one first; if it hasn't
 * answered within `hedgeMs` (or fails), the next mirror too, and so on. The
 * first good answer wins and the other requests are cancelled. Each request
 * may take up to `timeoutMs`. If none answers, throws UpstreamError listing
 * every server and why, in order.
 */
export function makeOverpassFetcher(
  urls: string[],
  fetchImpl: typeof fetch = fetch,
  timeoutMs = OVERPASS_TIMEOUT_MS,
  hedgeMs = OVERPASS_HEDGE_MS,
): OverpassFetcher {
  return (query) =>
    new Promise((resolve, reject) => {
      const failures: string[] = new Array(urls.length);
      const controllers: AbortController[] = [];
      let next = 0;
      let pending = 0;
      let done = false;
      let hedge: ReturnType<typeof setTimeout> | undefined;
      const giveUpIfAllFailed = () => {
        if (done || pending > 0 || next < urls.length) return;
        done = true;
        reject(new UpstreamError(failures.filter(Boolean).join('; ')));
      };
      const launch = () => {
        if (done || next >= urls.length) return;
        const i = next++;
        pending++;
        const ctrl = new AbortController();
        controllers.push(ctrl);
        const timer = setTimeout(() => ctrl.abort(Object.assign(new Error('timed out'), { name: 'TimeoutError' })), timeoutMs);
        timer.unref?.();
        clearTimeout(hedge);
        hedge = setTimeout(launch, hedgeMs); // still waiting: ask the next mirror as well
        hedge.unref?.();
        (async () => {
          try {
            const res = await fetchImpl(urls[i], {
              method: 'POST',
              body: new URLSearchParams({ data: query }),
              headers: { 'User-Agent': 'OffGrid-student-project/1.0' },
              signal: ctrl.signal,
            });
            if (!res.ok) {
              throw Object.assign(new Error(`HTTP ${res.status}${res.status === 429 ? ' (busy)' : res.status >= 500 ? ' (server error)' : ''}`), { http: true });
            }
            const body = (await res.json()) as { elements?: unknown };
            if (done) return;
            done = true;
            clearTimeout(hedge);
            controllers.forEach((c) => c !== ctrl && c.abort());
            resolve(body);
          } catch (e) {
            if (done) return;
            failures[i] = `${hostOf(urls[i])}: ${(e as { http?: boolean }).http ? (e as Error).message : why(e)}`;
            console.warn(`[OpenStreetMap] ${failures[i]}`);
            launch(); // this one failed: try the next mirror right away
          } finally {
            clearTimeout(timer);
            pending--;
            if (!done && next >= urls.length && pending === 0) clearTimeout(hedge);
            giveUpIfAllFailed();
          }
        })();
      };
      launch();
    });
}

/** Remembers answers for `ttlMs` (keeps the most recent 50 queries). */
export function withCache(inner: OverpassFetcher, ttlMs = OVERPASS_CACHE_MS): OverpassFetcher {
  const cache = new Map<string, { at: number; body: { elements?: unknown } }>();
  return async (query) => {
    const hit = cache.get(query);
    if (hit && Date.now() - hit.at < ttlMs) return hit.body;
    const body = await inner(query);
    cache.delete(query);
    cache.set(query, { at: Date.now(), body });
    if (cache.size > 50) cache.delete(cache.keys().next().value as string);
    return body;
  };
}

const defaultFetcher: OverpassFetcher = withCache(makeOverpassFetcher(OVERPASS_URLS));
let fetcher: OverpassFetcher = defaultFetcher;

/** Test-only: replace the network call with canned Overpass responses. */
export function _setOverpassFetcherForTests(f: OverpassFetcher | null): void {
  fetcher = f ?? defaultFetcher;
}

/**
 * Geocoder: turns "Canton, MA" into a search area, for the planner's
 * "What town and state is it in?" follow-up. Uses OpenStreetMap's free
 * Nominatim service (max ~1 request/second, identified User-Agent; fine
 * for a class demo).
 */
export type Geocoder = (place: string) => Promise<unknown>;
const defaultGeocoder: Geocoder = async (place) => {
  const url = `${GEOCODER_URL}?${new URLSearchParams({ q: place, format: 'jsonv2', limit: '1', countrycodes: 'us' })}`;
  let res: Response;
  try {
    res = await fetch(url, { headers: { 'User-Agent': 'OffGrid-student-project/1.0' }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (e) {
    const msg = `${hostOf(GEOCODER_URL)}: ${why(e)}`;
    console.warn(`[OpenStreetMap] ${msg}`);
    throw new UpstreamError(msg);
  }
  if (!res.ok) {
    const msg = `${hostOf(GEOCODER_URL)}: HTTP ${res.status}`;
    console.warn(`[OpenStreetMap] ${msg}`);
    throw new UpstreamError(msg);
  }
  return res.json();
};
let geocoder: Geocoder = defaultGeocoder;

/** Test-only: replace the geocoder with canned responses. */
export function _setGeocoderForTests(g: Geocoder | null): void {
  geocoder = g ?? defaultGeocoder;
}

const NEAR_PATTERN = /^[A-Za-z][A-Za-z .'-]{1,39}(?:, ?[A-Za-z .]{2,20})?$/;

/** "Canton, MA" style place text, or null if it isn't one. */
export function sanitizeNear(raw: unknown): string | null {
  if (!isSafeText(raw, 64)) return null;
  const near = raw.trim().replace(/\s+/g, ' ');
  return NEAR_PATTERN.test(near) ? near : null;
}

/** Search area around a geocoded place: its bounds plus a margin, capped at MAX_SEARCH_SPAN. Untrusted input, so validated. */
export function areaFromGeocode(result: unknown): BBox | null {
  const first = Array.isArray(result) ? result[0] : null;
  const bb = first && Array.isArray(first.boundingbox) ? first.boundingbox.map(Number) : null;
  if (!bb || bb.length !== 4 || bb.some((n: number) => !Number.isFinite(n))) return null;
  const [south, north, west, east] = bb;
  if (!isValidLatLng({ lat: south, lng: west }) || !isValidLatLng({ lat: north, lng: east }) || south > north || west > east) return null;
  const margin = 0.03; // ~3 km: trails often sit just over a town line
  const clamp = (lo: number, hi: number) => {
    const mid = (lo + hi) / 2;
    // At least ~5 miles around a small place (a campus, a landmark): its outline + 3 km
    // stopped short of a park 3.4 km from Babson College (BUG-046).
    const half = Math.min(Math.max((hi - lo) / 2 + margin, MIN_HALF_SPAN), MAX_SEARCH_SPAN / 2);
    return [mid - half, mid + half];
  };
  const [s, n] = clamp(south, north);
  const [w, e] = clamp(west, east);
  return { south: s, west: w, north: n, east: e };
}

/** Returns the cleaned search text, or null if it isn't an acceptable trail name. */
export function sanitizeTrailQuery(raw: unknown): string | null {
  if (!isSafeText(raw, 60)) return null;
  const q = raw.trim().replace(/\s+/g, ' ');
  return QUERY_PATTERN.test(q) ? q : null;
}

/** Only [A-Za-z0-9 .'&-] get this far; "." is the one regex special character among them. */
/**
 * A street's sidewalk, not a hiking trail: tagged footway=sidewalk, or a
 * footway/cycleway named like a street ("Highland Avenue"). Tracks called
 * "... Road" in a reservation are real trails and are kept (BUG-032).
 */
const STREET_NAME = /\b(street|st|avenue|ave|road|rd|drive|dr|lane|ln|boulevard|blvd|parkway|pkwy|place|pl|court|ct|highway|hwy|route|turnpike|square|sq|circle|terrace)\.?$/i;
export function isSidewalk(tags: Record<string, string> = {}): boolean {
  if (tags.footway === 'sidewalk' || tags.footway === 'crossing' || tags.cycleway === 'sidepath') return true;
  if (/\bside ?path\b/i.test(tags.name ?? '')) return true; // "Ohio Street Sidepath": a roadside path
  return /^(footway|cycleway|pedestrian)$/.test(tags.highway ?? '') && STREET_NAME.test((tags.name ?? '').trim());
}

export function buildOverpassQuery(name: string, area: BBox = IMPORT_BBOX): string {
  const pattern = name.replace(/\./g, '\\\\.');
  const { south, west, north, east } = area;
  return `[out:json][timeout:25];way["highway"~"^(path|footway|track|bridleway|cycleway)$"]["footway"!="sidewalk"]["name"~"${pattern}",i](${south},${west},${north},${east});out geom;`;
}

const inArea = (p: LatLng, area: BBox) =>
  p.lat >= area.south - 0.05 && p.lat <= area.north + 0.05 && p.lng >= area.west - 0.05 && p.lng <= area.east + 0.05;

function pathLength(points: LatLng[]): number {
  let d = 0;
  for (let i = 1; i < points.length; i++) d += haversineDistanceMeters(points[i - 1], points[i]);
  return d;
}

/**
 * Joins way pieces that share endpoints into the longest continuous line.
 * Greedy: start from the longest piece, keep attaching any piece whose end
 * touches either end of the chain (flipping it if needed).
 */
export function stitchWays(pieces: LatLng[][]): LatLng[] {
  const remaining = pieces.filter((p) => p.length >= 2).sort((a, b) => pathLength(b) - pathLength(a));
  if (remaining.length === 0) return [];
  let best: LatLng[] = [];
  while (remaining.length) {
    let chain = [...remaining.shift()!];
    let grew = true;
    while (grew) {
      grew = false;
      for (let i = 0; i < remaining.length; i++) {
        const p = remaining[i];
        const near = (a: LatLng, b: LatLng) => haversineDistanceMeters(a, b) <= JOIN_TOLERANCE_METERS;
        const head = chain[0];
        const tail = chain[chain.length - 1];
        let joined: LatLng[] | null = null;
        if (near(tail, p[0])) joined = [...chain, ...p.slice(1)];
        else if (near(tail, p[p.length - 1])) joined = [...chain, ...[...p].reverse().slice(1)];
        else if (near(head, p[p.length - 1])) joined = [...p.slice(0, -1), ...chain];
        else if (near(head, p[0])) joined = [...[...p].reverse().slice(0, -1), ...chain];
        if (joined) {
          chain = joined;
          remaining.splice(i, 1);
          grew = true;
          break;
        }
      }
    }
    if (pathLength(chain) > pathLength(best)) best = chain;
  }
  return best;
}

function simplify(points: LatLng[], max: number): LatLng[] {
  if (points.length <= max) return points;
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => points[Math.round(i * step)]);
}

function pointAtDistance(points: LatLng[], target: number): LatLng {
  let d = 0;
  for (let i = 1; i < points.length; i++) {
    const seg = haversineDistanceMeters(points[i - 1], points[i]);
    if (d + seg >= target) return points[i];
    d += seg;
  }
  return points[points.length - 1];
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);

/** Turns an Overpass response into a Trail, or null if nothing usable matched. */
export function trailFromOverpass(
  query: string,
  response: { elements?: unknown },
  area: BBox = IMPORT_BBOX,
  region = 'US-MA',
): Trail | null {
  if (!Array.isArray(response.elements)) return null;
  const ways = (response.elements as OverpassWay[]).slice(0, MAX_ELEMENTS).filter((e) => e && e.type === 'way');

  // Group pieces by their (validated) name; the name with the most trail wins.
  const byName = new Map<string, LatLng[][]>();
  for (const w of ways) {
    const name = w.tags?.name;
    if (!isSafeText(name, 100) || !Array.isArray(w.geometry) || isSidewalk(w.tags)) continue;
    const pts = w.geometry
      .map((g) => ({ lat: Number(g?.lat), lng: Number(g?.lon) }))
      .filter((p) => isValidLatLng(p) && inArea(p, area));
    if (pts.length < 2) continue;
    byName.set(name.trim(), [...(byName.get(name.trim()) ?? []), pts]);
  }
  let bestName = '';
  let bestRoute: LatLng[] = [];
  for (const [name, pieces] of byName) {
    const route = stitchWays(pieces);
    if (pathLength(route) > pathLength(bestRoute)) {
      bestName = name;
      bestRoute = route;
    }
  }
  if (bestRoute.length < 2) return null;

  const routeLine = simplify(bestRoute, MAX_ROUTE_POINTS);
  const distance = Math.round(pathLength(routeLine));
  const id = `osm-${slug(bestName) || slug(query)}`;
  const isLoop = haversineDistanceMeters(routeLine[0], routeLine[routeLine.length - 1]) < 50;
  const marks: { name: string; at: number }[] = [
    { name: 'Trailhead', at: 0 },
    { name: 'Midway', at: distance / 2 },
    ...(isLoop ? [] : [{ name: 'Trail end', at: distance }]),
  ];
  const waypoints: Waypoint[] = marks.map((m, i) => ({
    id: `${id}-wp${i + 1}`,
    trailId: id,
    name: m.name,
    location: m.at === 0 ? routeLine[0] : pointAtDistance(routeLine, m.at),
    distanceFromStartMeters: Math.round(m.at),
  }));

  return {
    id,
    name: bestName,
    region,
    distanceMeters: distance,
    elevationGainMeters: 0, // not in OSM path data; see HANDOFF.md
    dataSource: 'openstreetmap',
    routeLine,
    waypoints,
    elevationProfile: [],
    version: 1,
  };
}

export type ImportResult =
  | { ok: true; trail: Trail }
  | { ok: false; reason: 'invalid_query' | 'invalid_near' | 'place_not_found' | 'not_found' | 'upstream_error'; detail?: string };

/** Short, safe-to-show reason for an upstream failure. */
export const upstreamDetail = (e: unknown) => (e instanceof UpstreamError ? e.message.slice(0, 200) : 'no answer');

/**
 * Imports a trail by name, around Wellesley by default, or around a town the
 * hiker named ("Canton, MA") when `rawNear` is given.
 */
export async function importTrailByName(rawQuery: unknown, rawNear?: unknown): Promise<ImportResult> {
  const query = sanitizeTrailQuery(rawQuery);
  if (!query) return { ok: false, reason: 'invalid_query' };
  let area: BBox = IMPORT_BBOX;
  let region = 'US-MA';
  if (rawNear !== undefined && rawNear !== null && rawNear !== '') {
    const near = sanitizeNear(rawNear);
    if (!near) return { ok: false, reason: 'invalid_near' };
    let found: BBox | null = null;
    const known = resolvePlace(near); // New England / New York: no lookup needed
    if (known) {
      const r = Math.min(MAX_SEARCH_SPAN / 2, Math.max(0.12, (known.radiusMiles ?? 0) / 69));
      const k = Math.cos((known.lat * Math.PI) / 180);
      const rl = Math.min(MAX_SEARCH_SPAN / 2, r / k); // the same cap east-west
      found = { south: known.lat - r, north: known.lat + r, west: known.lng - rl, east: known.lng + rl };
    } else {
      try {
        found = areaFromGeocode(await geocoder(near));
      } catch (e) {
        return { ok: false, reason: 'upstream_error', detail: upstreamDetail(e) };
      }
    }
    if (!found) return { ok: false, reason: 'place_not_found' };
    area = found;
    const st = known?.state ?? /, ?([A-Za-z]{2})$/.exec(near)?.[1];
    region = st ? `US-${st.toUpperCase()}` : 'US';
  }
  // Two routes to an answer, so a busy trail-search server can't stall the demo:
  //  1. the trail search (Overpass): a path by that name, stitched from all its pieces;
  //  2. the park route (place search + main map service): a loop through a park by that name.
  // The park route starts if the search hasn't answered within PARK_HEDGE_MS; once it
  // has a loop, the search gets PARK_GRACE_MS more to answer (its named path is preferred).
  type Search = { ok: true; trail: Trail | null } | { ok: false; error: unknown };
  const search: Promise<Search> = fetcher(buildOverpassQuery(query, area)).then(
    (r) => ({ ok: true, trail: trailFromOverpass(query, r ?? {}, area, region) }),
    (e) => ({ ok: false, error: e }),
  );
  let parkStarted: Promise<Trail | null> | null = null;
  const park = () =>
    (parkStarted ??= importParkByName(query, area, region).catch((e) => {
      console.warn(`[OpenStreetMap] park lookup: ${upstreamDetail(e)}`);
      return null;
    }));
  // unref: a backup timer that's no longer needed mustn't keep the process (or a test worker) alive.
  const wait = (ms: number) => new Promise<'waited'>((r) => setTimeout(() => r('waited'), ms).unref?.());

  const early = await Promise.race([search, wait(parkHedgeMs)]);
  if (early !== 'waited' && early.ok && early.trail) return { ok: true, trail: early.trail };
  if (early === 'waited') {
    const first = await Promise.race([search, park()]);
    if (first && 'ok' in first) {
      if (first.ok && first.trail) return { ok: true, trail: first.trail };
    } else if (first) {
      const late = await Promise.race([search, wait(parkGraceMs)]);
      if (late !== 'waited' && late.ok && late.trail) return { ok: true, trail: late.trail };
      return { ok: true, trail: first };
    }
  }
  const viaPark = await park();
  if (viaPark) return { ok: true, trail: viaPark };
  const result = await search;
  return result.ok ? { ok: false, reason: 'not_found' } : { ok: false, reason: 'upstream_error', detail: upstreamDetail(result.error) };
}

/** Start the park route if the trail search hasn't answered in this long… */
const PARK_HEDGE_MS = 3_000;
/** …and once a park loop is ready, give the search this much longer to answer. */
const PARK_GRACE_MS = 5_000;
let parkHedgeMs = PARK_HEDGE_MS;
let parkGraceMs = PARK_GRACE_MS;
/** Test-only: shorter waits. null restores the defaults. */
export function _setParkTimingForTests(hedge: number | null, grace: number | null): void {
  parkHedgeMs = hedge ?? PARK_HEDGE_MS;
  parkGraceMs = grace ?? PARK_GRACE_MS;
}

// ---- Parks by name, without the trail-search servers ----------------------------------------

/**
 * OpenStreetMap's place search (Nominatim) for parks/reservations by name
 * inside the search area. It's quick and separate from the busy Overpass
 * trail-search servers.
 */
export type PlaceFinder = (query: string, area: BBox, bounded: boolean) => Promise<unknown>;
const defaultPlaceFinder: PlaceFinder = async (query, area, bounded) => {
  const params = new URLSearchParams({
    q: query, format: 'jsonv2', limit: '5', countrycodes: 'us',
    ...(bounded ? { bounded: '1', viewbox: `${area.west},${area.north},${area.east},${area.south}` } : {}),
  });
  const res = await fetch(`${GEOCODER_URL}?${params}`, { headers: { 'User-Agent': 'OffGrid-student-project/1.0' }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!res.ok) throw new UpstreamError(`${hostOf(GEOCODER_URL)}: HTTP ${res.status}`);
  return res.json();
};
let placeFinder: PlaceFinder = defaultPlaceFinder;
/** Test-only: replace the place search with canned answers. */
export function _setPlaceFinderForTests(f: PlaceFinder | null): void {
  placeFinder = f ?? defaultPlaceFinder;
}

/** OpenStreetMap's main map service: every path and place inside a small box ("west,south,east,north"). */
export const OSM_MAP_URL = process.env.OFFGRID_OSM_MAP_URL ?? 'https://api.openstreetmap.org/api/0.6/map.json';
export type MapFetcher = (bbox: string) => Promise<{ elements?: unknown }>;
const defaultMapFetcher: MapFetcher = async (bbox) => {
  const res = await fetch(`${OSM_MAP_URL}?bbox=${bbox}`, { headers: { 'User-Agent': 'OffGrid-student-project/1.0' }, signal: AbortSignal.timeout(OVERPASS_TIMEOUT_MS) });
  if (!res.ok) throw new UpstreamError(`${hostOf(OSM_MAP_URL)}: HTTP ${res.status}${res.status === 400 ? ' (area too big)' : ''}`);
  return (await res.json()) as { elements?: unknown };
};
let mapFetcher: MapFetcher = defaultMapFetcher;
/** Test-only: replace the map service with canned data. */
export function _setMapFetcherForTests(f: MapFetcher | null): void {
  mapFetcher = f ?? defaultMapFetcher;
}

/**
 * Everything the main map service has in `box`. It refuses areas with more
 * than 50,000 points (busy mountains), so then it's asked again in four
 * tiles, and those split again if needed (at most 16 requests), merged.
 */
export async function fetchMapArea(box: BBox, depth = 0): Promise<OsmElement[]> {
  try {
    const data = await mapFetcher([box.west, box.south, box.east, box.north].map((v) => v.toFixed(5)).join(','));
    return (Array.isArray(data?.elements) ? data.elements : []).slice(0, 200_000) as OsmElement[];
  } catch (e) {
    if (depth >= 2 || !(e instanceof UpstreamError) || !/HTTP 400/.test(e.message)) throw e;
  }
  const midLat = (box.south + box.north) / 2;
  const midLng = (box.west + box.east) / 2;
  const tiles: BBox[] = [
    { south: box.south, north: midLat, west: box.west, east: midLng },
    { south: box.south, north: midLat, west: midLng, east: box.east },
    { south: midLat, north: box.north, west: box.west, east: midLng },
    { south: midLat, north: box.north, west: midLng, east: box.east },
  ];
  const seen = new Set<string>();
  const merged: OsmElement[] = [];
  for (const tile of tiles) {
    for (const el of await fetchMapArea(tile, depth + 1)) {
      const key = `${el.type}/${el.id}`;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(el);
      }
    }
  }
  return merged;
}

const PARK_LIKE = /^(leisure:(nature_reserve|park|recreation_ground)|boundary:(protected_area|national_park)|natural:(wood|heath|ridge|peak|volcano)|landuse:(forest|conservation|recreation_ground)|highway:(path|footway|track|bridleway)|route:hiking)$/;
/** Biggest park box we'll fetch (the map service refuses big, dense areas). */
const MAX_PARK_SPAN = 0.05;

/**
 * Finds a park or reservation by name and builds a walking loop through its
 * paths: from the parking lot (or the park's middle) out to the far side and
 * back a different way, with named viewpoints and peaks as places.
 */
export async function importParkByName(query: string, area: BBox, region: string): Promise<Trail | null> {
  if (placeFinder === defaultPlaceFinder && process.env.OFFGRID_PARK_LOOKUP === 'off') return null;
  const words = (query.toLowerCase().match(/[a-z]{4,}/g) ?? [query.toLowerCase()]).filter((w) => !/^(mount|lake|state|park|trail|forest)$/.test(w));
  const pick = (found: unknown) =>
    Array.isArray(found)
      ? found.find(
          (r) => r && PARK_LIKE.test(`${r.category}:${r.type}`) && isSafeText(r.name, 100) && words.every((w) => String(r.name).toLowerCase().includes(w)),
        )
      : undefined;
  // Around the search area first; if there's nothing by that name here, anywhere in
  // the US ("Mount Washington" is in New Hampshire).
  const hit = pick(await placeFinder(query, area, true)) ?? pick(await placeFinder(query, area, false));
  if (!hit) return null;
  const isPeak = hit.category === 'natural' && /^(peak|volcano)$/.test(hit.type);
  const [south, north, west, east] = (hit.boundingbox ?? []).map(Number);
  if (![south, north, west, east].every(Number.isFinite) || north <= south || east <= west) return null;
  // Keep the box small enough for the map service (it refuses >50,000 points).
  const mid = { lat: (south + north) / 2, lng: (west + east) / 2 };
  // A mountain: a box round the summit big enough to reach the trailheads below it.
  const half = isPeak
    ? { lat: 0.045, lng: 0.06 }
    : { lat: Math.min((north - south) / 2 + 0.002, MAX_PARK_SPAN / 2), lng: Math.min((east - west) / 2 + 0.002, MAX_PARK_SPAN / 2) };
  const box = { south: mid.lat - half.lat, north: mid.lat + half.lat, west: mid.lng - half.lng, east: mid.lng + half.lng };
  const elements = await fetchMapArea(box);

  const graph = new PathGraph(elements, () => false);
  const inPark = isPeak
    ? (p: LatLng) => p.lat >= box.south && p.lat <= box.north && p.lng >= box.west && p.lng <= box.east
    : (p: LatLng) => p.lat >= south - 0.001 && p.lat <= north + 0.001 && p.lng >= west - 0.001 && p.lng <= east + 0.001;
  const nodes = new Map<number, LatLng>();
  for (const e of elements) if (e.type === 'node' && typeof e.lat === 'number' && typeof e.lon === 'number') nodes.set(e.id, { lat: e.lat, lng: e.lon });
  const centre = (e: OsmElement): LatLng | null => {
    if (e.type === 'node') return nodes.get(e.id) ?? null;
    const pts = (e.nodes ?? []).map((n) => nodes.get(n)).filter((p): p is LatLng => !!p);
    return pts.length ? { lat: pts.reduce((a, p) => a + p.lat, 0) / pts.length, lng: pts.reduce((a, p) => a + p.lng, 0) / pts.length } : null;
  };
  // Start at a parking lot: the one nearest the park; for a mountain, the nearest
  // that's at least ~1 km below the top (not the summit car park).
  const lots = elements
    .filter((e) => e.tags?.amenity === 'parking')
    .map((e) => ({ at: centre(e), name: isSafeText(e.tags?.name, 60) ? String(e.tags!.name) : null }))
    .filter((l): l is { at: LatLng; name: string | null } => !!l.at && inPark(l.at) && (!isPeak || haversineDistanceMeters(l.at, mid) >= 1000))
    .sort((a, b) => haversineDistanceMeters(a.at, mid) - haversineDistanceMeters(b.at, mid));
  // Real trailheads usually have names ("Pinkham Notch Visitor Center"); unnamed lots
  // near a mountain are often pull-offs on a summit road. Prefer a named one.
  const lot = (isPeak ? lots.find((l) => l.name) : undefined) ?? lots[0];
  let ids: number[] | null;
  if (isPeak) {
    if (!lot) return null;
    const a = graph.nearest(lot.at);
    const top = graph.nearest(mid);
    if (a.id < 0 || top.id < 0 || a.d > 600 || top.d > 400) return null;
    ids = routeThrough(graph, [a.id, top.id, a.id]); // up one way, down another where there is one
  } else {
    ids = parkLoop(graph, lot?.at ?? mid, inPark);
  }
  if (!ids || ids.length < 3) return null;

  const routeLine = simplify(ids.map((id) => graph.nodes.get(id)!), MAX_ROUTE_POINTS);
  const distance = Math.round(pathLength(routeLine));
  const name = String(hit.name).trim();
  const id = `osm-park-${slug(name)}`;
  const along = (p: LatLng) => {
    let best = { d: Infinity, at: 0 };
    let acc = 0;
    routeLine.forEach((q, i) => {
      if (i) acc += haversineDistanceMeters(routeLine[i - 1], q);
      const d = haversineDistanceMeters(p, q);
      if (d < best.d) best = { d, at: acc };
    });
    return best;
  };
  // Named viewpoints, peaks, towers and ponds near the loop become places.
  const sights = elements
    .filter((e) => isSafeText(e.tags?.name, 80) && /^(peak|viewpoint|tower|water|waterfall|attraction|ruins)$/.test(e.tags?.natural ?? e.tags?.tourism ?? e.tags?.man_made ?? e.tags?.historic ?? ''))
    // not radio/TV masts ("WHOM-FM")
    .filter((e) => !/^(communication|broadcast)/.test(e.tags?.['tower:type'] ?? '') && !/\b[KW][A-Z]{2,3}-(FM|TV|AM)\b/.test(String(e.tags?.name)))
    .map((e) => ({ e, at: centre(e) }))
    .filter((x): x is { e: OsmElement; at: LatLng } => !!x.at && along(x.at).d < 150)
    .filter((x, i, all) => all.findIndex((y) => y.e.tags?.name === x.e.tags?.name) === i) // one per name
    .slice(0, 6);
  const waypoints: Waypoint[] = [
    { id: `${id}-trailhead`, trailId: id, name: lot?.name ? `${lot.name} (trailhead)` : `${name} trailhead`, kind: 'trailhead' as Waypoint['kind'], location: routeLine[0], distanceFromStartMeters: 0 },
    ...sights.map(({ e, at }, i) => ({
      id: `${id}-p${i + 1}`,
      trailId: id,
      name: String(e.tags!.name),
      kind: (e.tags?.natural === 'peak' ? 'summit' : e.tags?.tourism === 'viewpoint' || e.tags?.man_made === 'tower' ? 'viewpoint' : 'landmark') as Waypoint['kind'],
      location: at,
      distanceFromStartMeters: Math.round(along(at).at),
    })),
  ].sort((a, b) => a.distanceFromStartMeters - b.distanceFromStartMeters);
  return {
    id,
    name,
    region,
    distanceMeters: distance,
    elevationGainMeters: 0,
    dataSource: 'openstreetmap',
    routeLine,
    waypoints,
    elevationProfile: [],
    version: 1,
  };
}

/** Shared with osmNearbyService: the (test-replaceable) geocoder and Overpass calls. */
export const runGeocoder = (place: string): Promise<unknown> => geocoder(place);
export const runOverpass = (query: string): Promise<{ elements?: unknown }> => fetcher(query);
