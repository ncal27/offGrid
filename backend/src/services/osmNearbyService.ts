import { isSafeText, pinnedTrailFor, isValidLatLng, LatLng, NearbyTrail, nearestTown, resolvePlace, sanitizeFilter, TrailDifficulty, TrailFilter, withinLimits } from '@offgrid/shared';
import { haversineDistanceMeters } from '../geo';
import { GEOCODER_URL, isSidewalk, runGeocoder, runOverpass, sanitizeNear, stitchWays, upstreamDetail } from './osmImportService';
import { featuredTrails } from './trailService';

/**
 * "Hiking places near <town>": named trails within a radius, with length,
 * distance from the town, ESTIMATED difficulty and estimated time.
 *
 * Difficulty is an estimate: OpenStreetMap paths have no elevation, so it's
 * length-based, nudged up by OSM's own difficulty tags where mappers added
 * them (sac_scale, rocky/scree surfaces, steps, hard-to-see trail).
 * Time assumes ~2 mph (3.2 km/h), slower for harder trails.
 */

export const DEFAULT_RADIUS_MILES = 5;
/** Featured trails are found up to this far ("near Wellesley within 40 miles" reaches Wachusett)… */
export const MAX_RADIUS_MILES = 50;
/** …but the live OpenStreetMap search is capped here, to keep it light on their servers. */
export const MAX_LIVE_RADIUS_MILES = 15;
const METERS_PER_MILE = 1609.344;
const MIN_TRAIL_METERS = 400; // ignore short connectors
const MAX_RESULTS = 25;
const MAX_ELEMENTS = 4000;

interface Way {
  type: string;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
}

const SAC_BONUS: Record<string, number> = {
  hiking: 0,
  mountain_hiking: 0.8,
  demanding_mountain_hiking: 1.5,
  alpine_hiking: 2,
  demanding_alpine_hiking: 2.5,
  difficult_alpine_hiking: 3,
};

export function estimateDifficulty(lengthMeters: number, tags: Record<string, string>[]): { score: number; difficulty: TrailDifficulty } {
  let score = Math.min(2.4, lengthMeters / 1000 / 3.5); // ~3.5 km per point of difficulty from length alone
  const has = (key: string, re: RegExp) => tags.some((t) => re.test(t[key] ?? ''));
  score += Math.max(0, ...tags.map((t) => SAC_BONUS[t.sac_scale] ?? 0));
  if (has('surface', /^(rock|scree|stone)$/)) score += 0.4;
  if (has('highway', /^steps$/)) score += 0.3;
  if (has('trail_visibility', /^(bad|horrible|no)$/)) score += 0.3;
  score = Math.round(Math.min(3, score) * 100) / 100;
  return { score, difficulty: score < 1 ? 'easy' : score < 2 ? 'moderate' : 'hard' };
}

export const estimateMinutes = (lengthMeters: number, score: number) =>
  Math.round((lengthMeters / 1000 / 3.2) * 60 * (1 + 0.15 * score));

/** Town centre from a geocoder answer (validated: it's untrusted). */
function centreFromGeocode(result: unknown): LatLng | null {
  const first = Array.isArray(result) ? result[0] : null;
  if (!first) return null;
  const p = { lat: Number(first.lat), lng: Number(first.lon) };
  if (isValidLatLng(p)) return p;
  const bb = Array.isArray(first.boundingbox) ? first.boundingbox.map(Number) : [];
  const mid = { lat: (bb[0] + bb[1]) / 2, lng: (bb[2] + bb[3]) / 2 };
  return bb.length === 4 && isValidLatLng(mid) ? mid : null;
}

