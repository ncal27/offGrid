import { isSafeText, LandmarkPhoto, LatLng, Season, SEASONS, seasonOf, Trail } from '@offgrid/shared';
import { haversineDistanceMeters } from '../geo';

/**
 * Free-licensed photos taken near a trail (Wikimedia Commons, plus Flickr
 * when OFFGRID_FLICKR_KEY is set), so any trail
 * (not just the hand-built Blue Hills one) gets a photo preview when it's
 * planned, and those photos ship in the trip package as reference photos
 * for offline "Where am I?".
 *
 * Only photos with a free licence, a capture date, a location within
 * PHOTO_RADIUS_METERS of one of the trail's places, and an image on
 * Wikimedia's own hosts are kept. Credit (author, licence, link) is kept and
 * shown. If Commons is busy or down, the trail simply has no photos: it never
 * stops a trail from being added.
 *
 * Seasons: besides searching around the trail's places, it searches Commons
 * for the trail's own name with season words ("Walden Pond" winter snow), and
 * picks photos round-robin by season, so the season tabs actually differ
 * instead of being 8 summer shots and one winter one.
 *
 * Reliability and speed: at most 3 requests at once, one retry when
 * Wikimedia says "busy" (429), and answers remembered for 6 hours (failures
 * for 2 minutes, so a struggling server isn't hammered).
 */
export const COMMONS_API_URL = process.env.OFFGRID_COMMONS_URL ?? 'https://commons.wikimedia.org/w/api.php';
export const PHOTO_RADIUS_METERS = 600;
export const MAX_PHOTOS_PER_TRAIL = 12;
const MAX_PER_PLACE = 3;
const MAX_SEARCH_POINTS = 3;
const REQUEST_TIMEOUT_MS = 10_000;
const UA = 'OffGrid-student-project/1.0 (class demo)';
const CACHE_MS = 6 * 60 * 60_000;
const FAILURE_CACHE_MS = 2 * 60_000;
const MAX_CONCURRENT = 3;
const RETRY_MS = Number(process.env.OFFGRID_PHOTO_RETRY_MS ?? 1000);
/** Photos found by the trail's name may be a little further out (a pond's far shore, a summit view). */
const NAMED_RADIUS_METERS = 3000;
export const FLICKR_API_URL = 'https://api.flickr.com/services/rest/';

export const FREE_LICENSE = /^(CC0|CC BY(-SA)? [\d.]+|CC BY(-SA)?|Public domain|PD.*)$/i;
/**
 * Titles that aren't a view of the trail: files that aren't photos, maps,
 * indoor shots, people eating, and species close-ups ("Zygoballus nervosus
 * 26414126", iNaturalist's naming) (BUG-039).
 */
export const NOT_A_LANDSCAPE =
  /iNaturalist|\.(svg|tiff?|pdf|gif)$|map|logo|diagram|chart|plan of|interior|\bdolls?\b|\beating\b|\bcereal\b|^(File:)?[A-Z][a-z]+ [a-z]+ \d{5,}\b/i;
/**
 * What a photo shows, from Wikimedia's categories or Flickr's tags: animals,
 * insects, plant and fungus close-ups, indoor shots, people, aerial views.
 * None of these show what the trail looks like or help "Where am I?" (BUG-041:
 * an otter in the Blue Hills Trailside Museum zoo, titled only "2010-10-23 Blue
 * Hills 34", was shown as a trail photo).
 */
const NOT_A_VIEW =
  /\b(mammals?|birds?|aves|insects?|spiders?|arachnids?|animals?|reptiles?|amphibians?|snakes?|turtles?|frogs?|fish(es)?|butterfl(y|ies)|moths?|beetles?|dragonfl(y|ies)|bees|wasps?|zoos?|carnivora|rodents?|squirrels?|chipmunks?|deer|dogs?|puppies|cockapoos?|labradors?|retrievers?|terriers?|poodles?|beagles?|spaniels?|huskies|cats?|horses?|cattle|lichens?|fungi|mushrooms?|mosses|interiors?|bedrooms?|kitchens?|people|portraits?|selfies?|user page images|children|families|weddings?|exhibits?|aerial)\b/i;
