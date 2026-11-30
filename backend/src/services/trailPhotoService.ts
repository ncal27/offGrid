import { isSafeText, LandmarkPhoto, LatLng, seasonOf, Trail } from '@offgrid/shared';
import { haversineDistanceMeters } from '../geo';

/**
 * Free-licensed Wikimedia Commons photos taken near a trail, so any trail
 * (not just the hand-built Blue Hills one) gets a photo preview when it's
 * planned, and those photos ship in the trip package as reference photos
 * for offline "Where am I?".
 *
 * Only photos with a free licence, a capture date, a location within
 * PHOTO_RADIUS_METERS of one of the trail's places, and an image on
 * Wikimedia's own hosts are kept. Credit (author, licence, link) is kept and
 * shown. If Commons is busy or down, the trail simply has no photos: it never
 * stops a trail from being added.
 */
export const COMMONS_API_URL = process.env.OFFGRID_COMMONS_URL ?? 'https://commons.wikimedia.org/w/api.php';
export const PHOTO_RADIUS_METERS = 600;
export const MAX_PHOTOS_PER_TRAIL = 8;
const MAX_PER_PLACE = 3;
const MAX_SEARCH_POINTS = 3;
const REQUEST_TIMEOUT_MS = 10_000;
const UA = 'OffGrid-student-project/1.0 (class demo)';

export const FREE_LICENSE = /^(CC0|CC BY(-SA)? [\d.]+|CC BY(-SA)?|Public domain|PD.*)$/i;
export const NOT_A_LANDSCAPE = /iNaturalist|\.(svg|tiff?|pdf|gif)$|map|logo|diagram|chart|plan of/i;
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
 * A ~500px thumbnail URL for a Commons image. Wikimedia caps `iiurlwidth` at
 * the original's width (and returns the original file when it's small), so
 * don't assume a size: assuming "1024px" left full-size images as
 * "thumbnails" (BUG-021).
 */
export function thumbnailFor(url: string, originalWidth: number): string {
  if (/\/\d+px-/.test(url)) return url.replace(/\/\d+px-/, '/500px-');
  if (!originalWidth || originalWidth <= 500) return url; // already small
  const m = /^(https:\/\/upload\.wikimedia\.org\/wikipedia\/commons)\/([0-9a-f]\/[0-9a-f]{2})\/([^?/]+)/.exec(url);
  return m ? `${m[1]}/thumb/${m[2]}/${m[3]}/500px-${m[3]}` : url;
}

/** One Commons API call (geosearch around a point). Replaceable in tests. */
export type CommonsFetcher = (params: Record<string, string>) => Promise<unknown>;