export function trailsFromOverpass(response: { elements?: unknown }, centre: LatLng, radiusMeters: number, filter?: TrailFilter): NearbyTrail[] {
  if (!Array.isArray(response.elements)) return [];
  const byName = new Map<string, { pieces: LatLng[][]; tags: Record<string, string>[] }>();
  for (const w of (response.elements as Way[]).slice(0, MAX_ELEMENTS)) {
    const name = w?.tags?.name;
    if (w?.type !== 'way' || !isSafeText(name, 100) || !Array.isArray(w.geometry) || isSidewalk(w.tags)) continue;
    if (/^(?:(?:the|trail|trails|path|paths|loop|walk|connector|spur|footpath)\s*)+$/i.test(name.trim())) continue; // "Trail": not a name
    const pts = w.geometry.map((g) => ({ lat: Number(g?.lat), lng: Number(g?.lon) })).filter((p) => isValidLatLng(p));
    if (pts.length < 2) continue;
    const entry = byName.get(name.trim()) ?? { pieces: [], tags: [] };
    entry.pieces.push(pts);
    entry.tags.push(w.tags ?? {});
    byName.set(name.trim(), entry);
  }
  const results: NearbyTrail[] = [];
  for (const [name, { pieces, tags }] of byName) {
    const line = stitchWays(pieces);
    const length = line.slice(1).reduce((d, p, i) => d + haversineDistanceMeters(line[i], p), 0);
    if (length < MIN_TRAIL_METERS) continue;
    const away = Math.min(...line.map((p) => haversineDistanceMeters(centre, p)));
    if (away > radiusMeters * 1.1) continue; // allow for the search's own rounding
    const { score, difficulty } = estimateDifficulty(length, tags);
    if (!withinLimits(length, difficulty, filter)) continue; // limits first, then trim to 25 (BUG-038)
    results.push({
      name,
      lengthMeters: Math.round(length),
      distanceFromCenterMeters: Math.round(away),
      difficulty,
      difficultyScore: score,
      estimatedMinutes: estimateMinutes(length, score),
      center: line[Math.floor(line.length / 2)],
    });
  }
  return results.sort((a, b) => b.lengthMeters - a.lengthMeters).slice(0, MAX_RESULTS);
}

/**
 * OffGrid's featured trails within the radius, rated from real elevation.
 * Their 0–200 rating is divided by 50 so it sorts on the same scale as the
 * length-based estimate (below 1 easy, below 2 moderate, 2+ hard on both).
 */
export function featuredNearby(centre: LatLng, radiusMeters: number): NearbyTrail[] {
  const out: NearbyTrail[] = [];
  for (const t of featuredTrails()) {
    const away = Math.min(...t.routeLine.map((p) => haversineDistanceMeters(centre, p)));
    if (away > radiusMeters || !t.difficulty) continue;
    out.push({
      name: t.name,
      lengthMeters: t.distanceMeters,
      distanceFromCenterMeters: Math.round(away),
      difficulty: t.difficulty,
      difficultyScore: Math.round(Math.min(3, (t.difficultyScore ?? 0) / 50) * 100) / 100,
      estimatedMinutes: t.estimatedMinutes ?? estimateMinutes(t.distanceMeters, 1),
      center: t.routeLine[0],
      trailId: t.id,
      elevationRated: true,
    });
  }
  return out;
}

/** Drops live results that are pieces of a featured trail (e.g. "Skyline Trail" segments in the Fells). */
function withoutDuplicates(live: NearbyTrail[], featured: NearbyTrail[]): NearbyTrail[] {
  return live.filter(
    (l) =>
      !featured.some(
        (f) => f.name.toLowerCase().includes(l.name.toLowerCase()) && haversineDistanceMeters(l.center, f.center) < 8000,
      ),
  );
}

// ---- When the trail search is down: parks and reservations from the place lookup ----------

