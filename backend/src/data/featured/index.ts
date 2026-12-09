import { LandmarkPhoto, Trail, Waypoint } from '@offgrid/shared';
// Built by `npm run data:featured` (backend/scripts/buildFeaturedTrails.ts) from
// OpenStreetMap, Open-Meteo elevation and Wikimedia Commons. Easy to hard:
import walden from './walden-pond.json';
import hemlock from './hemlock-gorge.json';
import noanet from './noanet-peak.json';
import blueHills from './blue-hills-great-blue-hill.json';
import fells from './middlesex-fells-skyline.json';
import wachusett from './wachusett-summit.json';
import waldenCurated from './walden-pond.curated.json';

import { NOT_A_LANDSCAPE } from '../../services/trailPhotoService';

/** Hand-picked list photos: a clear view of each hike. */
const COVER: Record<string, string> = {
  'walden-pond': 'commons-37206380', // the pond in November
  'hemlock-gorge': 'commons-2799624', // Echo Bridge
  'noanet-peak': 'commons-59643929', // Upper Mill Pond
  'blue-hills-great-blue-hill': 'commons-163603268', // fall foliage from the summit
  'middlesex-fells-skyline': 'commons-71340209', // the stone tower on the Skyline Trail
  'wachusett-summit': 'commons-54077833', // the peak
};
/**
 * Near the trail but not of it. The built-in photos were checked against their
 * Wikimedia categories with the same rule live photos use (notATrailView,
 * BUG-041) on 2026-12-07: a highway sign, paving, a zoo otter, a dog, a plant
 * close-up, an aerial view and lichen.
 */
const NOT_OF_THE_TRAIL = new Set([
  'commons-70068009', // highway sign
  'commons-102058140', // paving close-up
  'commons-163603350', // otter, Trailside Museum zoo
  'commons-108059123', // "Sheepfold 4": a dog (category Cockapoo)
  'commons-149775997', // bear corn (plant close-up)
  'commons-185085278', // aerial view from a plane
  'commons-30808654', // lichen close-up
]);

const clean = (photos: LandmarkPhoto[]) => photos.filter((p) => !NOT_OF_THE_TRAIL.has(p.id) && !NOT_A_LANDSCAPE.test(p.title ?? ''));
function coverOf(trailId: string, photos: LandmarkPhoto[]): string | undefined {
  return (photos.find((p) => p.id === COVER[trailId]) ?? photos.find((p) => p.season === 'fall') ?? photos[0])?.thumbnailUrl;
}

/**
 * Hand-curated additions, kept out of the generated JSON so a rebuild doesn't
 * lose them: extra places (e.g. Walden's cabin replica), photos picked by hand
 * for "Where am I?", photos moved to the place they really show, and photos
 * removed (train-window shots, solar panels).
 */
interface Curated {
  waypoints: Waypoint[];
  photos: LandmarkPhoto[];
  moves: Record<string, string>;
  remove: string[];
}
const CURATED: Record<string, Curated> = { 'walden-pond': waldenCurated as unknown as Curated };

function withCurated(trail: Trail, photos: LandmarkPhoto[]): { trail: Trail; photos: LandmarkPhoto[] } {
  const c = CURATED[trail.id];
  if (!c) return { trail, photos };
  const gone = new Set(c.remove);
  const known = new Set(photos.map((p) => p.id));
  const merged = [...photos, ...c.photos.filter((p) => !known.has(p.id))]
    .filter((p) => !gone.has(p.id))
    .map((p) => (c.moves[p.id] ? { ...p, waypointId: c.moves[p.id] } : p));
  const waypoints = [...trail.waypoints, ...c.waypoints.filter((w) => !trail.waypoints.some((t) => t.id === w.id))].sort(
    (a, b) => a.distanceFromStartMeters - b.distanceFromStartMeters,
  );
  return { trail: { ...trail, waypoints }, photos: merged };
}

export const FEATURED: { trail: Trail; photos: LandmarkPhoto[] }[] = [walden, hemlock, noanet, blueHills, fells, wachusett].map((f) => {
  const { trail, photos: all } = withCurated(f.trail as Trail, f.photos as LandmarkPhoto[]);
  const photos = clean(all);
  return { trail: { ...trail, coverPhotoUrl: coverOf(trail.id, photos) }, photos };
});
