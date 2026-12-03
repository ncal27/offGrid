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
const FEATURED = ['walden-pond', 'noanet-peak', 'blue-hills-great-blue-hill', 'middlesex-fells-skyline', 'wachusett-summit'];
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

    it('includes the featured trails in range (all five within 40 miles), ready to open, on the same difficulty scale', async () => {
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
      expect(ids).toEqual(['noanet-peak']); // Dover, next door
    });
  });

  it('rates difficulty with the published formula, and estimates time from distance and climb', () => {
    expect(difficultyFromElevation(3540, 30).difficulty).toBe('easy'); // 2.2 mi, ~100 ft
    expect(difficultyFromElevation(5150, 190).difficulty).toBe('moderate'); // 3.2 mi, ~620 ft
    expect(difficultyFromElevation(12900, 340).difficulty).toBe('hard'); // 8 mi, ~1,100 ft
    expect(hikingMinutes(3218.7, 0)).toBe(60); // 2 miles flat at 2 mph
    expect(hikingMinutes(3218.7, 304.8)).toBe(90); // + 1,000 ft = + 30 min
  });
});
