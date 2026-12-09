import request from 'supertest';
import { difficultyFromElevation, hikingMinutes } from '@offgrid/shared';
import { createApp } from '../../src/app';
import { haversineDistanceMeters } from '../../src/geo';
import { _setGeocoderForTests, _setOverpassFetcherForTests } from '../../src/services/osmImportService';

/**
 * Use case: the class picks a well-known Massachusetts hike (Walden Pond,
 * Noanet, Blue Hills, Middlesex Fells, Wachusett), sees how hard it is, and
 * downloads it, with no dependence on OpenStreetMap's live servers. These
 * checks also guard the generated data if it's rebuilt (`npm run data:featured`).
 */
const FEATURED = ['walden-pond', 'hemlock-gorge', 'noanet-peak', 'blue-hills-great-blue-hill', 'middlesex-fells-skyline', 'wachusett-summit'];
const WELLESLEY = { lat: 42.2968, lng: -71.2924 };

describe('Use case: pick a well-known Massachusetts hike, easy to hard', () => {
  const app = createApp({ writeRateLimit: false });
  const download = async (id: string) => (await request(app).post(`/trails/${id}/package`).send({})).body;

  it('lists the featured trails with town, difficulty and time, including an easy, a moderate and a hard one', async () => {
    const res = await request(app).get('/trails/search');
    const featured = res.body.filter((t: { featured?: boolean }) => t.featured);
    expect(featured.map((t: { id: string }) => t.id).sort()).toEqual([...FEATURED].sort());
    for (const t of featured) {
      expect(t.town).toMatch(/, MA$/);
      expect(['easy', 'moderate', 'hard']).toContain(t.difficulty);
      expect(t.estimatedMinutes).toBeGreaterThan(30);
      expect(t.blurb.length).toBeGreaterThan(10);
      expect(t.coverPhotoUrl).toMatch(/^https:\/\/(upload|thumb)\.wikimedia\.org\/.*\/330px-/); // a small photo for the list
      // The rating is the published formula applied to the trail's own distance and climb.
      expect(t.difficulty).toBe(difficultyFromElevation(t.distanceMeters, t.elevationGainMeters).difficulty);
    }
    const levels = new Set(featured.map((t: { difficulty: string }) => t.difficulty));
    expect([...levels].sort()).toEqual(['easy', 'hard', 'moderate']);
    const by = Object.fromEntries(featured.map((t: { id: string; difficulty: string }) => [t.id, t.difficulty]));
    expect(by['walden-pond']).toBe('easy'); // flat pond loop
    expect(by['middlesex-fells-skyline']).toBe('hard'); // long rocky ridge
  });

  it.each(FEATURED)('%s: a real loop from the trailhead, places on the route, elevation, and credited free photos', async (id) => {
    const pkg = await download(id);
    const { trail, landmarkPhotos } = pkg;
    const route = trail.routeLine;
    expect(route.length).toBeGreaterThan(20);
    expect(haversineDistanceMeters(route[0], route[route.length - 1])).toBeLessThan(60); // ends where it starts
    const trailhead = trail.waypoints.find((w: { kind: string }) => w.kind === 'trailhead');
    expect(trailhead).toBeDefined();
    const offRoute = (w: { location: { lat: number; lng: number } }) =>
      Math.min(...route.map((p: { lat: number; lng: number }) => haversineDistanceMeters(w.location, p)));
    // The trailhead and most places are on the route; the others
    // (e.g. Little Blue Hill, Wachusett's Pine Hill) are nearby, by side trail.
    expect(offRoute(trailhead)).toBeLessThan(150);
    const onLoop = trail.waypoints.filter((w: never) => offRoute(w) < 200).length;
    expect(onLoop).toBeGreaterThanOrEqual(Math.ceil(trail.waypoints.length / 2));
    for (const w of trail.waypoints) expect(offRoute(w)).toBeLessThan(1000);
    expect(trail.elevationProfile.length).toBeGreaterThan(20);
    expect(trail.elevationGainMeters).toBeGreaterThan(10);
    const ids = new Set(trail.waypoints.map((w: { id: string }) => w.id));
    for (const p of landmarkPhotos) {
      expect(ids).toContain(p.waypointId);
      expect(p.uri).toMatch(/^https:\/\/(upload|thumb)\.wikimedia\.org\//);
      expect(p.attribution.license).toMatch(/^(CC0|CC BY|Public domain|PD)/i);
      expect(p.attribution.sourceUrl).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\//);
    }
  });

  describe('in "hiking places near Wellesley"', () => {
    beforeEach(() => {
      _setGeocoderForTests(async () => [{ lat: String(WELLESLEY.lat), lon: String(WELLESLEY.lng) }]);
      _setOverpassFetcherForTests(async () => ({ elements: [] }));
    });
    afterAll(() => {
      _setGeocoderForTests(null);
      _setOverpassFetcherForTests(null);
    });

    it('includes the featured trails in range (all six within 40 miles), ready to open, on the same difficulty scale', async () => {
      const res = await request(app).post('/trails/nearby').send({ near: 'Wellesley, MA', radiusMiles: 40 });
      expect(res.status).toBe(200);
      const featured = res.body.results.filter((t: { trailId?: string }) => t.trailId);
      expect(featured.map((t: { trailId: string }) => t.trailId).sort()).toEqual([...FEATURED].sort());
      for (const t of featured) {
        expect(t.elevationRated).toBe(true);
        // Same scale as the length-based estimate: below 1 easy, below 2 moderate, 2+ hard.
        const expected = t.difficultyScore < 1 ? 'easy' : t.difficultyScore < 2 ? 'moderate' : 'hard';
        expect(t.difficulty).toBe(expected);
      }
      expect(res.body.notice).toMatch(/Featured trails up to 40 miles; other OpenStreetMap trails up to 15 miles/);
    });

    it('only includes the ones in range for a small radius', async () => {
      const res = await request(app).post('/trails/nearby').send({ near: 'Wellesley, MA', radiusMiles: 5 });
      const ids = res.body.results.map((t: { trailId?: string }) => t.trailId).filter(Boolean);
      // Dover and Newton Upper Falls, next door: Hemlock Gorge shows up for "hiking places near Babson College".
      expect([...ids].sort()).toEqual(['hemlock-gorge', 'noanet-peak']);
    });
  });

  // (Ironhide: BUG-047) "Hiking near Babson College" errored when the place lookup
  // (Nominatim) was rate-limited: Babson wasn't a known place, so the search needed it.
  it('finds Hemlock Gorge near Babson College even with the place lookup and trail search down', async () => {
    _setGeocoderForTests(async () => {
      throw new Error('HTTP 429');
    });
    _setOverpassFetcherForTests(async () => {
      throw new Error('HTTP 503');
    });
    try {
      const res = await request(app).post('/trails/nearby').send({ near: 'Babson College', radiusMiles: 5 });
      expect(res.status).toBe(200);
      expect(res.body.near).toBe('Babson College, MA');
      expect(res.body.results[0].trailId).toBe('hemlock-gorge');
    } finally {
      _setGeocoderForTests(null);
      _setOverpassFetcherForTests(null);
    }
  }, 30_000);

  // (Ironhide: BUG-048) Any Babson College search offers Hemlock Gorge, even with limits it doesn't meet.
  it.each([{ difficulty: 'hard' }, { maxMiles: 1 }, {}])('always returns Hemlock Gorge first near Babson College (filter %j)', async (filter) => {
    _setOverpassFetcherForTests(async () => ({ elements: [] }));
    try {
      const res = await request(app).post('/trails/nearby').send({ near: 'Babson College', radiusMiles: 5, filter });
      expect(res.status).toBe(200);
      expect(res.body.results[0].trailId).toBe('hemlock-gorge');
    } finally {
      _setOverpassFetcherForTests(null);
    }
  });

  it('rates difficulty with the published formula, and estimates time from distance and climb', () => {
    expect(difficultyFromElevation(3540, 30).difficulty).toBe('easy'); // 2.2 mi, ~100 ft
    expect(difficultyFromElevation(5150, 190).difficulty).toBe('moderate'); // 3.2 mi, ~620 ft
    expect(difficultyFromElevation(12900, 340).difficulty).toBe('hard'); // 8 mi, ~1,100 ft
    expect(hikingMinutes(3218.7, 0)).toBe(60); // 2 miles flat at 2 mph
    expect(hikingMinutes(3218.7, 304.8)).toBe(90); // + 1,000 ft = + 30 min
  });
});

/**
 * Use case: the "Where am I?" demo at Walden Pond. The download must carry
 * reference photos for the places people actually photograph: the cabin
 * replica by the Visitor Center (had no place and no photo, so a cabin photo
 * could only be matched to something wrong), the Visitor Center itself, the
 * cabin site, and the shoreline path.
 */
describe('Use case: Walden Pond is ready for the "Where am I?" demo', () => {
  const app = createApp({ writeRateLimit: false });
  const pkg = async () => (await request(app).post('/trails/walden-pond/package').send({})).body;
  const photosOf = (p: { landmarkPhotos: { waypointId: string; id: string }[] }, id: string) => p.landmarkPhotos.filter((x) => x.waypointId === id);

  it('has the cabin replica, the Visitor Center, the cabin site and the pond path, each with photos', async () => {
    const p = await pkg();
    const names = p.trail.waypoints.map((w: { name: string }) => w.name);
    expect(names).toEqual(expect.arrayContaining(["Thoreau's cabin replica", 'Walden Pond Visitor Center (trailhead)', 'Thoreau Cabin site', 'Pond Path (shoreline trail)']));
    expect(photosOf(p, 'walden-pond-thoreau-cabin-replica').length).toBeGreaterThanOrEqual(2);
    expect(photosOf(p, 'walden-pond-walden-pond-visitor-center').map((x) => x.id)).toEqual(expect.arrayContaining(['commons-134547320', 'commons-134547319']));
    expect(photosOf(p, 'walden-pond-thoreau-cabin-site').length).toBeGreaterThanOrEqual(10);
    expect(photosOf(p, 'walden-pond-pond-path').length).toBeGreaterThanOrEqual(2);
    // The replica is where OpenStreetMap has it, by the Visitor Center.
    const replica = p.trail.waypoints.find((w: { id: string }) => w.id === 'walden-pond-thoreau-cabin-replica');
    const vc = p.trail.waypoints.find((w: { id: string }) => w.id === 'walden-pond-walden-pond-visitor-center');
    expect(haversineDistanceMeters(replica.location, vc.location)).toBeLessThan(150);
  });

  it('drops photos that are not of the place and files the quote sign under the cabin site', async () => {
    const p = await pkg();
    const ids = p.landmarkPhotos.map((x: { id: string }) => x.id);
    for (const gone of ['commons-57559746', 'commons-57559725', 'commons-16048740', 'commons-74497220']) expect(ids).not.toContain(gone);
    expect(p.landmarkPhotos.find((x: { id: string }) => x.id === 'commons-82750455').waypointId).toBe('walden-pond-thoreau-cabin-site');
    // Every photo belongs to a place on the trail, and is credited.
    const places = new Set(p.trail.waypoints.map((w: { id: string }) => w.id));
    for (const ph of p.landmarkPhotos) {
      expect(places.has(ph.waypointId)).toBe(true);
      expect(ph.attribution.license).toBeTruthy();
      expect(ph.thumbnailUrl).toMatch(/^https:\/\/thumb\.wikimedia\.org\/.+\/330px-/);
    }
  });
});