const defaultFetcher: CommonsFetcher = async (params) => {
  const res = await fetch(`${COMMONS_API_URL}?${new URLSearchParams(params)}`, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};
let fetcher: CommonsFetcher = defaultFetcher;

/** Test-only: replace the Commons call with canned responses. */
export function _setCommonsFetcherForTests(f: CommonsFetcher | null): void {
  fetcher = f ?? defaultFetcher;
}

export function geosearchParams(at: LatLng): Record<string, string> {
  return {
    action: 'query',
    format: 'json',
    generator: 'geosearch',
    ggscoord: `${at.lat.toFixed(5)}|${at.lng.toFixed(5)}`,
    ggsradius: String(PHOTO_RADIUS_METERS),
    ggslimit: '30',
    ggsnamespace: '6',
    prop: 'imageinfo|coordinates',
    iiprop: 'url|extmetadata|mime|size',
    iiurlwidth: '1024',
    iiextmetadatafilter: 'DateTimeOriginal|Artist|LicenseShortName|LicenseUrl|ObjectName',
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Turns Commons API responses into reference photos for `trail`, each tied
 * to its nearest place. Untrusted input: everything is checked.
 */
export function photosFromCommons(
  trail: Trail,
  responses: unknown[],
  limits: { maxTotal?: number; maxPerPlace?: number } = {},
): LandmarkPhoto[] {
  const maxTotal = limits.maxTotal ?? MAX_PHOTOS_PER_TRAIL;
  const maxPerPlace = limits.maxPerPlace ?? MAX_PER_PLACE;
  const pages = new Map<number, any>();
  for (const r of responses) {
    const found = (r as any)?.query?.pages;
    if (found && typeof found === 'object') {
      for (const p of Object.values<any>(found)) if (Number.isInteger(p?.pageid)) pages.set(p.pageid, p);
    }
  }
  const candidates: { photo: LandmarkPhoto; distance: number }[] = [];
  for (const page of pages.values()) {
    const title = typeof page.title === 'string' ? page.title : '';
    if (!title || NOT_A_LANDSCAPE.test(title)) continue;
    const info = page.imageinfo?.[0];
    const meta = info?.extmetadata ?? {};
    const license = stripHtml(String(meta.LicenseShortName?.value ?? ''));
    const when = new Date(stripHtml(String(meta.DateTimeOriginal?.value ?? '')).replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3'));
    const url = typeof info?.thumburl === 'string' ? info.thumburl : '';
    if (info?.mime !== 'image/jpeg' || !FREE_LICENSE.test(license)) continue;
    if (Number.isNaN(when.getTime()) || when.getUTCFullYear() < 1990 || when.getTime() > Date.now()) continue;
    if (!WIKIMEDIA_IMAGE.test(url)) continue;
    const c = page.coordinates?.[0];
    if (!c || typeof c.lat !== 'number' || typeof c.lon !== 'number') continue;

    let best = Infinity;
    let waypointId = '';
    for (const wp of trail.waypoints) {
      const d = haversineDistanceMeters({ lat: c.lat, lng: c.lon }, wp.location);
      if (d < best) [best, waypointId] = [d, wp.id];
    }
    if (!waypointId || best > PHOTO_RADIUS_METERS) continue;

    const author = stripHtml(String(meta.Artist?.value ?? 'Unknown')).slice(0, 120) || 'Unknown';
    const name = stripHtml(String(meta.ObjectName?.value ?? title.replace(/^File:|\.\w+$/g, ''))).slice(0, 120);
    const licenseUrl = String(meta.LicenseUrl?.value ?? '');
    candidates.push({
      distance: best,
      photo: {
        id: `commons-${page.pageid}`,
        waypointId,
        trailId: trail.id,
        source: 'official',
        status: 'official',
        capturedAt: when.toISOString(),
        uri: url,
        thumbnailUrl: thumbnailFor(url, Number(info.width) || 0),
        season: seasonOf(when),
        title: isSafeText(name, 120) ? name : 'Photo',
        attribution: {
          author: isSafeText(author, 120) ? author : 'Unknown',
          license,
          licenseUrl: /^https:\/\/[^\s"<>]+$/.test(licenseUrl) ? licenseUrl : undefined,
          sourceUrl: `https://commons.wikimedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
        },
      },
    });
  }
  // Closest first, a few per place, so the preview isn't 8 shots of one bench.
  candidates.sort((a, b) => a.distance - b.distance);
  const perPlace = new Map<string, number>();
  const kept: LandmarkPhoto[] = [];
  for (const { photo } of candidates) {
    const n = perPlace.get(photo.waypointId) ?? 0;
    if (n >= maxPerPlace) continue;
    perPlace.set(photo.waypointId, n + 1);
    kept.push(photo);
    if (kept.length >= maxTotal) break;
  }
  return kept;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Up to 3 spread-out places to search around (start, middle, end). */
function searchPoints(trail: Trail): LatLng[] {
  const wps = trail.waypoints;
  if (wps.length <= MAX_SEARCH_POINTS) return wps.map((w) => w.location);
  return [wps[0], wps[Math.floor(wps.length / 2)], wps[wps.length - 1]].map((w) => w.location);
}

/** Finds photos near the trail. Never throws: a Commons failure means no photos. */
export async function findTrailPhotos(trail: Trail): Promise<LandmarkPhoto[]> {
  if (fetcher === defaultFetcher && process.env.OFFGRID_TRAIL_PHOTOS === 'off') return [];
  const results = await Promise.allSettled(searchPoints(trail).map((p) => fetcher(geosearchParams(p))));
  const failed = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
  if (failed.length) console.warn(`[Wikimedia Commons] ${failed.length} photo search(es) failed: ${String(failed[0].reason?.message ?? failed[0].reason).slice(0, 120)}`);
  return photosFromCommons(
    trail,
    results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : [])),
  );
}
