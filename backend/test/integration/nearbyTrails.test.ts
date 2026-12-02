import request from 'supertest';
import { createApp } from '../../src/app';
import { _setGeocoderForTests, _setOverpassFetcherForTests, makeOverpassFetcher, UpstreamError } from '../../src/services/osmImportService';
import { _setParkSearchForTests, estimateDifficulty, estimateMinutes, MAX_RADIUS_MILES } from '../../src/services/osmNearbyService';

/**
 * Use case: "I'm looking for a hiking place near Needham." The API finds named
 * trails within the radius and returns each one's length, distance from town,
 * estimated difficulty and time, so the app can rank them.
 */
const NEEDHAM = { lat: 42.2809, lng: -71.2378 };
// A straight-ish line of `km` kilometres heading north-east from a start point.
const line = (lat: number, lng: number, km: number) =>
  Array.from({ length: 21 }, (_, i) => ({ lat: lat + (km / 111) * (i / 20) * 0.7, lon: lng + (km / 82) * (i / 20) * 0.7 }));
const way = (name: string, geometry: { lat: number; lon: number }[], tags: Record<string, string> = {}) => ({
  type: 'way',
  tags: { highway: 'path', name, ...tags },
  geometry,
});

const ELEMENTS = [
  way('Noanet Peak Trail', line(42.25, -71.27, 7), { sac_scale: 'mountain_hiking', surface: 'rock' }), // long + rocky
  way('Town Forest Loop', line(42.29, -71.25, 3.2)),
  way('Rosemary Lake Path', line(42.282, -71.236, 1.1)),
  way('Tiny Connector', line(42.281, -71.237, 0.1)), // too short to be a "hiking place"
  way('Far Away Trail', line(42.6, -71.0, 3)), // outside the radius
];

