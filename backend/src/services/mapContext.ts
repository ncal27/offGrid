import { LatLng, MapContext, Trail } from '@offgrid/shared';
import type { OsmElement } from './pathNetwork';
import { fetchMapArea, stitchWays } from './osmImportService';

/**
 * What's around a trail on the map (ponds and lakes, streams, roads,
 * parking), taken from OpenStreetMap data and simplified to a few dozen
 * points per feature so trip packages stay small.
 */
export type Box = { south: number; west: number; north: number; east: number };

/** The area to draw around a trail: its extent plus a margin, so the map has surroundings. */
export function mapBoxFor(trail: Trail, margin = 0.35): Box {
  const pts = [...trail.routeLine, ...(trail.branches ?? []).flatMap((b) => b.line), ...trail.waypoints.map((w) => w.location)];
  const lats = pts.map((p) => p.lat);
  const lngs = pts.map((p) => p.lng);
  let south = Math.min(...lats), north = Math.max(...lats), west = Math.min(...lngs), east = Math.max(...lngs);
  const dLat = Math.max(0.004, (north - south) * margin);
  const dLng = Math.max(0.005, (east - west) * margin);
  [south, north, west, east] = [south - dLat, north + dLat, west - dLng, east + dLng];
  return { south, west, north, east };
}

const ROAD = /^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|motorway_link|trunk_link|primary_link|secondary_link)$/;
const r5 = (p: LatLng): LatLng => ({ lat: Math.round(p.lat * 1e5) / 1e5, lng: Math.round(p.lng * 1e5) / 1e5 });
function simplify(points: LatLng[], max: number): LatLng[] {
  if (points.length <= max) return points.map(r5);
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => r5(points[Math.round(i * step)]));
}

export function contextFromElements(elements: OsmElement[], box: Box): MapContext {
  const nodes = new Map<number, LatLng>();
  for (const e of elements) if (e.type === 'node' && typeof e.lat === 'number' && typeof e.lon === 'number') nodes.set(e.id, { lat: e.lat, lng: e.lon });
  const ways = new Map<number, OsmElement>();
  for (const e of elements) if (e.type === 'way') ways.set(e.id, e);
  const line = (w: OsmElement) => (w.nodes ?? []).map((n) => nodes.get(n)).filter((p): p is LatLng => !!p);
  const inBox = (pts: LatLng[]) => pts.some((p) => p.lat >= box.south && p.lat <= box.north && p.lng >= box.west && p.lng <= box.east);
  const isWater = (t: Record<string, string> = {}) =>
    t.natural === 'water' || t.landuse === 'reservoir' || t.landuse === 'basin' || t.waterway === 'riverbank';

  const water: LatLng[][] = [];
  const streams: LatLng[][] = [];
  const roads: LatLng[][] = [];
  const parking: LatLng[] = [];
  const usedInRelations = new Set<number>();
  for (const r of elements) {
    if (r.type !== 'relation' || !isWater(r.tags)) continue;
    const outers = (r.members ?? []).filter((m) => m.type === 'way').map((m) => ways.get(m.ref)).filter((w): w is OsmElement => !!w);
    outers.forEach((w) => usedInRelations.add(w.id));
    const ring = stitchWays(outers.map(line).filter((l) => l.length >= 2));
    if (ring.length >= 3 && inBox(ring)) water.push(simplify(ring, 80));
  }
  for (const w of ways.values()) {
    const t = w.tags ?? {};
    const pts = line(w);
    if (pts.length < 2 || !inBox(pts)) continue;
    if (isWater(t) && !usedInRelations.has(w.id) && pts.length >= 3) water.push(simplify(pts, 60));
    else if (/^(stream|river|brook|canal|drain)$/.test(t.waterway ?? '')) streams.push(simplify(pts, 40));
    else if (ROAD.test(t.highway ?? '')) roads.push(simplify(pts, 40));
    else if (t.amenity === 'parking') parking.push(r5({ lat: pts.reduce((a, p) => a + p.lat, 0) / pts.length, lng: pts.reduce((a, p) => a + p.lng, 0) / pts.length }));
  }
  for (const n of elements) if (n.type === 'node' && n.tags?.amenity === 'parking' && nodes.has(n.id) && inBox([nodes.get(n.id)!])) parking.push(r5(nodes.get(n.id)!));
  const bySize = (a: LatLng[], b: LatLng[]) => b.length - a.length;
  return {
    water: water.sort(bySize).slice(0, 40),
    streams: streams.sort(bySize).slice(0, 60),
    roads: roads.sort(bySize).slice(0, 80),
    parking: parking.slice(0, 30),
  };
}

/** Surroundings for a live-imported trail, from the main map service. Never throws. */
export async function mapContextFor(trail: Trail): Promise<MapContext | null> {
  if (process.env.OFFGRID_MAP_CONTEXT === 'off') return null;
  try {
    const box = mapBoxFor(trail);
    return contextFromElements(await fetchMapArea(box), box);
  } catch (e) {
    console.warn(`[OpenStreetMap] map surroundings: ${String((e as Error)?.message ?? e).slice(0, 100)}`);
    return null;
  }
}
