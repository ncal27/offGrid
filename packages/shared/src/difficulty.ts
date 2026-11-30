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
