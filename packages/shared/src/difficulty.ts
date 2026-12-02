import type { TrailDifficulty } from './types';

/**
 * Trail difficulty from distance and elevation gain, using the Shenandoah
 * National Park rating (a widely used, published formula):
 *
 *   score = sqrt(elevation gain in feet × 2 × distance in miles)
 *
 * Under 50 is easy, 50 to under 100 moderate, 100 and up hard (Shenandoah
 * splits 100+ further into "moderately strenuous" / "strenuous" / "very
 * strenuous"). Needs real elevation gain; trails without it (live
 * OpenStreetMap imports) use the length-based estimate instead.
 */
export function difficultyFromElevation(distanceMeters: number, gainMeters: number): { score: number; difficulty: TrailDifficulty } {
  const miles = Math.max(0, distanceMeters) / 1609.344;
  const feet = Math.max(0, gainMeters) * 3.28084;
  const score = Math.round(Math.sqrt(feet * 2 * miles) * 10) / 10;
  return { score, difficulty: score < 50 ? 'easy' : score < 100 ? 'moderate' : 'hard' };
}

/**
 * Hiking time: 2 mph on the flat plus 30 minutes per 1,000 ft of climbing
 * (a common rule of thumb, a gentler cousin of Naismith's rule).
 */
export function hikingMinutes(distanceMeters: number, gainMeters: number): number {
  const miles = Math.max(0, distanceMeters) / 1609.344;
  const feet = Math.max(0, gainMeters) * 3.28084;
  return Math.round((miles / 2) * 60 + (feet / 1000) * 30);
}

/** "a medium trail between 7 and 10 miles": limits from a request. */
export interface TrailFilter {
  difficulty?: TrailDifficulty;
  maxMiles?: number;
  minMiles?: number;
}

/**
 * Whether a trail is within the asked-for limits. Lengths get a small buffer,
 * 10% or half a mile, whichever is more ("under 10 miles" allows up to 11),
 * never more: limits are obeyed (BUG-038).
 */
export function withinLimits(lengthMeters: number, difficulty: TrailDifficulty | undefined, f?: TrailFilter): boolean {
  if (!f) return true;
  const miles = lengthMeters / 1609.344;
  const slack = (limit: number) => Math.max(0.5, limit * 0.1);
  if (f.maxMiles !== undefined && miles > f.maxMiles + slack(f.maxMiles)) return false;
  if (f.minMiles !== undefined && miles < f.minMiles - slack(f.minMiles)) return false;
  if (f.difficulty && difficulty !== f.difficulty) return false;
  return true;
}

/** Validates limits sent by the app (untrusted). */
export function sanitizeFilter(raw: unknown): TrailFilter | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const f: TrailFilter = {};
  const miles = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 200 ? v : undefined);
  if (miles(r.maxMiles) !== undefined) f.maxMiles = miles(r.maxMiles);
  if (miles(r.minMiles) !== undefined) f.minMiles = miles(r.minMiles);
  if (r.difficulty === 'easy' || r.difficulty === 'moderate' || r.difficulty === 'hard') f.difficulty = r.difficulty;
  return Object.keys(f).length ? f : undefined;
}
