import { LatLng } from '@offgrid/shared';
import { haversineDistanceMeters } from '../geo';

/**
 * Walking routes on OpenStreetMap's path network: used by the featured-trail
 * builder (scripts/buildFeaturedTrails.ts) and by live imports of a park
 * ("Rocky Ledges") when the trail-search servers don't have it as a path.
 */

export const pathLength = (pts: LatLng[]) => pts.slice(1).reduce((d, p, i) => d + haversineDistanceMeters(pts[i], p), 0);

// ---- routing on the path network -----------------------------------------------------------

export type OsmElement = { type: string; id: number; lat?: number; lon?: number; nodes?: number[]; members?: { type: string; ref: number }[]; tags?: Record<string, string> };
export const FOOT = new Set(['path', 'footway', 'track', 'bridleway', 'steps', 'pedestrian']);
/** Quiet roads, only to connect a parking lot to the trails: walking them costs 3x. */
export const ROAD = new Set(['service', 'residential', 'unclassified', 'living_street']);

export class PathGraph {
  nodes = new Map<number, LatLng>();
  adj = new Map<number, { to: number; way: number; len: number; prefer: boolean; road: boolean }[]>();
  ways = new Map<number, OsmElement>();

  constructor(elements: OsmElement[], prefer: (w: OsmElement) => boolean) {
    for (const e of elements) if (e.type === 'node' && e.lat !== undefined) this.nodes.set(e.id, { lat: e.lat, lng: e.lon! });
    for (const w of elements) {
      const t = w.tags ?? {};
      const road = ROAD.has(t.highway ?? '');
      if (w.type !== 'way' || !(FOOT.has(t.highway ?? '') || road) || /^(private|no)$/.test(t.access ?? '') || !w.nodes) continue;
      if (!road) this.ways.set(w.id, w); // roads are never listed as side trails
      const pref = prefer(w);
      for (let i = 1; i < w.nodes.length; i++) {
        const a = w.nodes[i - 1], b = w.nodes[i];
        const pa = this.nodes.get(a), pb = this.nodes.get(b);
        if (!pa || !pb) continue;
        const len = haversineDistanceMeters(pa, pb);
        for (const [x, y] of [[a, b], [b, a]]) {
          if (!this.adj.has(x)) this.adj.set(x, []);
          this.adj.get(x)!.push({ to: y, way: w.id, len, prefer: pref, road });
        }
      }
    }
  }

  /** Nodes of the largest connected piece of the network (a lone footpath by a building doesn't count). */
  private main: Set<number> | null = null;
  private mainNetwork(): Set<number> {
    if (this.main) return this.main;
    const seen = new Set<number>();
    let best = new Set<number>();
    for (const start of this.adj.keys()) {
      if (seen.has(start)) continue;
      const comp = new Set<number>([start]);
      const stack = [start];
      seen.add(start);
      while (stack.length) {
        for (const e of this.adj.get(stack.pop()!) ?? []) {
          if (!seen.has(e.to)) {
            seen.add(e.to);
            comp.add(e.to);
            stack.push(e.to);
          }
        }
      }
      if (comp.size > best.size) best = comp;
    }
    return (this.main = best);
  }

  nearest(p: LatLng): { id: number; d: number } {
    let best = { id: -1, d: Infinity };
    for (const id of this.mainNetwork()) {
      const d = haversineDistanceMeters(p, this.nodes.get(id)!);
      if (d < best.d) best = { id, d };
    }
    return best;
  }

  /** Walking distance (metres) from `from` to every reachable node. */
  distancesFrom(from: number): Map<number, number> {
    const dist = new Map<number, number>([[from, 0]]);
    const queue: [number, number][] = [[0, from]];
    while (queue.length) {
      let k = 0;
      for (let i = 1; i < queue.length; i++) if (queue[i][0] < queue[k][0]) k = i;
      const [d, u] = queue.splice(k, 1)[0];
      if (d > (dist.get(u) ?? Infinity)) continue;
      for (const e of this.adj.get(u) ?? []) {
        const nd = d + e.len * (e.road ? 3 : 1);
        if (nd < (dist.get(e.to) ?? Infinity)) {
          dist.set(e.to, nd);
          queue.push([nd, e.to]);
        }
      }
    }
    return dist;
  }

  /** Dijkstra. Preferred paths cost less; edges already walked cost more (so loops don't double back). */
  route(from: number, to: number, used: Set<string>): number[] {
    const dist = new Map<number, number>([[from, 0]]);
    const prev = new Map<number, number>();
    const heap: [number, number][] = [[0, from]];
    const push = (item: [number, number]) => {
      heap.push(item);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= heap[i][0]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = (): [number, number] => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };
    while (heap.length) {
      const [d, u] = pop();
      if (u === to) break;
      if (d > (dist.get(u) ?? Infinity)) continue;
      for (const e of this.adj.get(u) ?? []) {
        const key = u < e.to ? `${u}-${e.to}` : `${e.to}-${u}`;
        const cost = e.len * (e.prefer ? 0.45 : e.road ? 3 : 1) * (used.has(key) ? 4 : 1);
        const nd = d + cost;
        if (nd < (dist.get(e.to) ?? Infinity)) {
          dist.set(e.to, nd);
          prev.set(e.to, u);
          push([nd, e.to]);
        }
      }
    }
    if (!dist.has(to)) throw new Error('no path between two places (are they in the downloaded area?)');
    const path = [to];
    while (path[0] !== from) path.unshift(prev.get(path[0])!);
    return path;
  }
}


/** Joins the legs of a route through `stops` (node ids), preferring new ground over doubling back. */
export function routeThrough(graph: PathGraph, stops: number[]): number[] {
  const used = new Set<string>();
  const nodeIds: number[] = [];
  for (let i = 1; i < stops.length; i++) {
    const leg = graph.route(stops[i - 1], stops[i], used);
    for (let k = 1; k < leg.length; k++) used.add(leg[k - 1] < leg[k] ? `${leg[k - 1]}-${leg[k]}` : `${leg[k]}-${leg[k - 1]}`);
    nodeIds.push(...(nodeIds.length ? leg.slice(1) : leg));
  }
  return nodeIds;
}

/**
 * A loop through a park's paths with no named stops: from the start, out to
 * the farthest point, round by a third point far from both, and back.
 * Only nodes inside `within` (the park's box) are considered.
 */
export function parkLoop(graph: PathGraph, start: LatLng, within: (p: LatLng) => boolean, maxMeters = 9000): number[] | null {
  const a = graph.nearest(start);
  if (a.id < 0 || a.d > 600) return null;
  const fromA = graph.distancesFrom(a.id);
  const inside = [...fromA.keys()].filter((id) => within(graph.nodes.get(id)!) && fromA.get(id)! <= maxMeters / 2);
  if (inside.length < 2) return null;
  const b = inside.reduce((x, y) => (fromA.get(y)! > fromA.get(x)! ? y : x));
  if (fromA.get(b)! < 300) return null; // too small to be a hike
  const fromB = graph.distancesFrom(b);
  const c = inside.reduce((x, y) => (Math.min(fromA.get(y)!, fromB.get(y) ?? 0) > Math.min(fromA.get(x)!, fromB.get(x) ?? 0) ? y : x));
  const stops = c !== a.id && c !== b ? [a.id, b, c, a.id] : [a.id, b, a.id];
  return routeThrough(graph, stops);
}
