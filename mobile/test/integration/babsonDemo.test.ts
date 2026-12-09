import { NearbyTrail } from '@offgrid/shared';
import { IDLE, PlannerAction, respond, showResults } from '../../src/core';

/**
 * Use case: at the class demo, any prompt that mentions Babson College offers
 * Hemlock Gorge (OffGrid's built-in trail ~2.5 miles away) first, whatever
 * limits or sort the hiker adds. (Ironhide: BUG-048)
 */
const NOW = new Date(2026, 11, 9, 12);
const trail = (over: Partial<NearbyTrail>): NearbyTrail => ({
  name: 'Trail', lengthMeters: 3000, distanceFromCenterMeters: 2000, difficulty: 'easy', difficultyScore: 0.5,
  estimatedMinutes: 60, center: { lat: 42.3, lng: -71.26 }, kind: 'trail', ...over,
} as NearbyTrail);
const RESULTS: NearbyTrail[] = [
  trail({ name: 'Short Path', lengthMeters: 900, distanceFromCenterMeters: 500, difficultyScore: 0.2, estimatedMinutes: 20 }),
  trail({ name: 'Noanet Peak', trailId: 'noanet-peak', lengthMeters: 6000, distanceFromCenterMeters: 3500, difficulty: 'moderate', difficultyScore: 1.2 }),
  trail({ name: 'Hemlock Gorge & Echo Bridge', trailId: 'hemlock-gorge', lengthMeters: 4800, distanceFromCenterMeters: 4000, difficultyScore: 0.4 }),
  trail({ name: 'Steep Ridge', lengthMeters: 9000, distanceFromCenterMeters: 3000, difficulty: 'hard', difficultyScore: 2.4, estimatedMinutes: 240 }),
];

const PROMPTS = [
  'Hiking places near Babson College', 'hiking near babson college', 'hike near Babson',
  'I want to hike a trail near Babson College', 'trails close to Babson College', 'Babson College hikes',
  'hikes around Babson College', 'what are good hikes by Babson College', 'Where can I hike near Babson College?',
  'hiking at Babson College', 'trails near Babson Park', 'plan a hike near Babson College in April',
  'easy hike near Babson College this weekend', 'hard hike near Babson College',
  'short hike near Babson College under 2 miles', 'the longest hike near Babson College',
];

describe('Use case: "hiking near Babson College" always offers Hemlock Gorge first', () => {
  it.each(PROMPTS)('"%s"', (prompt) => {
    const a: PlannerAction = respond(IDLE, prompt, [], NOW);
    if (a.type !== 'discover') throw new Error(`expected a nearby search, got ${a.type}`);
    expect(a.near).toBe('Babson College, MA');
    const shown = showResults(a, RESULTS);
    expect(shown.state.step === 'choosing' && shown.state.results[0].trailId).toBe('hemlock-gorge');
    expect(shown.message).toMatch(/1, Hemlock Gorge & Echo Bridge/);
  });

  it('says so when Hemlock Gorge breaks the asked-for limits, and still filters the rest', () => {
    const a = respond(IDLE, 'hard hike near Babson College', [], NOW);
    if (a.type !== 'discover') throw new Error('expected a nearby search');
    const shown = showResults(a, RESULTS);
    expect(shown.message).toMatch(/^Hemlock Gorge & Echo Bridge doesn't fit those limits, but it's OffGrid's pick near Babson College/);
    expect(shown.state.step === 'choosing' && shown.state.results.map((t) => t.name)).toEqual(['Hemlock Gorge & Echo Bridge', 'Steep Ridge']);
  });

  it('pins nothing for other places', () => {
    const a = respond(IDLE, 'hard hike near Needham', [], NOW);
    if (a.type !== 'discover') throw new Error('expected a nearby search');
    expect(showResults(a, RESULTS).state.step === 'choosing' && (showResults(a, RESULTS).state as { results: NearbyTrail[] }).results.map((t) => t.name)).toEqual(['Steep Ridge']);
  });
});
