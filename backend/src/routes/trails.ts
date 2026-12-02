import { Router } from 'express';
import { isSafeId } from '@offgrid/shared';
import { addImportedTrail, getTrailById, getTrailVersion, searchTrails, toSummary, updateImportedTrail } from '../services/trailService';
import { elevationAlong, elevationGrid } from '../services/elevationService';
import { mapBoxFor, mapContextFor } from '../services/mapContext';
import { difficultyFromElevation, hikingMinutes } from '@offgrid/shared';
import { importTrailByName } from '../services/osmImportService';
import { findNearbyTrails } from '../services/osmNearbyService';
import { buildTripPackage } from '../services/packageService';
import { addOfficialPhotos, getAllPhotosForTrail } from '../services/landmarkPhotoService';
import { findTrailPhotos } from '../services/trailPhotoService';
import { forecastForTrail, parseTripDate } from '../services/weatherService';

export const trailsRouter = Router();

const MAX_SEARCH_QUERY_LENGTH = 100;

/** Every '/:id' route rejects malformed IDs with a 400 before touching any service. */
trailsRouter.param('id', (req, res, next, id) => {
  if (!isSafeId(id)) {
    res.status(400).json({ error: 'invalid_trail_id' });
    return;
  }
  next();
});

trailsRouter.get('/search', (req, res) => {
  const { q, region } = req.query;
  // Arrays (?q=a&q=b) and objects (?q[x]=1) are ignored rather than crashing
  // .toLowerCase(); over-long queries are rejected.
  if (
    (typeof q === 'string' && q.length > MAX_SEARCH_QUERY_LENGTH) ||
    (typeof region === 'string' && region.length > MAX_SEARCH_QUERY_LENGTH)
  ) {
    res.status(400).json({ error: 'search_query_too_long' });
    return;
  }
  const results = searchTrails(
    typeof q === 'string' ? q : undefined,
    typeof region === 'string' ? region : undefined,
  );
  res.json(results);
});

/**
 * "Hiking places near <town>": named trails within a radius, with length,
 * distance, estimated difficulty and time. Rate limited with other writes.
 */
trailsRouter.post('/nearby', async (req, res, next) => {
  try {
    const result = await findNearbyTrails(req.body?.near, req.body?.radiusMiles);
    if (!result.ok) {
      const map = {
        invalid_near: [400, 'invalid_place'],
        invalid_radius: [400, 'invalid_radius'],
        place_not_found: [404, 'place_not_found'],
        upstream_error: [502, 'openstreetmap_unavailable'],
      } as const;
      const [status, error] = map[result.reason];
      res.status(status).json({ error, ...('detail' in result && result.detail ? { detail: result.detail } : {}) });
      return;
    }
    res.json({ near: result.near, radiusMiles: result.radiusMiles, vague: result.vague, results: result.results, ...(result.notice ? { notice: result.notice } : {}) });
  } catch (err) {
    next(err);
  }
});

/**
 * Live import from OpenStreetMap by trail name (class demo: "shout out a
 * trail"). Rate limited with the other write endpoints in app.ts.
 */
trailsRouter.post('/import', async (req, res, next) => {
  try {
    const result = await importTrailByName(req.body?.query, req.body?.near);
    if (!result.ok) {
      const map = {
        invalid_query: [400, 'invalid_trail_query'],
        invalid_near: [400, 'invalid_place'],
        place_not_found: [404, 'place_not_found'],
        not_found: [404, 'trail_not_found_in_openstreetmap'],
        upstream_error: [502, 'openstreetmap_unavailable'],
      } as const;
      const [status, error] = map[result.reason];
      res.status(status).json({ error, ...('detail' in result && result.detail ? { detail: result.detail } : {}) });
      return;
    }
    const added = addImportedTrail(result.trail);
    if (!added.ok) {
      res.status(507).json({ error: 'too_many_imported_trails' });
      return;
    }
    let trail = added.trail;
    const id = trail.id;
    // In parallel, never blocking the import:
    //  - photos taken near the trail (Wikimedia Commons): preview + "Where am I?" references;
    //  - its real climb (USGS elevation), so it's rated easy/moderate/hard like the featured trails.
    //  - the land around it (elevation grid + ponds, streams, roads) for a real map, offline.
    const [photos, elevation, terrain, context] = await Promise.all([
      getAllPhotosForTrail(id).length === 0 ? findTrailPhotos(trail) : Promise.resolve([]),
      trail.difficulty ? Promise.resolve(null) : elevationAlong(trail.routeLine),
      trail.terrain ? Promise.resolve(null) : elevationGrid(mapBoxFor(trail), 20, 20),
      trail.context ? Promise.resolve(null) : mapContextFor(trail),
    ]);
    if (photos.length) addOfficialPhotos(id, photos);
    if (terrain || context) trail = updateImportedTrail(id, { ...(terrain ? { terrain } : {}), ...(context ? { context } : {}) }) ?? trail;
    if (elevation) {
      const rating = difficultyFromElevation(trail.distanceMeters, elevation.gainMeters);
      trail =
        updateImportedTrail(id, {
          elevationGainMeters: elevation.gainMeters,
          elevationProfile: elevation.profile,
          difficulty: rating.difficulty,
          difficultyScore: rating.score,
          estimatedMinutes: hikingMinutes(trail.distanceMeters, elevation.gainMeters),
        }) ?? trail;
    }
    res.status(added.existed ? 200 : 201).json({ ...toSummary(trail), photos: getAllPhotosForTrail(id).length });
  } catch (err) {
    next(err);
  }
});

/**
 * Lightweight check for whether a device's already-downloaded trip package
 * is stale, without requiring a full trail-detail fetch. Registered before
 * '/:id' only for readability; Express would route this correctly either
 * way since '/:id/version' and '/:id' are different path shapes.
 */
trailsRouter.get('/:id/version', (req, res) => {
  const version = getTrailVersion(req.params.id);
  if (version === null) {
    res.status(404).json({ error: 'trail_not_found' });
    return;
  }
  res.json({ trailId: req.params.id, version });
});

trailsRouter.get('/:id', (req, res) => {
  const trail = getTrailById(req.params.id);
  if (!trail) {
    res.status(404).json({ error: 'trail_not_found' });
    return;
  }
  res.json(trail);
});

/**
 * Downloads a trip package. Optional body `{ date: "YYYY-MM-DD" }` (the trip
 * date, default today) adds that day's forecast so it can be read offline.
 */
trailsRouter.post('/:id/package', async (req, res, next) => {
  try {
    const date = parseTripDate(req.body?.date);
    if (date === 'invalid') {
      res.status(400).json({ error: 'invalid_date' });
      return;
    }
    const pkg = buildTripPackage(req.params.id);
    if (!pkg) {
      res.status(404).json({ error: 'trail_not_found' });
      return;
    }
    const { weather, note } = await forecastForTrail(pkg.trail, date ?? new Date().toLocaleDateString('en-CA'));
    res.json({ ...pkg, weather, ...(note ? { weatherNote: note } : {}) });
  } catch (err) {
    next(err);
  }
});
