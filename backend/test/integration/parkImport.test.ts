import request from 'supertest';
import { createApp } from '../../src/app';
import { _resetForTests as resetTrails } from '../../src/services/trailService';
import { _setMapFetcherForTests, _setOverpassFetcherForTests, _setParkTimingForTests, _setPlaceFinderForTests, UpstreamError } from '../../src/services/osmImportService';
import { haversineDistanceMeters } from '../../src/geo';

/**
 * Use case: in the live demo someone shouts "Rocky Ledges!", a park rather
 * than a trail name, or OpenStreetMap's busy trail-search servers don't
 * answer. OffGrid finds the park with OpenStreetMap's place search
 * (Nominatim), gets the paths inside it from OpenStreetMap's main map
 * service, and builds a loop through them. Both services are stand-ins here.
 */
const PARK = { south: 42.31, north: 42.318, west: -71.31, east: -71.298 };
let nodeId = 1;
const node = (lat: number, lon: number, tags?: Record<string, string>) => ({ type: 'node', id: nodeId++, lat, lon, ...(tags ? { tags } : {}) });
// A ring of woodland paths (~2.2 km) with a cross path, a parking lot and a named viewpoint.
function parkMap() {
  nodeId = 1;
  const ring = Array.from({ length: 24 }, (_, i) => {
    const a = (i / 24) * 2 * Math.PI;
    return node(42.314 + 0.0032 * Math.sin(a), -71.304 + 0.0045 * Math.cos(a));
  });
  const parking = node(42.3108, -71.304, { amenity: 'parking' });
  const view = node(42.3172, -71.304, { tourism: 'viewpoint', name: 'Ledge Overlook' });
  const ids = ring.map((n) => n.id);
  return {
    elements: [
      ...ring,
      parking,
      view,
      { type: 'way', id: 900, nodes: [...ids, ids[0]], tags: { highway: 'path', name: 'Ledges Loop' } },
      { type: 'way', id: 901, nodes: [ids[0], ids[12]], tags: { highway: 'path' } },
    ],
  };
}
const ROCKY_LEDGES = [{ name: 'Rocky Ledges', category: 'leisure', type: 'nature_reserve', osm_id: 29834834, boundingbox: [String(PARK.south), String(PARK.north), String(PARK.west), String(PARK.east)] }];

describe('Use case: add a park by name, even when the trail-search servers are busy', () => {
  const app = createApp({ writeRateLimit: false });
  let mapCalls: string[];
  beforeEach(() => {
    resetTrails();
    mapCalls = [];
    _setPlaceFinderForTests(async (q) => (/rocky ledges/i.test(q) ? ROCKY_LEDGES : []));
    _setMapFetcherForTests(async (bbox) => (mapCalls.push(bbox), parkMap()));
  });
  afterAll(() => {
    _setOverpassFetcherForTests(null);
    _setPlaceFinderForTests(null);
    _setMapFetcherForTests(null);
  });

  const expectParkLoop = async (res: request.Response) => {
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ id: 'osm-park-rocky-ledges', name: 'Rocky Ledges', dataSource: 'openstreetmap' });
    expect(res.body.distanceMeters).toBeGreaterThan(1000);
    const pkg = (await request(app).post(`/trails/${res.body.id}/package`).send({})).body;
    const route = pkg.trail.routeLine;
    expect(haversineDistanceMeters(route[0], route[route.length - 1])).toBeLessThan(20); // a loop
    const names = pkg.trail.waypoints.map((w: { name: string }) => w.name);
    expect(names[0]).toMatch(/trailhead/i);
    expect(names).toContain('Ledge Overlook');
    expect(mapCalls).toHaveLength(1);
    expect(mapCalls[0]).toBe('-71.31200,42.30800,-71.29600,42.32000'); // just the park (plus a small margin), not the whole area
  };

  it('builds a loop through the park when the trail search finds no path by that name', async () => {
    _setOverpassFetcherForTests(async () => ({ elements: [] }));
    await expectParkLoop(await request(app).post('/trails/import').send({ query: 'Rocky Ledges' }));
  });

  it("works when every trail-search server is down (OffGrid doesn't depend on them)", async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    _setOverpassFetcherForTests(async () => {
      throw new UpstreamError('overpass-api.de: HTTP 502 (server error); maps.mail.ru: timed out');
    });
    await expectParkLoop(await request(app).post('/trails/import').send({ query: 'Rocky Ledges' }));
    warn.mockRestore();
  });

  it("doesn't wait for slow trail-search servers: the park route starts after a few seconds", async () => {
    _setParkTimingForTests(50, 100); // (3 s and 5 s in real use)
    _setOverpassFetcherForTests(() => new Promise(() => {})); // never answers
    const started = Date.now();
    await expectParkLoop(await request(app).post('/trails/import').send({ query: 'Rocky Ledges' }));
    expect(Date.now() - started).toBeLessThan(2000);
    _setParkTimingForTests(null, null);
  });

  it('prefers the trail search\'s answer when it arrives in time (a named path, stitched from all its pieces)', async () => {
    _setParkTimingForTests(0, 2000);
    _setOverpassFetcherForTests(async () => {
      await new Promise((r) => setTimeout(r, 100));
      return {
        elements: [{ type: 'way', id: 1, tags: { highway: 'path', name: 'Rocky Ledges Trail' }, geometry: [{ lat: 42.31, lon: -71.3 }, { lat: 42.312, lon: -71.3 }, { lat: 42.314, lon: -71.3 }] }],
      };
    });
    const res = await request(app).post('/trails/import').send({ query: 'Rocky Ledges' });
    expect(res.body.id).toBe('osm-rocky-ledges-trail');
    _setParkTimingForTests(null, null);
  });

  it('still says what went wrong when neither the search nor the park lookup finds anything', async () => {
    _setOverpassFetcherForTests(async () => {
      throw new UpstreamError('overpass-api.de: HTTP 502 (server error)');
    });
    const res = await request(app).post('/trails/import').send({ query: 'Nowhere Woods' });
    expect(res.status).toBe(502);
    expect(res.body.detail).toContain('overpass-api.de: HTTP 502');
    _setOverpassFetcherForTests(async () => ({ elements: [] }));
    expect((await request(app).post('/trails/import').send({ query: 'Nowhere Woods' })).body.error).toBe('trail_not_found_in_openstreetmap');
  });
});
