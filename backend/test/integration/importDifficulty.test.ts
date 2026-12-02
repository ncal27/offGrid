import request from 'supertest';
import { difficultyFromElevation } from '@offgrid/shared';
import { createApp } from '../../src/app';
import { _resetForTests as resetTrails } from '../../src/services/trailService';
import { _setMapFetcherForTests, _setOverpassFetcherForTests, OverpassWay } from '../../src/services/osmImportService';
import { _setElevationFetcherForTests } from '../../src/services/elevationService';

/**
 * Use case: a trail added live is rated like the featured ones, from its real
 * climb (USGS 10 m elevation), so "easiest" / "hardest" and the badges mean
 * something. The elevation service is a stand-in here.
 */
const way = (id: number, pts: [number, number][]): OverpassWay => ({
  type: 'way',
  id,
  tags: { highway: 'path', name: 'Steep Ridge Trail' },
  geometry: pts.map(([lat, lon]) => ({ lat, lon })),
});
// ~4.4 km straight up a hillside.
const RIDGE = { elements: [way(1, Array.from({ length: 40 }, (_, i) => [42.30 + i * 0.001, -71.30] as [number, number]))] };

describe('Use case: live-added trails get a real difficulty rating', () => {
  const app = createApp({ writeRateLimit: false });
  let sampled: number;
  beforeEach(() => {
    resetTrails();
    sampled = 0;
    _setOverpassFetcherForTests(async () => RIDGE);
  });
  afterAll(() => {
    _setOverpassFetcherForTests(null);
    _setElevationFetcherForTests(null);
  });

  it('measures the climb along the route and rates it with the same formula as the featured trails', async () => {
    // Climbs 200 m steadily along the trail.
    _setElevationFetcherForTests(async (points) => ((sampled += points.length), points.map((_, i) => 60 + (200 * i) / (points.length - 1))));
    const res = await request(app).post('/trails/import').send({ query: 'Steep Ridge' });
    expect(res.status).toBe(201);
    expect(sampled).toBeGreaterThan(10);
    expect(res.body.elevationGainMeters).toBeGreaterThan(180);
    expect(res.body.difficulty).toBe(difficultyFromElevation(res.body.distanceMeters, res.body.elevationGainMeters).difficulty);
    expect(res.body.estimatedMinutes).toBeGreaterThan(60);
    const listed = (await request(app).get('/trails/search')).body.find((t: { id: string }) => t.id === res.body.id);
    expect(listed.difficulty).toBe(res.body.difficulty);
    const pkg = (await request(app).post(`/trails/${res.body.id}/package`).send({})).body;
    expect(pkg.trail.elevationProfile.length).toBeGreaterThan(10);
  });

  it('still adds the trail when the elevation service is down, just unrated', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    _setElevationFetcherForTests(async () => {
      throw new Error('HTTP 503');
    });
    const res = await request(app).post('/trails/import').send({ query: 'Steep Ridge' });
    expect(res.status).toBe(201);
    expect(res.body.difficulty).toBeUndefined();
    expect(res.body.elevationGainMeters).toBe(0);
    warn.mockRestore();
  });

  it('saves the land around it for the map: an elevation grid, ponds, streams and roads', async () => {
    _setElevationFetcherForTests(async (points) => points.map((p) => 100 + (p.lat - 42.3) * 5000)); // rising to the north
    process.env.OFFGRID_MAP_CONTEXT = 'on';
    _setMapFetcherForTests(async () => ({
      elements: [
        { type: 'node', id: 1, lat: 42.31, lon: -71.302 }, { type: 'node', id: 2, lat: 42.312, lon: -71.302 },
        { type: 'node', id: 3, lat: 42.312, lon: -71.304 }, { type: 'node', id: 4, lat: 42.31, lon: -71.304 },
        { type: 'way', id: 10, nodes: [1, 2, 3, 4, 1], tags: { natural: 'water', name: 'Mill Pond' } },
        { type: 'way', id: 11, nodes: [1, 3], tags: { waterway: 'stream' } },
        { type: 'way', id: 12, nodes: [2, 4], tags: { highway: 'residential' } },
        { type: 'way', id: 13, nodes: [1, 2], tags: { highway: 'path' } }, // a footpath isn't a road
        { type: 'node', id: 5, lat: 42.305, lon: -71.3, tags: { amenity: 'parking' } },
      ],
    }));
    try {
      const res = await request(app).post('/trails/import').send({ query: 'Steep Ridge' });
      const { trail } = (await request(app).post(`/trails/${res.body.id}/package`).send({})).body;
      expect(trail.terrain).toMatchObject({ rows: 20, cols: 20 });
      expect(trail.terrain.elevations).toHaveLength(400);
      expect(trail.terrain.north).toBeGreaterThan(42.339); // covers the trail with a margin
      expect(trail.terrain.south).toBeLessThan(42.3);
      expect(trail.context.water).toHaveLength(1);
      expect(trail.context.streams).toHaveLength(1);
      expect(trail.context.roads).toHaveLength(1);
      expect(trail.context.parking).toEqual([{ lat: 42.305, lng: -71.3 }]);
    } finally {
      process.env.OFFGRID_MAP_CONTEXT = 'off';
      _setMapFetcherForTests(null);
    }
  });
});

