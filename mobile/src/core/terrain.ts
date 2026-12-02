import { ElevationPoint, LatLng, TerrainGrid } from '@offgrid/shared';
import { haversineDistanceMeters } from './geo';

/**
 * Turning a saved elevation grid into map relief: contour lines (marching
 * squares), colour bands from low to high, and the trail's elevation profile.
 * Pure functions, so the map can be drawn offline and tested.
 */

const FT = 3.28084;

/** Latitude/longitude of grid point (row, col). Row 0 is the north edge. */
export function gridPoint(g: TerrainGrid, row: number, col: number): LatLng {
  return {
    lat: g.north - (row * (g.north - g.south)) / (g.rows - 1),
    lng: g.west + (col * (g.east - g.west)) / (g.cols - 1),
  };
}

export function gridRange(g: TerrainGrid): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const e of g.elevations) {
    if (!Number.isFinite(e)) continue;
    if (e < min) min = e;
    if (e > max) max = e;
  }
  return { min, max };
}

/** A tidy contour spacing (in metres) giving roughly 6–14 lines: 10, 20, 25, 50, 100, 200… ft. */
export function contourInterval(min: number, max: number): number {
  const rangeFt = Math.max(1, (max - min) * FT);
  const steps = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
  const ft = steps.find((s) => rangeFt / s <= 14) ?? 1000;
  return ft / FT;
}

export interface ContourSegment {
  a: LatLng;
  b: LatLng;
  /** Contour elevation, metres. */
  level: number;
  /** Every 5th line is drawn bolder ("index contour"), as on topo maps. */
  index: boolean;
}

/**
 * Contour lines through the grid (marching squares): short segments, each at
 * one elevation level, ready to draw.
 */
export function contourSegments(g: TerrainGrid, interval = contourInterval(gridRange(g).min, gridRange(g).max)): ContourSegment[] {
  const { min, max } = gridRange(g);
  if (!Number.isFinite(min) || max - min < interval / 2 || g.rows < 2 || g.cols < 2) return [];
  const z = (r: number, c: number) => g.elevations[r * g.cols + c];
  const at = (r1: number, c1: number, r2: number, c2: number, level: number): LatLng => {
    const z1 = z(r1, c1);
    const z2 = z(r2, c2);
    const t = z1 === z2 ? 0.5 : (level - z1) / (z2 - z1);
    const p1 = gridPoint(g, r1, c1);
    const p2 = gridPoint(g, r2, c2);
    return { lat: p1.lat + t * (p2.lat - p1.lat), lng: p1.lng + t * (p2.lng - p1.lng) };
  };
  const out: ContourSegment[] = [];
  const first = Math.ceil(min / interval) * interval;
  for (let level = first; level < max; level += interval) { // none at the very top (a ring of zero size)
    const index = Math.round(level / interval) % 5 === 0;
    for (let r = 0; r < g.rows - 1; r++) {
      for (let c = 0; c < g.cols - 1; c++) {
        const tl = z(r, c), tr = z(r, c + 1), br = z(r + 1, c + 1), bl = z(r + 1, c);
        if (![tl, tr, br, bl].every(Number.isFinite)) continue;
        const code = (tl >= level ? 8 : 0) | (tr >= level ? 4 : 0) | (br >= level ? 2 : 0) | (bl >= level ? 1 : 0);
        if (code === 0 || code === 15) continue;
        const top = () => at(r, c, r, c + 1, level);
        const right = () => at(r, c + 1, r + 1, c + 1, level);
        const bottom = () => at(r + 1, c, r + 1, c + 1, level);
        const left = () => at(r, c, r + 1, c, level);
        const seg = (a: LatLng, b: LatLng) => out.push({ a, b, level, index });
        switch (code) {
          case 1: case 14: seg(left(), bottom()); break;
          case 2: case 13: seg(bottom(), right()); break;
          case 3: case 12: seg(left(), right()); break;
          case 4: case 11: seg(top(), right()); break;
          case 6: case 9: seg(top(), bottom()); break;
          case 7: case 8: seg(left(), top()); break;
          case 5: seg(left(), top()); seg(bottom(), right()); break; // saddle
          case 10: seg(top(), right()); seg(left(), bottom()); break; // saddle
        }
      }
    }
  }
  return out;
}

/** Topo-map colour for an elevation: greens low, through tan, to brown high. */
export function reliefColor(e: number, min: number, max: number): string {
  const t = max > min ? Math.min(1, Math.max(0, (e - min) / (max - min))) : 0;
  const stops: [number, [number, number, number]][] = [
    [0, [200, 226, 190]],
    [0.35, [222, 231, 186]],
    [0.65, [233, 216, 172]],
    [0.85, [214, 186, 150]],
    [1, [196, 165, 135]],
  ];
  let i = 1;
  while (i < stops.length - 1 && stops[i][0] < t) i++;
  const [t0, c0] = stops[i - 1];
  const [t1, c1] = stops[i];
  const k = t1 === t0 ? 0 : (t - t0) / (t1 - t0);
  const rgb = c0.map((v, j) => Math.round(v + k * (c1[j] - v)));
  return `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
}

/**
 * Hill-shading for a grid cell, 0 (in shadow) to 1 (facing the light), lit from
 * the north-west like a printed topo map, so slopes read as 3-D.
 */
export function cellShade(g: TerrainGrid, r: number, c: number): number {
  const z = (rr: number, cc: number) => g.elevations[Math.min(g.rows - 1, Math.max(0, rr)) * g.cols + Math.min(g.cols - 1, Math.max(0, cc))];
  const cellM = Math.max(1, ((g.north - g.south) / (g.rows - 1)) * 111_320);
  const dzdx = (z(r, c + 1) - z(r, c - 1)) / (2 * cellM); // east
  const dzdy = (z(r - 1, c) - z(r + 1, c)) / (2 * cellM); // north
  const exaggerate = 3;
  const nx = -dzdx * exaggerate, ny = -dzdy * exaggerate, nz = 1;
  const len = Math.hypot(nx, ny, nz);
  const light = [-0.5, 0.5, 0.707]; // from the north-west, 45° up
  return Math.max(0, Math.min(1, (nx * light[0] + ny * light[1] + nz * light[2]) / len));
}

/** reliefColor, darkened on slopes facing away from the light. */
export function shadedReliefColor(e: number, min: number, max: number, shade: number): string {
  const [r, g, b] = reliefColor(e, min, max).match(/\d+/g)!.map(Number);
  const k = 0.72 + 0.4 * shade;
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

export interface ProfilePoint {
  /** Metres from the start along the trail. */
  d: number;
  /** Elevation, metres. */
  e: number;
}

/** The trail's elevation profile with distances, plus its high and low points. */
export function profileOf(points: ElevationPoint[]): { points: ProfilePoint[]; min: number; max: number; length: number } | null {
  if (!points || points.length < 2) return null;
  const out: ProfilePoint[] = [{ d: 0, e: points[0].elevationMeters }];
  for (let i = 1; i < points.length; i++) {
    out.push({ d: out[i - 1].d + haversineDistanceMeters(points[i - 1], points[i]), e: points[i].elevationMeters });
  }
  const es = out.map((p) => p.e);
  return { points: out, min: Math.min(...es), max: Math.max(...es), length: out[out.length - 1].d };
}