/** A species name ("Conopholis americana", "Zygoballus nervosus"): a close-up of a living thing. */
const SPECIES = /^[A-Z][a-z]{2,} ([a-z]{3,}(us|um|ae|is|ii|ensis|ata|atus|ica|icus|oides|ana|anus|ina|inus|ella|ia|ea|a))$/;
const NOT_SPECIES = /\b(area|arena|plaza|villa|panorama|camera|data|media|idea|sofa)$/;

/** True when a photo's categories (or tags) say it isn't a view of the trail. */
export function notATrailView(labels: string[]): boolean {
  return labels.some((l) => NOT_A_VIEW.test(l) || (SPECIES.test(l) && !NOT_SPECIES.test(l)));
}

const WIKIMEDIA_IMAGE = /^https:\/\/(upload|thumb)\.wikimedia\.org\//;

export const stripHtml = (s: string) =>
  s
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * A 330px thumbnail URL for a Commons image (a standard Wikimedia size, so
 * it's already rendered: under half the bytes of 500px, plenty for a gallery tile). Wikimedia caps `iiurlwidth` at
 * the original's width (and returns the original file when it's small), so
 * don't assume a size: assuming "1024px" left full-size images as
 * "thumbnails" (BUG-021).
 */
export function thumbnailFor(url: string, originalWidth: number): string {
  if (/\/\d+px-/.test(url)) return url.replace(/\/\d+px-/, '/330px-');
  if (!originalWidth || originalWidth <= 330) return url; // already small
  const m = /^(https:\/\/upload\.wikimedia\.org\/wikipedia\/commons)\/([0-9a-f]\/[0-9a-f]{2})\/([^?/]+)/.exec(url);
  return m ? `${m[1]}/thumb/${m[2]}/${m[3]}/330px-${m[3]}` : url;
}

/** One Commons API call. Replaceable in tests. */
export type CommonsFetcher = (params: Record<string, string>) => Promise<unknown>;
/** One Flickr API call. Replaceable in tests. */
export type FlickrFetcher = CommonsFetcher;

const getJson = (base: string) => async (params: Record<string, string>) => {
  const res = await fetch(`${base}?${new URLSearchParams(params)}`, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  return res.json();
};
const defaultFetcher: CommonsFetcher = getJson(COMMONS_API_URL);
const defaultFlickr: FlickrFetcher = getJson(FLICKR_API_URL);
let fetcher: CommonsFetcher = defaultFetcher;
let flickrFetcher: FlickrFetcher = defaultFlickr;

const cache = new Map<string, { at: number; ok: boolean; value: unknown }>();
/** Test-only: forget remembered answers. */
export function _resetPhotoCacheForTests(): void {
  cache.clear();
}
/** Test-only: replace the Commons call with canned responses. */
export function _setCommonsFetcherForTests(f: CommonsFetcher | null): void {
  fetcher = f ?? defaultFetcher;
  cache.clear();
}
/** Test-only: replace the Flickr call with canned responses. */
export function _setFlickrFetcherForTests(f: FlickrFetcher | null): void {
  flickrFetcher = f ?? defaultFlickr;
  cache.clear();
}

let active = 0;
const waiting: (() => void)[] = [];
async function limited<T>(run: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) await new Promise<void>((r) => waiting.push(r));
  active++;
  try {
    return await run();
  } finally {
    active--;
    waiting.shift()?.();
  }
}
const isBusy = (e: unknown) => (e as { status?: number })?.status === 429 || /\b429\b/.test(String((e as Error)?.message ?? e));

