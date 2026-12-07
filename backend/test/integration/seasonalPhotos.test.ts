import { Trail } from '@offgrid/shared';
import { _resetPhotoCacheForTests, _setCommonsFetcherForTests, _setFlickrFetcherForTests, distinctiveName, findTrailPhotos, nameKeywords } from '../../src/services/trailPhotoService';

/**
 * Use case: a hiker flips between seasons to see what the trail looks like
 * in each, so the photos must cover the seasons, not just whenever people
 * happened to post. Photos come from Wikimedia Commons (location + seasonal
 * searches) and, when a key is set, Flickr. Both are stand-ins here.
 */
const TRAIL: Trail = {
  id: 'osm-walden-test', name: 'Walden Pond Loop', region: 'US-MA', distanceMeters: 3000, elevationGainMeters: 30, dataSource: 'openstreetmap',
  routeLine: [{ lat: 42.44, lng: -71.34 }, { lat: 42.441, lng: -71.338 }], waypoints: [
    { id: 'th', trailId: 'osm-walden-test', name: 'Trailhead', kind: 'trailhead', location: { lat: 42.44, lng: -71.34 }, distanceFromStartMeters: 0 },
    { id: 'cove', trailId: 'osm-walden-test', name: 'Cove', location: { lat: 42.441, lng: -71.338 }, distanceFromStartMeters: 200 },
  ], elevationProfile: [], version: 1,
};
let pageId = 1;
const page = (date: string, opts: { title?: string; lat?: number; lon?: number; noCoords?: boolean; categories?: string[] } = {}) => {
  const id = pageId++;
  return {
    pageid: id,
    title: opts.title ?? `File:Walden Pond ${id}.jpg`,
    ...(opts.noCoords ? {} : { coordinates: [{ lat: opts.lat ?? 42.4401, lon: opts.lon ?? -71.3401 }] }),
    ...(opts.categories ? { categories: opts.categories.map((c) => ({ ns: 14, title: `Category:${c}` })) } : {}),
    imageinfo: [{ mime: 'image/jpeg', width: 3000, thumburl: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/W${id}.jpg/1024px-W${id}.jpg`,
      extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' }, DateTimeOriginal: { value: date }, Artist: { value: 'Someone' } } }],
  };
};
const answer = (...pages: ReturnType<typeof page>[]) => ({ query: { pages: Object.fromEntries(pages.map((p) => [p.pageid, p])) } });
const seasons = (list: { season?: string }[]) => list.reduce<Record<string, number>>((m, p) => ((m[p.season!] = (m[p.season!] ?? 0) + 1), m), {});

describe('Use case: photos that show every season', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    _resetPhotoCacheForTests();
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    _setCommonsFetcherForTests(null);
    _setFlickrFetcherForTests(null);
  });

  it('balances the seasons instead of filling up with whichever season was most photographed', async () => {
    // Nearby: 15 summer photos, 1 winter. Seasonal name searches add fall and spring ones.
    const summer = Array.from({ length: 15 }, () => page('2023:07:15 12:00:00'));
    const winterNear = page('2022:01:20 12:00:00');
    const fall = [page('2021:10:12 10:00:00', { title: 'File:Walden Pond autumn foliage.jpg', lat: 42.445, lon: -71.335 }), page('2020:10:20 10:00:00', { lat: 42.452, lon: -71.33 })];
    // Named after the place but no location, or 10 km away: could be anywhere, so left out.
    const unplaced = [page('2021:04:01 10:00:00', { title: 'File:Walden Pond spring.jpg', noCoords: true }), page('2021:04:02 10:00:00', { title: 'File:Walden Pond view.jpg', lat: 42.53, lon: -71.34 })];
    const spring = [page('2019:05:02 10:00:00', { title: 'File:Walden Pond in spring.jpg', lat: 42.4395, lon: -71.3405 })];
    const asked: Record<string, string>[] = [];
    _setCommonsFetcherForTests(async (params) => {
      asked.push(params);
      if (params.generator === 'geosearch') return answer(...summer, winterNear);
      if (/autumn/.test(params.gsrsearch)) return answer(...fall);
      if (/spring/.test(params.gsrsearch)) return answer(...spring, ...unplaced);
      return answer();
    });
    const photos = await findTrailPhotos(TRAIL);
    const bySeason = seasons(photos);
    expect(bySeason).toMatchObject({ winter: 1, fall: 2, spring: 1 });
    expect(bySeason.summer).toBeLessThanOrEqual(4); // summer doesn't crowd the others out
    expect(photos.length).toBeLessThanOrEqual(12);
    // It searched by the trail's name and season, not only by location.
    expect(asked.filter((p) => p.generator === 'search').map((p) => p.gsrsearch)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^walden winter snow/), expect.stringMatching(/^walden autumn/)]),
    );
  });

  it("doesn't search by name when the name isn't distinctive (\"Loop Trail\" would match photos of anywhere)", async () => {
    const asked: Record<string, string>[] = [];
    _setCommonsFetcherForTests(async (params) => (asked.push(params), answer()));
    await findTrailPhotos({ ...TRAIL, id: 'osm-loop', name: 'Loop Trail' });
    expect(asked.some((p) => p.generator === 'search')).toBe(false);
    expect(distinctiveName('Blue Trail')).toBeNull();
    expect(distinctiveName('Blue Hills: Great Blue Hill & Skyline Trail')).toBe('Blue Hills');
    expect(distinctiveName('Mount Wachusett Summit Loop')).toBe('Mount Wachusett');
    expect(distinctiveName('Rocky Ledges Trail')).toBe('Rocky Ledges');
    // "Wachusett Mountain" in a title still names "Mount Wachusett".
    expect(nameKeywords('Mount Wachusett')).toEqual(['wachusett']);
  });

  it('adds freely licensed Flickr photos when a Flickr key is set, with credit, skipping non-free licences', async () => {
    _setCommonsFetcherForTests(async () => answer());
    _setFlickrFetcherForTests(async () => ({
      photos: { photo: [
        { id: '111', owner: 'me@N01', ownername: 'Snowy Hiker', license: '4', datetaken: '2022-02-10 09:00:00', latitude: '42.4402', longitude: '-71.3399', title: 'Walden in snow', url_n: 'https://live.staticflickr.com/1/111_a_n.jpg', url_c: 'https://live.staticflickr.com/1/111_a_c.jpg' },
        { id: '222', owner: 'x', ownername: 'NC', license: '2', datetaken: '2022-10-10 09:00:00', latitude: '42.4402', longitude: '-71.3399', title: 'Non-commercial only', url_n: 'https://live.staticflickr.com/1/222_n.jpg', url_c: 'https://live.staticflickr.com/1/222_c.jpg' },
        { id: '444', owner: 'z', ownername: 'Wildlife fan', license: '4', datetaken: '2022-02-10 09:00:00', latitude: '42.4402', longitude: '-71.3399', title: 'Cute', tags: 'squirrel wildlife walden', url_n: 'https://live.staticflickr.com/1/444_n.jpg', url_c: 'https://live.staticflickr.com/1/444_c.jpg' },
        { id: '333', owner: 'y', ownername: 'Evil', license: '4', datetaken: '2022-10-10 09:00:00', latitude: '42.4402', longitude: '-71.3399', title: 'Elsewhere', url_n: 'https://evil.example/333.jpg', url_c: 'https://evil.example/333.jpg' },
      ] },
    }));
    const photos = await findTrailPhotos(TRAIL);
    expect(photos.map((p) => p.id)).toEqual(['flickr-111']);
    expect(photos[0]).toMatchObject({ season: 'winter', thumbnailUrl: 'https://live.staticflickr.com/1/111_a_n.jpg', attribution: { author: 'Snowy Hiker', license: 'CC BY 2.0', sourceUrl: 'https://www.flickr.com/photos/me@N01/111' } });
  });

  it('leaves out photos that are not of the trail: house interiors, a doll, someone eating, species close-ups (Ironhide: BUG-039)', async () => {
    const offTopic = [
      'File:Benjamin Caryl House interior 1.jpg',
      'File:Benjamin Caryl House doll detail.jpg',
      'File:Ethan eating cereal with Lewis.jpg',
      'File:Zygoballus nervosus 26414126.jpg',
      'File:Porpidia crustulata 183956206.jpg',
    ].map((title) => page('2020:10:10 10:00:00', { title }));
    const good = page('2020:10:11 10:00:00', { title: 'File:Upper Mill Pond in the Noanet Woodlands.jpg' });
    _setCommonsFetcherForTests(async () => answer(...offTopic, good));
    const photos = await findTrailPhotos(TRAIL);
    expect(photos.map((p) => p.title)).toEqual(['Upper Mill Pond in the Noanet Woodlands']);
  });

  it("checks what a photo shows, not just its name: Wikimedia's categories catch the zoo otter, a spider, a plant close-up, a bedroom, a family snapshot and an aerial view (Ironhide: BUG-041)", async () => {
    const shot = (n: number, categories: string[]) => page('2010:10:23 12:00:00', { title: `File:2010-10-23 Blue Hills ${n}.JPG`, categories });
    _setCommonsFetcherForTests(async () =>
      answer(
        shot(34, ['1 mammal', 'Blue Hills Reservation', 'Lontra canadensis in zoos', 'Zoos in Massachusetts']),
        shot(35, ['Spiders of Massachusetts', 'Zygoballus nervosus']),
        shot(36, ['Conopholis americana']),
        shot(37, ['Bedrooms in museums']),
        shot(38, ['User page images']),
        shot(39, ['Aerial photographs of Wakefield, Massachusetts']),
        shot(40, ['Unidentified foliose lichens', 'Walden Pond']),
        shot(41, ['Cockapoo']), // "Sheepfold 4" at the Fells is a photo of a dog
        shot(2, ['Eliot Tower', 'Blue Hills Reservation']),
        shot(3, ['Views from Eliot Tower', 'Autumn in Massachusetts']),
        shot(4, []), // no categories: judged by its title alone
      ),
    );
    const photos = await findTrailPhotos(TRAIL);
    expect(photos.map((p) => p.title).sort()).toEqual(['2010-10-23 Blue Hills 2', '2010-10-23 Blue Hills 3', '2010-10-23 Blue Hills 4']);
  });

  it('is reliable: retries once when Wikimedia says "busy", remembers answers, and still returns photos if some searches fail', async () => {
    let calls = 0;
    _setCommonsFetcherForTests(async (params) => {
      calls++;
      if (params.generator === 'geosearch' && calls === 1) throw Object.assign(new Error('HTTP 429'), { status: 429 });
      if (params.generator === 'search') throw new Error('HTTP 503');
      return answer(page('2023:01:05 12:00:00'));
    });
    const first = await findTrailPhotos(TRAIL);
    expect(first.length).toBeGreaterThan(0);
    const before = calls;
    await findTrailPhotos(TRAIL);
    expect(calls).toBe(before); // the same searches again: answered from memory, no new requests for those that worked
  });
});
