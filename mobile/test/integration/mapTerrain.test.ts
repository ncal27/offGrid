import { TerrainGrid } from '@offgrid/shared';
import { cellShade, contourInterval, contourSegments, gridPoint, profileOf, reliefColor } from '../../src/core';

/**
 * Use case: the trail map shows the land, not just a line: contour lines
 * and relief colours from a saved elevation grid, and the hike's elevation
 * profile. All drawn on the phone from saved data, so it works offline.
 */
// A round hill: 100 m at the edges rising to 200 m in the middle.
const hill = (n = 21): TerrainGrid => ({
  south: 42.0, west: -71.0, north: 42.02, east: -70.98, rows: n, cols: n, source: 'test',
  elevations: Array.from({ length: n * n }, (_, i) => {
    const r = Math.floor(i / n) - (n - 1) / 2;
    const c = (i % n) - (n - 1) / 2;
    return 100 + 100 * Math.max(0, 1 - Math.hypot(r, c) / ((n - 1) / 2));
  }),
});

describe('Use case: contour lines and relief on the trail map', () => {
  it('picks a tidy contour spacing for the height range', () => {
    expect(Math.round(contourInterval(100, 200) * 3.28084)).toBe(25); // 328 ft of relief -> every 25 ft
    expect(Math.round(contourInterval(30, 40) * 3.28084)).toBe(5); // nearly flat
    expect(Math.round(contourInterval(200, 1900) * 3.28084)).toBe(500); // a big mountain
  });

  it('draws closed rings around a hill, each at its own height', () => {
    const g = hill();
    const segs = contourSegments(g, 25);
    const levels = [...new Set(segs.map((s) => s.level))].sort((a, b) => a - b);
    expect(levels).toEqual([125, 150, 175, 200].filter((l) => l < 200));
    // Each ring lies at roughly the right distance from the summit.
    const top = gridPoint(g, 10, 10);
    for (const s of segs.filter((x) => x.level === 150)) {
      // The test hill is round in grid steps (degrees): the 150 m ring sits halfway out, 0.005°.
      const d = Math.hypot(s.a.lat - top.lat, s.a.lng - top.lng);
      expect(d).toBeGreaterThan(0.0045);
      expect(d).toBeLessThan(0.0055);
    }
    // Segments join up end to end: in a closed ring every end is shared by exactly two segments.
    // (125 m: a ring that doesn't pass exactly through grid points, as real decimals never do.)
    const ends = new Map<string, number>();
    for (const s of segs.filter((x) => x.level === 125)) for (const p of [s.a, s.b]) {
      const k = `${p.lat.toFixed(7)},${p.lng.toFixed(7)}`;
      ends.set(k, (ends.get(k) ?? 0) + 1);
    }
    expect([...ends.values()].every((n) => n === 2)).toBe(true);
  });

  it('marks every 5th line as an index contour, and draws nothing on flat ground', () => {
    expect(contourSegments(hill(), 5).some((s) => s.index)).toBe(true);
    const flat: TerrainGrid = { ...hill(), elevations: new Array(441).fill(50) };
    expect(contourSegments(flat)).toEqual([]);
  });

  it('lights slopes facing north-west and shades those facing south-east', () => {
    const g = hill(21);
    expect(cellShade(g, 6, 6)).toBeGreaterThan(cellShade(g, 14, 14)); // NW flank vs SE flank
  });

  it('colours low ground green and high ground brown', () => {
    expect(reliefColor(100, 100, 200)).toBe('rgb(200,226,190)');
    expect(reliefColor(200, 100, 200)).toBe('rgb(196,165,135)');
  });
});

describe('Use case: the elevation profile of the hike', () => {
  it('gives distance along the trail, and the high and low points', () => {
    const p = profileOf([
      { lat: 42, lng: -71, elevationMeters: 60 },
      { lat: 42.009, lng: -71, elevationMeters: 190 },
      { lat: 42.018, lng: -71, elevationMeters: 80 },
    ])!;
    expect(p.min).toBe(60);
    expect(p.max).toBe(190);
    expect(p.length).toBeGreaterThan(1990);
    expect(p.length).toBeLessThan(2010);
    expect(profileOf([])).toBeNull();
  });
});