/** A remembered, rate-limited call with one retry on "busy". */
async function call(source: string, f: CommonsFetcher, params: Record<string, string>): Promise<unknown> {
  const key = `${source} ${JSON.stringify(params)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (hit.ok ? CACHE_MS : FAILURE_CACHE_MS)) {
    if (hit.ok) return hit.value;
    throw hit.value;
  }
  try {
    const value = await limited(async () => {
      try {
        return await f(params);
      } catch (e) {
        if (!isBusy(e)) throw e;
        await new Promise((r) => setTimeout(r, RETRY_MS));
        return f(params);
      }
    });
    cache.set(key, { at: Date.now(), ok: true, value });
    return value;
  } catch (e) {
    cache.set(key, { at: Date.now(), ok: false, value: e });
    throw e;
  }
}

const IMAGE_PROPS = {
  prop: 'imageinfo|coordinates|categories',
  clshow: '!hidden', // the descriptive categories ("Eliot Tower", "Lontra canadensis in zoos"), not maintenance ones
  cllimit: 'max',
  iiprop: 'url|extmetadata|mime|size',
  iiurlwidth: '1024',
  iiextmetadatafilter: 'DateTimeOriginal|Artist|LicenseShortName|LicenseUrl|ObjectName',
};

export function geosearchParams(at: LatLng, radiusMeters = PHOTO_RADIUS_METERS): Record<string, string> {
  return {
    action: 'query',
    format: 'json',
    generator: 'geosearch',
    ggscoord: `${at.lat.toFixed(5)}|${at.lng.toFixed(5)}`,
    ggsradius: String(radiusMeters),
    ggslimit: '30',
    ggsnamespace: '6',
    ...IMAGE_PROPS,
  };
}

/** Words that say what kind of path it is, not which one (dropped from the end of a name). */
const TRAILING = new Set('loop loops trail trails path paths circuit hike walk route connector spur summit skyline'.split(' '));
/** Words that alone don't pick out a place ("Blue Trail", "North Loop"). */
const GENERIC = new Set([...TRAILING, ...'the a of to and via north south east west main upper lower blue red yellow white green orange inner outer short long old new'.split(' ')]);
/**
 * The part of a trail's name that picks out the place ("Walden Pond Loop" →
 * "Walden Pond", "Blue Hills: Great Blue Hill" → "Blue Hills", "Mount
 * Wachusett Summit Loop" → "Mount Wachusett"), or null when nothing
 * distinctive is left ("Loop Trail", "Blue Trail" would find photos of anywhere).
 */
export function distinctiveName(name: string): string | null {
  const head = (name ?? '').split(/[:(–—|]/)[0];
  const words = head.replace(/[^\p{L}\p{N}' -]+/gu, ' ').split(/\s+/).filter(Boolean);
  while (words.length && TRAILING.has(words[words.length - 1].toLowerCase())) words.pop();
  if (!words.some((w) => !GENERIC.has(w.toLowerCase()) && w.replace(/[^\p{L}]/gu, '').length >= 3)) return null;
  const text = words.join(' ');
  return text.length >= 4 && text.length <= 60 ? text : null;
}

/** Kinds of place: a title saying "Wachusett Mountain" is still a photo of "Mount Wachusett". */
const PLACE_KIND = new Set('mount mt mountain mountains hill hills pond lake peak state park reservation woods woodlands forest reserve'.split(' '));
/** The words that must be in a photo's title for it to count as named after this place. */
export function nameKeywords(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter((w) => w.length >= 3 && !GENERIC.has(w) && !PLACE_KIND.has(w));
}

/** What to add to the name to find each season's photos. */
export const SEASON_SEARCH_WORDS: Record<Season, string> = {
  winter: 'winter snow',
  spring: 'spring',
  summer: 'summer',
  fall: 'autumn foliage',
};

/** A Commons text search for photos of `name` in `season`. */
export function seasonalSearchParams(name: string, season: Season): Record<string, string> {
  return {
    action: 'query',
    format: 'json',
    generator: 'search',
    gsrsearch: `${(nameKeywords(name).length ? nameKeywords(name) : [name]).join(' ')} ${SEASON_SEARCH_WORDS[season]} filetype:bitmap`,
    gsrnamespace: '6',
    gsrlimit: '20',
    ...IMAGE_PROPS,
  };
}

interface Candidate {
  photo: LandmarkPhoto;
  distance: number;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function nearestPlace(trail: Trail, at: LatLng): { id: string; distance: number } {
  let best = Infinity;
  let id = '';
  for (const wp of trail.waypoints) {
    const d = haversineDistanceMeters(at, wp.location);
    if (d < best) [best, id] = [d, wp.id];
  }
  return { id, distance: best };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * `named` responses came from searching the trail's name: only their photos
 * (titled with the name) may be further out (location searches keep the strict rule).
 */
function commonsCandidates(trail: Trail, responses: unknown[], name: string | null, named: unknown[] = []): Candidate[] {
  const pages = new Map<number, any>();
  const fromName = new Set<number>();
  for (const [list, isNamed] of [[responses, false], [named, true]] as const) {
    for (const r of list) {
      const found = (r as any)?.query?.pages;
      if (!found || typeof found !== 'object') continue;
      for (const p of Object.values<any>(found)) {
        if (!Number.isInteger(p?.pageid)) continue;
        pages.set(p.pageid, p);
        if (isNamed) fromName.add(p.pageid);
      }
    }
  }
  const wanted = name ? nameKeywords(name) : [];
  const out: Candidate[] = [];
  for (const page of pages.values()) {
    const title = typeof page.title === 'string' ? page.title : '';
    if (!title || NOT_A_LANDSCAPE.test(title)) continue;
    const categories: string[] = Array.isArray(page.categories)
      ? page.categories.map((c: any) => String(c?.title ?? '').replace(/^Category:/, '')).filter(Boolean)
      : [];
    if (notATrailView(categories)) continue;
    const info = page.imageinfo?.[0];
    const meta = info?.extmetadata ?? {};
    const license = stripHtml(String(meta.LicenseShortName?.value ?? ''));
    const when = new Date(stripHtml(String(meta.DateTimeOriginal?.value ?? '')).replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3'));
    const url = typeof info?.thumburl === 'string' ? info.thumburl : '';
    if (info?.mime !== 'image/jpeg' || !FREE_LICENSE.test(license)) continue;
    if (Number.isNaN(when.getTime()) || when.getUTCFullYear() < 1990 || when.getTime() > Date.now()) continue;
    if (!WIKIMEDIA_IMAGE.test(url)) continue;
    const titleWords = ` ${norm(title)} `;
    const titleNamesIt = wanted.length > 0 && fromName.has(page.pageid) && wanted.every((w) => titleWords.includes(` ${w} `));
    // Always needs a location (they're also "Where am I?" references, and another
    // place can share the name); ones named after this place may be a bit further out.
    const c = page.coordinates?.[0];
    if (!c || typeof c.lat !== 'number' || typeof c.lon !== 'number') continue;
    const place = nearestPlace(trail, { lat: c.lat, lng: c.lon });
    if (!place.id || place.distance > (titleNamesIt ? NAMED_RADIUS_METERS : PHOTO_RADIUS_METERS)) continue;

    const author = stripHtml(String(meta.Artist?.value ?? 'Unknown')).slice(0, 120) || 'Unknown';
    const objectName = stripHtml(String(meta.ObjectName?.value ?? title.replace(/^File:|\.\w+$/g, ''))).slice(0, 120);
    const licenseUrl = String(meta.LicenseUrl?.value ?? '');
    out.push({
      distance: place.distance,
      photo: {
        id: `commons-${page.pageid}`,
        waypointId: place.id,
        trailId: trail.id,
        source: 'official',
        status: 'official',
        capturedAt: when.toISOString(),
        uri: url,
        thumbnailUrl: thumbnailFor(url, Number(info.width) || 0),
        season: seasonOf(when),
        title: isSafeText(objectName, 120) ? objectName : 'Photo',
        attribution: {
          author: isSafeText(author, 120) ? author : 'Unknown',
          license,
          licenseUrl: /^https:\/\/[^\s"<>]+$/.test(licenseUrl) ? licenseUrl : undefined,
          sourceUrl: `https://commons.wikimedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
        },
      },
    });
  }
  return out;
}

