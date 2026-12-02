import { ElevationPoint, LatLng, TerrainGrid } from '@offgrid/shared';
import { haversineDistanceMeters } from '../geo';

/**
 * Real climb along a trail from the USGS 10 m terrain model (3DEP/NED), via
 * OpenTopoData (free, no key, up to 100 points per request). Used to rate
 * live-added trails easy/moderate/hard like the featured ones. Never throws:
 * if the service is down the trail is simply unrated.
 */
export const ELEVATION_URL = process.env.OFFGRID_ELEVATION_URL ?? 'https://api.opentopodata.org/v1/ned10m';
const MAX_SAMPLES = 200; // two requests at most
const SPACING_METERS = 40;
const TIMEOUT_MS = 10_000;

/** Elevations (m) for the points, in order. Replaceable in tests. */
export type ElevationFetcher = (points: LatLng[]) => Promise<number[]>;
const defaultFetcher: ElevationFetcher = async (points) => {
  const out: number[] = [];
  for (let k = 0; k < points.length; k += 100) {
    if (k) await new Promise((r) => setTimeout(r, 1050)); // the free service allows about 1 request per second
    const batch = points.slice(k, k + 100);
    const res = await fetch(`${ELEVATION_URL}?locations=${batch.map((p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`).join('|')}`, {
      headers: { 'User-Agent': 'OffGrid-student-project/1.0' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { results?: { elevation?: unknown }[] };
    out.push(...(body.results ?? []).map((r) => Number(r.elevation)));
  }
  return out;
};
let fetcher: ElevationFetcher = defaultFetcher;
/** Test-only: replace the elevation service. */
export function _setElevationFetcherForTests(f: ElevationFetcher | null): void {
  fetcher = f ?? defaultFetcher;
}

/** Evenly spaced points along a line. */
function sample(line: LatLng[]): LatLng[] {
  const cum = [0];
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + haversineDistanceMeters(line[i - 1], line[i]));
  const total = cum[cum.length - 1];
  const n = Math.min(MAX_SAMPLES, Math.max(10, Math.round(total / SPACING_METERS)));
  return Array.from({ length: n }, (_, k) => {
    const d = (total * k) / (n - 1);
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const t = cum[i] === cum[i - 1] ? 0 : (d - cum[i - 1]) / (cum[i] - cum[i - 1]);
    return { lat: line[i - 1].lat + t * (line[i].lat - line[i - 1].lat), lng: line[i - 1].lng + t * (line[i].lng - line[i - 1].lng) };
  });
}

/** Metres climbed, ignoring terrain-model noise (3-sample smoothing, 3 m dead band). */
export function climbMeters(elevations: number[]): number {
  const smooth = elevations.map((_, i) => {
    const w = elevations.slice(Math.max(0, i - 1), i + 2);
    return w.reduce((a, b) => a + b, 0) / w.length;
  });
  let gain = 0;
  let base = smooth[0] ?? 0;
  for (const e of smooth) {
    if (e > base + 3) {
      gain += e - base;
      base = e;
    } else if (e < base) base = e;
  }
  return Math.round(gain);
}

export async function elevationAlong(line: LatLng[]): Promise<{ gainMeters: number; profile: ElevationPoint[] } | null> {
  if (process.env.OFFGRID_ELEVATION === 'off' && fetcher === defaultFetcher) return null;
  if (line.length < 2) return null;
  try {
    const points = sample(line);
    const elev = await fetcher(points);
    if (elev.length !== points.length || elev.some((e) => !Number.isFinite(e) || e < -100 || e > 9000)) throw new Error('unexpected answer');
    return {
      gainMeters: climbMeters(elev),
      profile: points.map((p, i) => ({ lat: Math.round(p.lat * 1e6) / 1e6, lng: Math.round(p.lng * 1e6) / 1e6, elevationMeters: Math.round(elev[i]) })),
    };
  } catch (e) {
    console.warn(`[Elevation] ${String((e as Error)?.message ?? e).slice(0, 100)}`);
    return null;
  }
}

/**
 * Elevations on a rows × cols grid over a box (for contour lines and relief
 * shading on the map). Null if the service doesn't answer (the map just has no relief).
 */
export async function elevationGrid(
  box: { south: number; west: number; north: number; east: number },
  rows = 20,
  cols = 20,
): Promise<TerrainGrid | null> {
  if (process.env.OFFGRID_ELEVATION === 'off' && fetcher === defaultFetcher) return null;
  const points: LatLng[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      points.push({ lat: box.north - (r * (box.north - box.south)) / (rows - 1), lng: box.west + (c * (box.east - box.west)) / (cols - 1) });
    }
  }
  try {
    const elev = await fetcher(points);
    if (elev.length !== points.length || elev.some((e) => !Number.isFinite(e) || e < -100 || e > 9000)) throw new Error('unexpected answer');
    const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
    return { south: r6(box.south), west: r6(box.west), north: r6(box.north), east: r6(box.east), rows, cols, elevations: elev.map((e) => Math.round(e * 10) / 10), source: 'USGS 3DEP 10 m via OpenTopoData' };
  } catch (e) {
    console.warn(`[Elevation] grid: ${String((e as Error)?.message ?? e).slice(0, 100)}`);
    return null;
  }
}
