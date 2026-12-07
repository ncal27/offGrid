import { LandmarkPhoto, Trail } from '@offgrid/shared';
// Built by `npm run data:featured` (backend/scripts/buildFeaturedTrails.ts) from
// OpenStreetMap, Open-Meteo elevation and Wikimedia Commons. Easy to hard:
import walden from './walden-pond.json';
import noanet from './noanet-peak.json';
import blueHills from './blue-hills-great-blue-hill.json';
import fells from './middlesex-fells-skyline.json';
import wachusett from './wachusett-summit.json';

import { NOT_A_LANDSCAPE } from '../../services/trailPhotoService';

/** Hand-picked list photos: a clear view of each hike. */
const COVER: Record<string, string> = {
  'walden-pond': 'commons-37206380', // the pond in November
  'noanet-peak': 'commons-59643929', // Upper Mill Pond
  'blue-hills-great-blue-hill': 'commons-163603268', // fall foliage from the summit
  'middlesex-fells-skyline': 'commons-108059123', // Sheepfold meadow
  'wachusett-summit': 'commons-54077833', // the peak
};
/** Near the trail but not of it (a highway sign, a close-up of paving, an animal). */
const NOT_OF_THE_TRAIL = new Set(['commons-70068009', 'commons-102058140', 'commons-163603350']); // + a close-up of an animal

const clean = (photos: LandmarkPhoto[]) => photos.filter((p) => !NOT_OF_THE_TRAIL.has(p.id) && !NOT_A_LANDSCAPE.test(p.title ?? ''));
function coverOf(trailId: string, photos: LandmarkPhoto[]): string | undefined {
  return (photos.find((p) => p.id === COVER[trailId]) ?? photos.find((p) => p.season === 'fall') ?? photos[0])?.thumbnailUrl;
}

export const FEATURED: { trail: Trail; photos: LandmarkPhoto[] }[] = [walden, noanet, blueHills, fells, wachusett].map((f) => {
  const photos = clean(f.photos as LandmarkPhoto[]);
  const trail = f.trail as Trail;
  return { trail: { ...trail, coverPhotoUrl: coverOf(trail.id, photos) }, photos };
});
