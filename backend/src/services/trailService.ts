import { Trail, TrailSummary } from '@offgrid/shared';
import { trailsById as fixtureTrailsById } from '../data/fixtures';

/**
 * Mutable in-memory copy of the fixture trails (same seed/reset pattern as
 * landmarkPhotoService), so version bumps used to exercise the update-check
 * flow don't permanently mutate the fixture module itself across test runs.
 */
function seedTrails(): Map<string, Trail> {
  const map = new Map<string, Trail>();
  for (const [id, trail] of Object.entries(fixtureTrailsById)) {
    map.set(id, { ...trail });
  }
  return map;
}

let trailsById = seedTrails();

export function searchTrails(query?: string, region?: string): TrailSummary[] {
  return [...trailsById.values()]
    .filter((t) => !query || t.name.toLowerCase().includes(query.toLowerCase()))
    .filter((t) => !region || t.region === region)
    .map(toSummary);
}

/** The list-view fields of a trail (no route geometry). Featured trails carry their rating. */
export function toSummary(t: Trail): TrailSummary {
  const { id, name, region, distanceMeters, elevationGainMeters, dataSource, featured, town, difficulty, difficultyScore, estimatedMinutes, blurb, coverPhotoUrl } = t;
  return {
    id,
    name,
    region,
    distanceMeters,
    elevationGainMeters,
    dataSource,
    ...(featured ? { featured, town, blurb, ...(coverPhotoUrl ? { coverPhotoUrl } : {}) } : {}),
    ...(difficulty ? { difficulty, difficultyScore, estimatedMinutes } : {}),
  };
}

/** OffGrid's built-in, well-known trails. */
export function featuredTrails(): Trail[] {
  return [...trailsById.values()].filter((t) => t.featured);
}

export function getTrailById(id: string): Trail | null {
  return trailsById.get(id) ?? null;
}

export function getTrailVersion(id: string): number | null {
  return trailsById.get(id)?.version ?? null;
}

/**
 * Stands in for whatever real event would bump a trail's official version —
 * a re-survey, a corrected route line, new waypoints. Lets the update-check
 * flow be exercised end to end without a real content pipeline existing yet.
 */
export function bumpTrailVersion(id: string): number | null {
  const trail = trailsById.get(id);
  if (!trail) return null;
  const updated: Trail = { ...trail, version: trail.version + 1 };
  trailsById.set(id, updated);
  return updated.version;
}

/** Cap on trails added by live OpenStreetMap import, so imports can't grow memory without bound. */
export const MAX_IMPORTED_TRAILS = 50;

export type AddTrailResult = { ok: true; trail: Trail; existed: boolean } | { ok: false; reason: 'too_many_trails' };

/** Adds a trail imported at runtime (osmImportService). Re-importing the same trail returns the existing copy. */
export function addImportedTrail(trail: Trail): AddTrailResult {
  const existing = trailsById.get(trail.id);
  if (existing) return { ok: true, trail: existing, existed: true };
  const imported = [...trailsById.values()].filter((t) => t.id.startsWith('osm-')).length;
  if (imported >= MAX_IMPORTED_TRAILS) return { ok: false, reason: 'too_many_trails' };
  trailsById.set(trail.id, trail);
  return { ok: true, trail, existed: false };
}

/** Adds what was learned after import (real elevation, rating) to an imported trail. */
export function updateImportedTrail(id: string, patch: Partial<Trail>): Trail | null {
  const t = trailsById.get(id);
  if (!t || !id.startsWith('osm-')) return null;
  const updated = { ...t, ...patch, id: t.id };
  trailsById.set(id, updated);
  return updated;
}

/** Test-only helper to reset in-memory state between test cases. */
export function _resetForTests(): void {
  trailsById = seedTrails();
}