describe('Use case: hiking places near a town, with distance, time and difficulty', () => {
  const app = createApp({ writeRateLimit: false });
  let overpassQueries: string[];

  beforeEach(() => {
    overpassQueries = [];
    _setGeocoderForTests(async (place) =>
      /needham/i.test(place)
        ? [{ lat: String(NEEDHAM.lat), lon: String(NEEDHAM.lng) }]
        : /pittsfield/i.test(place) // far from every featured trail
          ? [{ lat: '42.4501', lon: '-73.2454' }]
          : [],
    );
    _setOverpassFetcherForTests(async (q) => {
      overpassQueries.push(q);
      return { elements: ELEMENTS };
    });
  });
  afterAll(() => {
    _setGeocoderForTests(null);
    _setOverpassFetcherForTests(null);
  });

  const nearby = (body: Record<string, unknown>) => request(app).post('/trails/nearby').send(body);

  it('lists named trails within 5 miles of the town by default, with the details needed to rank them', async () => {
    const res = await nearby({ near: 'Needham, MA' });
    expect(res.status).toBe(200);
    expect(res.body.radiusMiles).toBe(5);
    expect(overpassQueries[0]).toMatch(/\(around:8047,42\.28\d+,-71\.2[34]\d+\)/); // Needham, MA (OffGrid's own town list)
    const names = res.body.results.map((t: { name: string }) => t.name);
    expect(names).toEqual(expect.arrayContaining(['Noanet Peak Trail', 'Town Forest Loop', 'Rosemary Lake Path']));
    expect(names).not.toContain('Tiny Connector');
    expect(names).not.toContain('Far Away Trail');
    for (const t of res.body.results) {
      expect(t.lengthMeters).toBeGreaterThan(400);
      expect(t.distanceFromCenterMeters).toBeGreaterThanOrEqual(0);
      expect(['easy', 'moderate', 'hard']).toContain(t.difficulty);
      expect(t.estimatedMinutes).toBeGreaterThan(0);
    }
  });

  it("doesn't list street sidewalks as hiking places (Ironhide: BUG-032)", async () => {
    _setOverpassFetcherForTests(async () => ({
      elements: [
        ...ELEMENTS,
        way('Highland Avenue', line(42.283, -71.24, 2), { highway: 'footway' }),
        way('Needham Street', line(42.284, -71.235, 1.5), { highway: 'footway', footway: 'sidewalk' }),
        way('Great Plain Ave', line(42.285, -71.236, 1.2), { highway: 'cycleway' }),
        way('Fire Road', line(42.286, -71.238, 1.0), { highway: 'track' }), // a real trail called "Road": kept
        way('Trail', line(42.287, -71.239, 1.0)), // no real name: says nothing
        way('Loop Path', line(42.288, -71.239, 1.0)),
        way('Ohio Street Sidepath', line(42.289, -71.24, 1.0), { highway: 'cycleway' }),
      ],
    }));
    const names = (await nearby({ near: 'Needham, MA' })).body.results.map((t: { name: string }) => t.name);
    expect(names).not.toContain('Highland Avenue');
    expect(names).not.toContain('Needham Street');
    expect(names).not.toContain('Great Plain Ave');
    expect(names).toContain('Fire Road');
    expect(names).not.toContain('Trail');
    expect(names).not.toContain('Loop Path');
    expect(names).not.toContain('Ohio Street Sidepath');
    expect(names).toContain('Town Forest Loop');
  });

  it('places New England / New York towns and hiking areas itself: no lookup, misspellings fixed', async () => {
    let lookups = 0;
    _setGeocoderForTests(async () => (lookups++, []));
    const res = await nearby({ near: 'Worchester' }); // as speech-to-text spells it
    expect(res.status).toBe(200);
    expect(lookups).toBe(0);
    expect(res.body.near).toBe('Worcester, MA');
    expect(overpassQueries[0]).toMatch(/around:8047,42\.2\d+,-71\.8\d+/); // Worcester, not somewhere else
    const area = await nearby({ near: 'White Mountains, NH', radiusMiles: 25 });
    expect(area.status).toBe(200);
    expect(overpassQueries[1]).toMatch(/,44\.\d+,-71\.\d+\)/);
    expect(lookups).toBe(0);
  });

  it('for a vague region ("Western New York"), gives each trail its town instead of a distance from the middle', async () => {
    _setOverpassFetcherForTests(async () => ({ elements: [way('Ellicott Creek Trail', line(42.99, -78.80, 3))] }));
    const res = await nearby({ near: 'Western New York', radiusMiles: 40 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ near: 'Western New York, NY', vague: true });
    expect(res.body.results[0].town).toMatch(/^(Amherst|Tonawanda|Getzville|Williamsville|Eggertsville|Kenmore|Snyder|Sheridan)[^,]*, NY$/);
    // A town search isn't vague: distances from it are real.
    expect((await nearby({ near: 'Needham, MA' })).body.vague).toBe(false);
  });

  describe('when every trail-search server is down', () => {
    let warn: jest.SpyInstance;
    beforeEach(() => {
      warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      _setOverpassFetcherForTests(async () => {
        throw new UpstreamError('maps.mail.ru: HTTP 504 (server error)');
      });
    });
    afterEach(() => {
      warn.mockRestore();
      _setParkSearchForTests(null);
    });

    it('lists parks and reservations in the area instead (from the place lookup), saying why', async () => {
      const asked: string[] = [];
      const park = (name: string, type: string, lat: number, lon: number) => ({
        name, category: type === 'state_forest' ? 'boundary' : 'leisure', type: type === 'state_forest' ? 'protected_area' : type,
        lat: String(lat), lon: String(lon), boundingbox: [String(lat - 0.02), String(lat + 0.02), String(lon - 0.03), String(lon + 0.03)],
      });
      _setParkSearchForTests(async (q) => {
        asked.push(q);
        return /state forest/i.test(q)
          ? [park('Hopkins Memorial Forest', 'state_forest', 42.47, -73.22), park('Somewhere Far State Forest', 'state_forest', 44.5, -72)]
          : /reserv/i.test(q)
            ? [park('Pleasant Valley Sanctuary', 'nature_reserve', 42.40, -73.30), park('Pleasant Valley Sanctuary', 'nature_reserve', 42.40, -73.30), { name: 'Needham Bank', category: 'amenity', type: 'bank', lat: '42.28', lon: '-71.24' }]
            : [];
      });
      const res = await nearby({ near: 'Pittsfield, MA', radiusMiles: 40 });
      expect(res.status).toBe(200);
      expect(asked.length).toBeGreaterThan(2);
      const names = res.body.results.map((t: { name: string }) => t.name);
      expect(names).toEqual(expect.arrayContaining(['Hopkins Memorial Forest', 'Pleasant Valley Sanctuary']));
      expect(names).not.toContain('Needham Bank'); // not a park
      expect(names).not.toContain('Somewhere Far State Forest'); // outside the radius
      expect(names.filter((n: string) => n === 'Pleasant Valley Sanctuary')).toHaveLength(1);
      expect(res.body.results.every((t: { kind?: string }) => t.kind === 'park')).toBe(true);
      expect(res.body.notice).toMatch(/trail search is busy.*parks and reservations.*pick one/i);
    });

    it('still says what went wrong when there are no parks either', async () => {
      _setParkSearchForTests(async () => []);
      const res = await nearby({ near: 'Pittsfield, MA' });
      expect(res.status).toBe(502);
      expect(res.body.detail).toContain('maps.mail.ru: HTTP 504');
    });
  });

  it('applies the limits before trimming the list, so trails that fit aren\'t crowded out (Ironhide: BUG-038)', async () => {
    const long = Array.from({ length: 30 }, (_, i) => way(`Long Trail ${i}`, line(42.25 + i * 0.001, -71.26, 22 + i)));
    const fits = [way('Just Right Loop', line(42.27, -71.25, 13.5)), way('Also Fine Path', line(42.272, -71.255, 15))]; // ~8.4 and ~9.3 mi
    _setOverpassFetcherForTests(async () => ({ elements: [...long, ...fits, way('Too Short', line(42.28, -71.24, 4))] }));
    const res = await nearby({ near: 'Needham, MA', radiusMiles: 15, filter: { minMiles: 7, maxMiles: 10 } });
    expect(res.status).toBe(200);
    const live = res.body.results.filter((t: { trailId?: string }) => !t.trailId);
    expect(live.map((t: { name: string }) => t.name).sort()).toEqual(['Also Fine Path', 'Just Right Loop']);
    for (const t of res.body.results) expect(t.lengthMeters / 1609.344).toBeLessThanOrEqual(11);
    expect((await nearby({ near: 'Needham, MA', filter: { maxMiles: 'lots' } })).status).toBe(200); // junk limits are ignored
  });

  it('rates the long rocky mountain-hiking trail hardest and the short lake path easiest', async () => {
    const res = await nearby({ near: 'Needham, MA' });
    const byName = Object.fromEntries(res.body.results.map((t: { name: string; difficulty: string }) => [t.name, t.difficulty]));
    expect(byName['Noanet Peak Trail']).toBe('hard');
    expect(byName['Rosemary Lake Path']).toBe('easy');
  });

  it('estimates difficulty from length plus OpenStreetMap difficulty tags', () => {
    expect(estimateDifficulty(1500, [{}]).difficulty).toBe('easy');
    expect(estimateDifficulty(5000, [{}]).difficulty).toBe('moderate');
    expect(estimateDifficulty(1500, [{ sac_scale: 'demanding_mountain_hiking' }]).difficulty).toBe('moderate');
    expect(estimateDifficulty(9000, [{}]).difficulty).toBe('hard');
    expect(estimateMinutes(3218, 0)).toBe(60); // 2 miles at ~2 mph
    expect(estimateMinutes(3218, 2)).toBeGreaterThan(60); // harder = slower
  });

  it('uses the radius the hiker asked for, within limits', async () => {
    await nearby({ near: 'Needham, MA', radiusMiles: 3 });
    expect(overpassQueries[0]).toContain('around:4828,');
    expect((await nearby({ near: 'Needham, MA', radiusMiles: MAX_RADIUS_MILES + 1 })).body.error).toBe('invalid_radius');
    expect((await nearby({ near: 'Needham, MA', radiusMiles: 'lots' })).body.error).toBe('invalid_radius');
  });

  it('says when the town is not found, and refuses odd place text without contacting anything', async () => {
    expect((await nearby({ near: 'Nowheresville, ZZ' })).body.error).toBe('place_not_found');
    for (const near of ['"];out;', '<b>x</b>', 42, '']) {
      expect((await nearby({ near })).status).toBe(400);
    }
    expect(overpassQueries).toHaveLength(0);
  });

  it('reports OpenStreetMap being unavailable clearly (where OffGrid has no featured trail to fall back on)', async () => {
    _setOverpassFetcherForTests(async () => {
      throw new Error('timeout');
    });
    const res = await nearby({ near: 'Pittsfield, MA' });
    expect(res.status).toBe(502);
    expect(res.body.error).toBe('openstreetmap_unavailable');
  });

  describe('when OpenStreetMap is busy (Ironhide: BUG-025)', () => {
    let warn: jest.SpyInstance;
    beforeEach(() => {
      warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => warn.mockRestore());

    it('falls back to a mirror when the main server is busy', async () => {
      const hit: string[] = [];
      const fake = (async (url: string) => {
        hit.push(new URL(url).host);
        return hit.length === 1 ? new Response('busy', { status: 429 }) : new Response(JSON.stringify({ elements: ['ok'] }));
      }) as unknown as typeof fetch;
      const res = await makeOverpassFetcher(['https://overpass-api.de/x', 'https://overpass.kumi.systems/x'], fake)('q');
      expect(res.elements).toEqual(['ok']);
      expect(hit).toEqual(['overpass-api.de', 'overpass.kumi.systems']);
    });

    it('says which servers failed and why when none answer', async () => {
      const fake = (async (url: string) => {
        if (url.includes('kumi')) throw Object.assign(new Error('t'), { name: 'TimeoutError' });
        if (url.includes('coffee')) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
        return new Response('', { status: 504 });
      }) as unknown as typeof fetch;
      const fetcher = makeOverpassFetcher(
        ['https://overpass-api.de/x', 'https://overpass.kumi.systems/x', 'https://overpass.private.coffee/x'],
        fake,
      );
      await expect(fetcher('q')).rejects.toThrow(
        'overpass-api.de: HTTP 504 (server error); overpass.kumi.systems: timed out; overpass.private.coffee: ENOTFOUND',
      );
      expect(warn).toHaveBeenCalledTimes(3); // also printed in the server's terminal
    });

    it("passes the reason back to the app, so it isn't mistaken for offline mode", async () => {
      _setOverpassFetcherForTests(async () => {
        throw new UpstreamError('overpass-api.de: HTTP 429 (busy)');
      });
      const res = await nearby({ near: 'Pittsfield, MA' }); // no featured trail nearby to fall back on
      expect(res.status).toBe(502);
      expect(res.body).toEqual({ error: 'openstreetmap_unavailable', detail: 'overpass-api.de: HTTP 429 (busy)' });
      // Near featured trails, the featured ones still answer, and the notice says why the list is short.
      const near = await nearby({ near: 'Needham, MA' });
      expect(near.status).toBe(200);
      expect(near.body.notice).toContain('overpass-api.de: HTTP 429 (busy)');
      expect(near.body.results.every((t: { trailId?: string }) => t.trailId)).toBe(true);
      const imp = await request(app).post('/trails/import').send({ query: 'Rocky Ledges' });
      expect(imp.body.detail).toBe('overpass-api.de: HTTP 429 (busy)');
    });
  });
});