/** Flickr licence ids that allow reuse with credit (no "non-commercial" or "no derivatives"). */
export const FLICKR_FREE_LICENSES: Record<string, { name: string; url: string }> = {
  '4': { name: 'CC BY 2.0', url: 'https://creativecommons.org/licenses/by/2.0/' },
  '5': { name: 'CC BY-SA 2.0', url: 'https://creativecommons.org/licenses/by-sa/2.0/' },
  '9': { name: 'CC0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  '10': { name: 'Public domain', url: 'https://creativecommons.org/publicdomain/mark/1.0/' },
};
const FLICKR_IMAGE = /^https:\/\/live\.staticflickr\.com\/[\w/.-]+\.jpg$/;

export function flickrSearchParams(at: LatLng, apiKey: string): Record<string, string> {
  return {
    method: 'flickr.photos.search',
    api_key: apiKey,
    lat: at.lat.toFixed(5),
    lon: at.lng.toFixed(5),
    radius: String(PHOTO_RADIUS_METERS / 1000),
    radius_units: 'km',
    license: Object.keys(FLICKR_FREE_LICENSES).join(','),
    content_types: '0',
    has_geo: '1',
    extras: 'date_taken,geo,owner_name,license,url_n,url_c,tags',
    sort: 'interestingness-desc',
    per_page: '60',
    format: 'json',
    nojsoncallback: '1',
  };
}

function flickrCandidates(trail: Trail, responses: unknown[]): Candidate[] {
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const r of responses) {
    const list = (r as any)?.photos?.photo;
    if (!Array.isArray(list)) continue;
    for (const p of list) {
      const id = String(p?.id ?? '');
      const owner = String(p?.owner ?? '');
      if (!/^\d{1,20}$/.test(id) || !/^[\w@-]{1,40}$/.test(owner) || seen.has(id)) continue;
      const license = FLICKR_FREE_LICENSES[String(p.license)];
      const thumb = String(p.url_n ?? '');
      const full = String(p.url_c ?? p.url_n ?? '');
      if (!license || !FLICKR_IMAGE.test(thumb) || !FLICKR_IMAGE.test(full)) continue;
      const when = new Date(String(p.datetaken ?? '').replace(' ', 'T') + 'Z');
      if (Number.isNaN(when.getTime()) || when.getUTCFullYear() < 1990 || when.getTime() > Date.now()) continue;
      const lat = Number(p.latitude);
      const lng = Number(p.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) continue;
      const place = nearestPlace(trail, { lat, lng });
      if (!place.id || place.distance > PHOTO_RADIUS_METERS) continue;
      const title = stripHtml(String(p.title ?? '')).slice(0, 120);
      const author = stripHtml(String(p.ownername ?? owner)).slice(0, 120);
      if (NOT_A_LANDSCAPE.test(title) || notATrailView(String(p.tags ?? '').split(/\s+/).filter(Boolean))) continue;
      seen.add(id);
      out.push({
        distance: place.distance,
        photo: {
          id: `flickr-${id}`,
          waypointId: place.id,
          trailId: trail.id,
          source: 'official',
          status: 'official',
          capturedAt: when.toISOString(),
          uri: full,
          thumbnailUrl: thumb,
          season: seasonOf(when),
          title: title && isSafeText(title, 120) ? title : 'Photo',
          attribution: {
            author: author && isSafeText(author, 120) ? author : 'Unknown',
            license: license.name,
            licenseUrl: license.url,
            sourceUrl: `https://www.flickr.com/photos/${owner}/${id}`,
          },
        },
      });
    }
  }
  return out;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * Picks which photos to keep: closest first, a few per place. With
 * `balanceSeasons`, takes them round-robin by season, each season getting at
 * most its fair share, so one well-photographed season can't crowd out the
 * others (a trail with only summer photos still gets its full set).
 */
function selectPhotos(candidates: Candidate[], opts: { maxTotal: number; maxPerPlace: number; balanceSeasons: boolean }): LandmarkPhoto[] {
  candidates = [...candidates].sort((a, b) => a.distance - b.distance);
  if (!opts.balanceSeasons) {
    const perPlace = new Map<string, number>();
    const kept: LandmarkPhoto[] = [];
    for (const { photo } of candidates) {
      const n = perPlace.get(photo.waypointId) ?? 0;
      if (n >= opts.maxPerPlace) continue;
      perPlace.set(photo.waypointId, n + 1);
      kept.push(photo);
      if (kept.length >= opts.maxTotal) break;
    }
    return kept;
  }
  // Per season: closest first, a few per place within that season.
  const bySeason = new Map<Season, LandmarkPhoto[]>();
  for (const season of SEASONS) {
    const perPlace = new Map<string, number>();
    const list: LandmarkPhoto[] = [];
    for (const { photo } of candidates) {
      if (photo.season !== season) continue;
      const n = perPlace.get(photo.waypointId) ?? 0;
      if (n >= opts.maxPerPlace) continue;
      perPlace.set(photo.waypointId, n + 1);
      list.push(photo);
    }
    if (list.length) bySeason.set(season, list);
  }
  const share = Math.ceil(opts.maxTotal / Math.max(1, bySeason.size));
  const kept: LandmarkPhoto[] = [];
  for (let round = 0; round < share && kept.length < opts.maxTotal; round++) {
    for (const list of bySeason.values()) {
      if (round < list.length && kept.length < opts.maxTotal) kept.push(list[round]);
    }
  }
  return kept;
}

/**
 * Turns Commons API responses into reference photos for `trail`, each tied
 * to its nearest place. Untrusted input: everything is checked. `name` is
 * the trail's distinctive name: photos from `namedResponses` titled with it
 * may be a bit further out.
 */
export function photosFromCommons(
  trail: Trail,
  responses: unknown[],
  limits: { maxTotal?: number; maxPerPlace?: number; balanceSeasons?: boolean; name?: string | null; namedResponses?: unknown[] } = {},
): LandmarkPhoto[] {
  return selectPhotos(commonsCandidates(trail, responses, limits.name ?? null, limits.namedResponses), {
    maxTotal: limits.maxTotal ?? MAX_PHOTOS_PER_TRAIL,
    maxPerPlace: limits.maxPerPlace ?? MAX_PER_PLACE,
    balanceSeasons: limits.balanceSeasons ?? false,
  });
}

/** Up to 3 spread-out places to search around (start, middle, end). */
function searchPoints(trail: Trail): LatLng[] {
  const wps = trail.waypoints;
  if (wps.length <= MAX_SEARCH_POINTS) return wps.map((w) => w.location);
  return [wps[0], wps[Math.floor(wps.length / 2)], wps[wps.length - 1]].map((w) => w.location);
}

/** The Commons searches for a trail: around its places, and its name in each season. */
export function commonsSearches(trail: Trail): { nearby: Record<string, string>[]; named: Record<string, string>[] } {
  const name = distinctiveName(trail.name);
  return {
    nearby: searchPoints(trail).map((p) => geosearchParams(p)),
    named: name ? SEASONS.map((s) => seasonalSearchParams(name, s)) : [],
  };
}

/** Finds photos near the trail, balanced across seasons. Never throws: a failure means fewer (or no) photos. */
export async function findTrailPhotos(trail: Trail): Promise<LandmarkPhoto[]> {
  const commonsOn = !(fetcher === defaultFetcher && process.env.OFFGRID_TRAIL_PHOTOS === 'off');
  const flickrKey = process.env.OFFGRID_FLICKR_KEY ?? '';
  const flickrOn = flickrFetcher !== defaultFlickr || (!!flickrKey && process.env.OFFGRID_TRAIL_PHOTOS !== 'off');
  const searches = commonsOn ? commonsSearches(trail) : { nearby: [], named: [] };
  const run = (list: Record<string, string>[]) => Promise.allSettled(list.map((p) => call('commons', fetcher, p)));
  const flickrCalls = flickrOn ? searchPoints(trail).map((p) => call('flickr', flickrFetcher, flickrSearchParams(p, flickrKey))) : [];
  const [nearby, named, flickr] = await Promise.all([run(searches.nearby), run(searches.named), Promise.allSettled(flickrCalls)]);
  for (const [label, results] of [['Wikimedia Commons', [...nearby, ...named]], ['Flickr', flickr]] as const) {
    const failed = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    if (failed.length) console.warn(`[${label}] ${failed.length} photo search(es) failed: ${String(failed[0].reason?.message ?? failed[0].reason).slice(0, 120)}`);
  }
  const ok = (rs: PromiseSettledResult<unknown>[]) => rs.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  return selectPhotos(
    [...commonsCandidates(trail, ok(nearby), distinctiveName(trail.name), ok(named)), ...flickrCandidates(trail, ok(flickr))],
    { maxTotal: MAX_PHOTOS_PER_TRAIL, maxPerPlace: MAX_PER_PLACE, balanceSeasons: true },
  );
}
