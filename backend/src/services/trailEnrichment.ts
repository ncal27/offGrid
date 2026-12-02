import { difficultyFromElevation, hikingMinutes, Trail } from '@offgrid/shared';
import { addOfficialPhotos, getAllPhotosForTrail } from './landmarkPhotoService';
import { elevationAlong, elevationGrid } from './elevationService';
import { mapBoxFor, mapContextFor } from './mapContext';
import { findTrailPhotos } from './trailPhotoService';
import { getTrailById, updateImportedTrail } from './trailService';

/**
 * Everything that makes a live-added trail more than a line: photos taken
 * near it, its real climb (difficulty and time), an elevation grid for the
 * terrain map, and its surroundings (water, streams, roads). Each comes from
 * a free outside service and any of them can be busy, so whatever is missing
 * is tried again on a later download, at most every 10 minutes per trail.
 */
const RETRY_AFTER_MS = 10 * 60_000;
const lastTried = new Map<string, number>();

export function isMissingDetail(t: Trail): boolean {
  return t.id.startsWith('osm-') && (!t.terrain || !t.context || !t.difficulty || getAllPhotosForTrail(t.id).length === 0);
}

/** Fills in what's missing (in parallel); returns the updated trail. Never throws. */
export async function enrichTrail(trail: Trail, opts: { justAdded?: boolean } = {}): Promise<Trail> {
  const id = trail.id;
  if (!isMissingDetail(trail)) return trail;
  const last = lastTried.get(id);
  // A newly added trail is always tried; later downloads at most every 10 minutes.
  if (!opts.justAdded && last !== undefined && Date.now() - last < RETRY_AFTER_MS) return trail;
  lastTried.set(id, Date.now());
  const [photos, elevation, terrain, context] = await Promise.all([
    getAllPhotosForTrail(id).length === 0 ? findTrailPhotos(trail) : Promise.resolve([]),
    trail.difficulty ? Promise.resolve(null) : elevationAlong(trail.routeLine),
    trail.terrain ? Promise.resolve(null) : elevationGrid(mapBoxFor(trail), 20, 20),
    trail.context ? Promise.resolve(null) : mapContextFor(trail),
  ]);
  if (photos.length) addOfficialPhotos(id, photos);
  const patch: Partial<Trail> = {};
  if (elevation) {
    const rating = difficultyFromElevation(trail.distanceMeters, elevation.gainMeters);
    Object.assign(patch, {
      elevationGainMeters: elevation.gainMeters,
      elevationProfile: elevation.profile,
      difficulty: rating.difficulty,
      difficultyScore: rating.score,
      estimatedMinutes: hikingMinutes(trail.distanceMeters, elevation.gainMeters),
    });
  }
  if (terrain) patch.terrain = terrain;
  if (context) patch.context = context;
  return Object.keys(patch).length ? updateImportedTrail(id, patch) ?? getTrailById(id) ?? trail : trail;
}

/** Test-only: forget when trails were last tried. */
export function _resetEnrichmentForTests(): void {
  lastTried.clear();
}
