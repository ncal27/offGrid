import request from 'supertest';
import { createApp } from '../../src/app';
import { _resetForTests as resetTrails } from '../../src/services/trailService';
import { _resetForTests as resetPhotos } from '../../src/services/landmarkPhotoService';
import { _setOverpassFetcherForTests, OverpassWay } from '../../src/services/osmImportService';
import { _setCommonsFetcherForTests, MAX_PHOTOS_PER_TRAIL } from '../../src/services/trailPhotoService';

/**
 * Use case: someone plans ANY trail (not just the hand-built Blue Hills one)
 * and sees a few real photos taken along it before the hike. The photos come
 * from Wikimedia Commons (free licences only, with credit), ship in the trip
 * package, and become reference photos for offline "Where am I?".
 * OpenStreetMap and Commons are replaced with canned responses.
 */
const way = (id: number, pts: [number, number][]): OverpassWay => ({
  type: 'way',
  id,
  tags: { highway: 'path', name: 'Rocky Ledges Trail' },
  geometry: pts.map(([lat, lon]) => ({ lat, lon })),
});
const ROCKY_LEDGES = { elements: [way(1, [[42.31, -71.3], [42.312, -71.3], [42.314, -71.3]])] };

let nextId = 1000;
const commonsPage = (over: { title?: string; lat?: number; lon?: number; license?: string; mime?: string; date?: string; url?: string } = {}) => {
  const id = nextId++;
  const title = over.title ?? `File:Rocky Ledges view ${id}.jpg`;
  return {
    pageid: id,
    title,
    coordinates: [{ lat: over.lat ?? 42.3101, lon: over.lon ?? -71.3001 }] as { lat: number; lon: number }[] | undefined,
    imageinfo: [
      {
        mime: over.mime ?? 'image/jpeg',
        width: 4000,
        thumburl: over.url ?? `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/View_${id}.jpg/1024px-View_${id}.jpg`,
        extmetadata: {
          LicenseShortName: { value: over.license ?? 'CC BY-SA 4.0' },
          DateTimeOriginal: { value: over.date ?? '2024:10:12 14:03:00' },
          Artist: { value: '<a href="//commons.wikimedia.org/wiki/User:Hiker">Hiker</a>' },
          LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0' },
        },
      },
    ],
  };
};
const response = (...pages: ReturnType<typeof commonsPage>[]) => ({ query: { pages: Object.fromEntries(pages.map((p) => [p.pageid, p])) } });

describe('Use case: see photos of any trail while planning it', () => {
  const app = createApp({ writeRateLimit: false });
  let commonsCalls: Record<string, string>[];

  beforeEach(() => {
    resetTrails();
    resetPhotos();
    commonsCalls = [];
    _setOverpassFetcherForTests(async () => ROCKY_LEDGES);
  });
  afterAll(() => {
    _setOverpassFetcherForTests(null);
    _setCommonsFetcherForTests(null);
  });

  const importAndDownload = async () => {
    const imp = await request(app).post('/trails/import').send({ query: 'Rocky Ledges' });
    const pkg = await request(app).post(`/trails/${imp.body.id}/package`).send({});
    return { imp, pkg };
  };

  it('adds free-licensed photos taken along the trail, with credit, to the trip package', async () => {
    // Each search point returns the same photos (they overlap), as Commons does.
    const nearby = response(commonsPage({ title: 'File:Rocky Ledges overlook.jpg' }), commonsPage({ lat: 42.3139, lon: -71.3 }));
    _setCommonsFetcherForTests(async (params) => {
      commonsCalls.push(params);
      return nearby;
    });
    const { imp, pkg } = await importAndDownload();
    expect(imp.status).toBe(201);
    expect(imp.body.photos).toBe(2);
    expect(commonsCalls.length).toBeGreaterThan(0);
    expect(commonsCalls[0]).toMatchObject({ generator: 'geosearch', ggsnamespace: '6' }); // photos (files), searched by location
    const photos = pkg.body.landmarkPhotos;
    expect(photos).toHaveLength(2);
    const waypointIds = pkg.body.trail.waypoints.map((w: { id: string }) => w.id);
    for (const p of photos) {
      expect(p.status).toBe('official');
      expect(waypointIds).toContain(p.waypointId); // tied to a real place on the trail
      expect(p.thumbnailUrl).toMatch(/\/330px-/);
      expect(p.season).toBe('fall');
      expect(p.attribution).toMatchObject({ author: 'Hiker', license: 'CC BY-SA 4.0' });
      expect(p.attribution.sourceUrl).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File%3A/);
    }
  });

  it('keeps out photos that are not free, not photos, too far away, undated or not hosted by Wikimedia', async () => {
    const mixed = response(
        commonsPage({ title: 'File:Keep me.jpg' }),
        commonsPage({ license: 'All rights reserved' }),
        commonsPage({ title: 'File:Trail map of Wellesley.jpg' }),
        commonsPage({ mime: 'image/png' }),
        commonsPage({ lat: 42.4, lon: -71.3 }), // ~10 km away
        commonsPage({ date: 'unknown' }),
        commonsPage({ url: 'https://evil.example.com/x.jpg' }),
        { ...commonsPage(), coordinates: undefined },
      );
    _setCommonsFetcherForTests(async () => mixed);
    const { pkg } = await importAndDownload();
    expect(pkg.body.landmarkPhotos.map((p: { title: string }) => p.title)).toEqual(['Keep me']);
  });

  it('shows only a handful, spread over the trail, and never duplicates on re-import', async () => {
    const crowd = response(...Array.from({ length: 20 }, () => commonsPage()));
    _setCommonsFetcherForTests(async () => crowd);
    const { pkg } = await importAndDownload();
    expect(pkg.body.landmarkPhotos.length).toBeLessThanOrEqual(MAX_PHOTOS_PER_TRAIL);
    expect(pkg.body.landmarkPhotos.length).toBe(3); // all 20 are at one place: at most 3 per place
    const again = await importAndDownload();
    expect(again.imp.status).toBe(200);
    expect(again.pkg.body.landmarkPhotos).toHaveLength(3);
  });

  it('still adds the trail when Wikimedia is busy, just without photos', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    _setCommonsFetcherForTests(async () => {
      throw new Error('HTTP 429');
    });
    const { imp, pkg } = await importAndDownload();
    expect(imp.status).toBe(201);
    expect(imp.body.photos).toBe(0);
    expect(pkg.body.landmarkPhotos).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[Wikimedia Commons]'));
    warn.mockRestore();
  });
});