export type ParkSearch = (query: string, box: { south: number; north: number; west: number; east: number }) => Promise<unknown>;
const defaultParkSearch: ParkSearch = async (q, box) => {
  const params = new URLSearchParams({
    q, format: 'jsonv2', limit: '20', countrycodes: 'us', bounded: '1',
    viewbox: `${box.west},${box.north},${box.east},${box.south}`,
  });
  const res = await fetch(`${GEOCODER_URL}?${params}`, { headers: { 'User-Agent': 'OffGrid-student-project/1.0' }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};
let parkSearch: ParkSearch = defaultParkSearch;
/** Test-only: replace the park lookup. */
export function _setParkSearchForTests(f: ParkSearch | null): void {
  parkSearch = f ?? defaultParkSearch;
}
const PARK_QUERIES = ['state forest', 'state park', 'reservation', 'nature reserve', 'conservation area', 'wildlife sanctuary'];
const PARK_TYPES = /^(leisure:(nature_reserve|park)|boundary:(protected_area|national_park)|landuse:(forest|conservation))$/;
/** Wait between place-lookup requests (its usage policy: about 1 per second). */
const PARK_SEARCH_GAP_MS = Number(process.env.OFFGRID_PARK_SEARCH_GAP_MS ?? 1100);
/** Pause before asking the trail-search servers a second time. */
const OVERPASS_RETRY_MS = Number(process.env.OFFGRID_OVERPASS_RETRY_MS ?? 3000);
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Parks, state forests and reservations around `centre`, for when the trail
 * search is down. Length/time/difficulty are rough guesses from the park's
 * size; picking one maps a real loop through it (osmImportService park route).
 */
export async function parksNear(centre: LatLng, radiusMeters: number): Promise<NearbyTrail[]> {
  if (parkSearch === defaultParkSearch && process.env.OFFGRID_PARK_LOOKUP === 'off') return [];
  const dLat = radiusMeters / 111_320;
  const dLng = dLat / Math.cos((centre.lat * Math.PI) / 180);
  const box = { south: centre.lat - dLat, north: centre.lat + dLat, west: centre.lng - dLng, east: centre.lng + dLng };
  const seen = new Set<string>();
  const out: NearbyTrail[] = [];
  for (const [i, q] of PARK_QUERIES.entries()) {
    if (i && parkSearch === defaultParkSearch) await pause(PARK_SEARCH_GAP_MS);
    let found: unknown;
    try {
      found = await parkSearch(q, box);
    } catch {
      continue;
    }
    for (const r of Array.isArray(found) ? (found as any[]) : []) {
      const name = typeof r?.name === 'string' ? r.name.trim() : '';
      if (!isSafeText(name, 100) || !PARK_TYPES.test(`${r.category}:${r.type}`) || seen.has(name.toLowerCase())) continue;
      const at = { lat: Number(r.lat), lng: Number(r.lon) };
      if (!isValidLatLng(at)) continue;
      const away = haversineDistanceMeters(centre, at);
      if (away > radiusMeters) continue;
      seen.add(name.toLowerCase());
      const bb = (r.boundingbox ?? []).map(Number);
      const span = bb.length === 4 && bb.every(Number.isFinite) ? haversineDistanceMeters({ lat: bb[0], lng: bb[2] }, { lat: bb[1], lng: bb[3] }) : 3000;
      const length = Math.round(Math.min(12_000, Math.max(1500, span * 0.8))); // a loop roughly across the park
      const { score, difficulty } = estimateDifficulty(length, []);
      out.push({ name, kind: 'park', lengthMeters: length, distanceFromCenterMeters: Math.round(away), difficulty, difficultyScore: score, estimatedMinutes: estimateMinutes(length, score), center: at });
    }
  }
  return out.slice(0, 25);
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Place text that names a region rather than a town (when it isn't in OffGrid's own list). */
const REGIONAL = /\b(western|eastern|northern|southern|central|upstate|downstate|region|county|valley|coast|shore|mountains|lakes|islands|state)\b/i;

export type NearbyResult =
  | { ok: true; near: string; radiusMiles: number; results: NearbyTrail[]; notice?: string; vague: boolean }
  | { ok: false; reason: 'invalid_near' | 'invalid_radius' | 'place_not_found' | 'upstream_error'; detail?: string };

export async function findNearbyTrails(rawNear: unknown, rawRadius: unknown, rawFilter?: unknown): Promise<NearbyResult> {
  const filter = sanitizeFilter(rawFilter);
  let near = sanitizeNear(rawNear);
  if (!near) return { ok: false, reason: 'invalid_near' };
  const radiusMiles = rawRadius === undefined || rawRadius === null ? DEFAULT_RADIUS_MILES : Number(rawRadius);
  if (!Number.isFinite(radiusMiles) || radiusMiles < 0.5 || radiusMiles > MAX_RADIUS_MILES) return { ok: false, reason: 'invalid_radius' };
  // Towns and hiking areas in New England / New York are known without a lookup.
  const known = resolvePlace(near);
  let centre: LatLng | null = known ? { lat: known.lat, lng: known.lng } : null;
  if (known) near = known.label;
  if (!centre) {
    try {
      centre = centreFromGeocode(await runGeocoder(near));
    } catch (e) {
      return { ok: false, reason: 'upstream_error', detail: upstreamDetail(e) };
    }
  }
  if (!centre) return { ok: false, reason: 'place_not_found' };
  // A big region ("Western New York"): results show each trail's town, not a distance from its middle.
  const vague = known ? !!known.vague : REGIONAL.test(near);
  const withTowns = (list: NearbyTrail[]) =>
    list.map((t) => {
      const town = nearestTown(t.center.lat, t.center.lng);
      return town ? { ...t, town: town.label } : t;
    });
  const radiusMeters = Math.round(radiusMiles * METERS_PER_MILE);
  const liveRadius = Math.round(Math.min(radiusMiles, MAX_LIVE_RADIUS_MILES) * METERS_PER_MILE);
  let featured = featuredNearby(centre, radiusMeters).filter((t) => withinLimits(t.lengthMeters, t.difficulty, filter));
  // A trail pinned to this place (Hemlock Gorge near Babson College) always comes first, whatever the limits.
  const pin = pinnedTrailFor(near);
  const pinned = pin ? featuredNearby(centre, Number.POSITIVE_INFINITY).find((t) => t.trailId === pin) : undefined;
  if (pinned) featured = [pinned, ...featured.filter((t) => t.trailId !== pin)];
  const query =
    `[out:json][timeout:25];way["highway"~"^(path|footway|track|bridleway|steps)$"]["footway"!="sidewalk"]["name"]` +
    `(around:${liveRadius},${centre.lat.toFixed(5)},${centre.lng.toFixed(5)});out geom;`;
  let response: { elements?: unknown };
  const started = Date.now();
  try {
    try {
      response = await runOverpass(query);
    } catch (first) {
      // Every server failed quickly (a busy spell): one more try a few seconds later.
      if (Date.now() - started > 20_000) throw first;
      await pause(OVERPASS_RETRY_MS);
      response = await runOverpass(query);
    }
  } catch (e) {
    // Trail search down: OffGrid's featured trails, plus parks and reservations from the place lookup.
    const parks = (await parksNear(centre, radiusMeters)).filter((t) => withinLimits(t.lengthMeters, t.difficulty, filter));
    if (parks.length) {
      return {
        ok: true, near, radiusMiles, vague, results: withTowns([...featured, ...parks]),
        notice: `The trail search is busy right now (${upstreamDetail(e)}), so here are parks and reservations near ${near}. Pick one and I'll map a loop through it and rate it.`,
      };
    }
    if (featured.length) {
      return { ok: true, near, radiusMiles, vague, results: withTowns(featured), notice: `OpenStreetMap didn't answer (${upstreamDetail(e)}), so these are OffGrid's featured trails only.` };
    }
    return { ok: false, reason: 'upstream_error', detail: upstreamDetail(e) };
  }
  const live = withoutDuplicates(trailsFromOverpass(response ?? {}, centre, liveRadius, filter), featured);
  return {
    ok: true,
    near,
    radiusMiles,
    vague,
    results: withTowns([...featured, ...live]),
    ...(radiusMiles > MAX_LIVE_RADIUS_MILES ? { notice: `Featured trails up to ${radiusMiles} miles; other OpenStreetMap trails up to ${MAX_LIVE_RADIUS_MILES} miles.` } : {}),
  };
}
