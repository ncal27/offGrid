import request from 'supertest';
import { createApp } from '../../src/app';
import { _resetForTests as resetTrails } from '../../src/services/trailService';
import { _resetForTests as resetPhotos } from '../../src/services/landmarkPhotoService';
import { _setMapFetcherForTests, _setOverpassFetcherForTests, OverpassWay } from '../../src/services/osmImportService';
import { _setElevationFetcherForTests } from '../../src/services/elevationService';
import { _setCommonsFetcherForTests } from '../../src/services/trailPhotoService';
import { _resetEnrichmentForTests } from '../../src/services/trailEnrichment';

/**
 * Use case: a trail was added while the photo, elevation and map services
 * were busy, so it has only its line. It still works (something is better
 * than nothing), and the missing pieces are filled in the next time it's
 * downloaded with signal.
 */
const way = (id: number, pts: [number, number][]): OverpassWay => ({ type: 'way', id, tags: { highway: 'path', name: 'Quiet Brook Trail' }, geometry: pts.map(([lat, lon]) => ({ lat, lon })) });
const TRAIL = { elements: [way(1, Array.from({ length: 30 }, (_, i) => [42.30 + i * 0.0008, -71.30 + i * 0.0004] as [number, number]))] };
const photoPage = (id: number) => ({
  pageid: id, title: `File:Quiet Brook ${id}.jpg`, coordinates: [{ lat: 42.3005, lon: -71.3002 }],
  imageinfo: [{ mime: 'image/jpeg', width: 3000, thumburl: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Q${id}.jpg/1024px-Q${id}.jpg`,
    extmetadata: { LicenseShortName: { value: 'CC BY 4.0' }, DateTimeOriginal: { value: '2024:05:01 10:00:00' }, Artist: { value: 'A Hiker' } } }],
});

describe('Use case: a trail added while services were busy fills in later', () => {
  const app = createApp({ writeRateLimit: false });
  let warn: jest.SpyInstance;
  beforeEach(() => {
    resetTrails();
    resetPhotos();
    _resetEnrichmentForTests();
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    _setOverpassFetcherForTests(async () => TRAIL);
  });
  afterEach(() => {
    warn.mockRestore();
    process.env.OFFGRID_MAP_CONTEXT = 'off';
    for (const reset of [_setMapFetcherForTests, _setOverpassFetcherForTests, _setElevationFetcherForTests, _setCommonsFetcherForTests]) reset(null);
  });

  const busy = () => {
    const fail = async () => { throw new Error('HTTP 503'); };
    _setElevationFetcherForTests(fail);
    _setCommonsFetcherForTests(fail);
    process.env.OFFGRID_MAP_CONTEXT = 'on';
    _setMapFetcherForTests(fail);
  };
  const working = () => {
    _setElevationFetcherForTests(async (pts) => pts.map((p) => 100 + (p.lat - 42.3) * 4000));
    _setCommonsFetcherForTests(async () => ({ query: { pages: { 1: photoPage(1), 2: photoPage(2) } } }));
    _setMapFetcherForTests(async () => ({ elements: [
      { type: 'node', id: 1, lat: 42.305, lon: -71.299 }, { type: 'node', id: 2, lat: 42.306, lon: -71.297 },
      { type: 'way', id: 9, nodes: [1, 2], tags: { waterway: 'stream' } },
    ] }));
  };

  it('works with just the line while services are busy, then fills in photos, rating, terrain and surroundings on the next download', async () => {
    busy();
    const added = await request(app).post('/trails/import').send({ query: 'Quiet Brook' });
    expect(added.status).toBe(201);
    let pkg = (await request(app).post(`/trails/${added.body.id}/package`).send({})).body;
    expect(pkg.trail.routeLine.length).toBeGreaterThan(10); // still a usable trail
    expect(pkg.trail.terrain).toBeUndefined();
    expect(pkg.landmarkPhotos).toEqual([]);

    working();
    _resetEnrichmentForTests(); // (in real use: retried at most every 10 minutes)
    pkg = (await request(app).post(`/trails/${added.body.id}/package`).send({})).body;
    expect(pkg.trail.terrain).toMatchObject({ rows: 20, cols: 20 });
    expect(pkg.trail.context.streams).toHaveLength(1);
    expect(pkg.trail.difficulty).toBeDefined();
    expect(pkg.trail.elevationProfile.length).toBeGreaterThan(5);
    expect(pkg.landmarkPhotos).toHaveLength(2);
  });

  it("doesn't retry on every download (at most every 10 minutes), so a busy service isn't hammered", async () => {
    busy();
    const added = await request(app).post('/trails/import').send({ query: 'Quiet Brook' });
    working();
    const pkg = (await request(app).post(`/trails/${added.body.id}/package`).send({})).body;
    expect(pkg.trail.terrain).toBeUndefined(); // tried during the import a moment ago
  });
});
