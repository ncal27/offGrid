import { NearbyTrail } from '@offgrid/shared';
import { applyFilter, describeResults, formatMinutes, IDLE, parseChoice, parseDiscovery, parsePlace, PlannerAction, respond, showResults, sortTrails, tidyTrailName } from '../../src/core';

/**
 * Use case: "I'm looking for a hiking place near Needham." OffGrid lists the
 * named trails within a radius (5 miles by default), ranks them by what the
 * hiker cares about (closest, longest, shortest, easiest, hardest, quickest),
 * and lets them pick one by number or name to plan it.
 */
const trail = (name: string, mi: number, away: number, difficulty: NearbyTrail['difficulty'], score: number): NearbyTrail => ({
  name,
  lengthMeters: mi * 1609.344,
  distanceFromCenterMeters: away * 1609.344,
  difficulty,
  difficultyScore: score,
  estimatedMinutes: (mi / 2) * 60 * (1 + score * 0.1),
  center: { lat: 42.28, lng: -71.23 },
});
const RESULTS = [
  trail('Charles River Peninsula Trail', 1.2, 0.8, 'easy', 0.5),
  trail('Needham Town Forest Loop', 2.6, 1.5, 'moderate', 1.4),
  trail('Noanet Woodlands Caryl Trail', 4.8, 3.9, 'hard', 2.6),
  trail('Rosemary Lake Path', 0.6, 0.4, 'easy', 0.2),
];
const TRAILS = [{ id: 'blue-hills-great-blue-hill', name: 'Blue Hills: Great Blue Hill & Skyline Trail' }];
const NOW = new Date(2026, 10, 25, 12);

describe('Use case: find hiking places near a town, ranked', () => {
  it('recognises "looking for a hiking place near Needham" (5 miles by default)', () => {
    expect(parseDiscovery("I'm looking for a hiking place near Needham")).toEqual({ near: 'Needham, MA', radiusMiles: 5, sort: 'closest' });
  });

  it('picks up a radius and a ranking preference', () => {
    expect(parseDiscovery('find the longest hikes within 3 miles of Dover, Massachusetts')).toMatchObject({ radiusMiles: 3, sort: 'longest' });
    expect(parseDiscovery('any easy trails around Wellesley within 8 km')).toMatchObject({ near: 'Wellesley, MA', radiusMiles: 5, sort: 'easiest' });
    expect(parseDiscovery('trails near Needham within 99 miles')!.radiusMiles).toBe(50); // capped
    expect(parseDiscovery('hiking places near Wellesley within 40 miles')!.radiusMiles).toBe(40); // reaches Wachusett
  });

  it('is not triggered by planning a specific trail', () => {
    expect(parseDiscovery('plan a hike at Rocky Ledges tomorrow')).toBeNull();
  });

  it('asks which town for "near me" (no location yet), then searches there', () => {
    const q = respond(IDLE, 'find hiking spots near me', TRAILS, NOW);
    expect(q.type).toBe('ask');
    const next = respond((q as Extract<PlannerAction, { type: 'ask' }>).state, 'Needham', TRAILS, NOW);
    expect(next).toMatchObject({ type: 'discover', near: 'Needham, MA', radiusMiles: 5 });
  });

  it('ranks by each preference', () => {
    const names = (s: Parameters<typeof sortTrails>[1]) => sortTrails(RESULTS, s).map((t) => t.name.split(' ')[0]);
    expect(names('closest')[0]).toBe('Rosemary');
    expect(names('longest')[0]).toBe('Noanet');
    expect(names('shortest')[0]).toBe('Rosemary');
    expect(names('hardest')[0]).toBe('Noanet');
    expect(names('easiest')[0]).toBe('Rosemary');
    expect(names('quickest')[0]).toBe('Rosemary');
  });

  it('describes the list out loud, with distance, time and difficulty', () => {
    const msg = describeResults(sortTrails(RESULTS, 'longest'), 'Needham, MA', 5, 'longest');
    expect(msg).toMatch(/Here are 4 trails within 5 miles of Needham, MA, longest first\. 1, Noanet Woodlands Caryl Trail: 4\.8 miles, about 3 h, hard/);
    expect(describeResults([], 'Needham, MA', 5, 'closest')).toMatch(/didn't find any named trails within 5 miles/);
    expect(formatMinutes(42)).toBe('40 min');
  });

  it('lets the hiker re-sort and then pick by number, ordinal or name', () => {
    const shown = showResults({ type: 'discover', near: 'Needham, MA', radiusMiles: 5, sort: 'closest', when: { date: null, when: null, season: null } }, RESULTS);
    const hardest = respond(shown.state, 'show me the hardest ones', TRAILS, NOW);
    expect(hardest.type).toBe('show');
    const state = (hardest as Extract<PlannerAction, { type: 'show' }>).state;
    expect(state.results[0].name).toMatch(/Noanet/);
    expect(respond(state, 'number 2', TRAILS, NOW)).toMatchObject({ type: 'pick', trail: { name: state.results[1].name }, near: 'Needham, MA' });
    expect(respond(state, "let's do the first one", TRAILS, NOW)).toMatchObject({ type: 'pick', trail: { name: state.results[0].name } });
    expect(respond(state, 'the Rosemary one', TRAILS, NOW)).toMatchObject({ type: 'pick', trail: { name: 'Rosemary Lake Path' } });
    expect(respond(state, 'number 9', TRAILS, NOW).type).not.toBe('pick'); // out of range
  });

  it('can switch towns from the result list', () => {
    const shown = showResults({ type: 'discover', near: 'Needham, MA', radiusMiles: 5, sort: 'closest', when: { date: null, when: null, season: null } }, RESULTS);
    expect(respond(shown.state, 'what about hiking places near Dover instead', TRAILS, NOW)).toMatchObject({ type: 'discover', near: 'Dover, MA' });
  });

  it('only picks by name on a distinctive word, not "trail" or "path"', () => {
    expect(parseChoice('the trail one', RESULTS)).toBeNull();
  });
});

describe('Use case: featured, well-known trails ranked alongside live results', () => {
  // Featured trails are rated from real elevation (score / 50 puts them on the same 0-3 scale).
  const featured = (name: string, mi: number, difficulty: NearbyTrail['difficulty'], score: number): NearbyTrail => ({
    ...trail(name, mi, 9, difficulty, score),
    trailId: name.toLowerCase().replace(/\W+/g, '-'),
    elevationRated: true,
  });
  const MIXED = [
    featured('Walden Pond Loop', 2.2, 'easy', 0.42),
    featured('Middlesex Fells Skyline Trail', 8, 'hard', 2.66),
    featured('Blue Hills Great Blue Hill', 3.2, 'moderate', 1.26),
    trail('Town Forest Loop', 2.1, 2, 'moderate', 1.1),
    featured('Mount Wachusett Summit Loop', 4.1, 'hard', 2.04),
  ];
  it('"hardest" and "easiest" put the well-known examples in a sensible order', () => {
    expect(sortTrails(MIXED, 'hardest').map((t) => t.name)[0]).toBe('Middlesex Fells Skyline Trail');
    expect(sortTrails(MIXED, 'hardest').map((t) => t.name)[1]).toBe('Mount Wachusett Summit Loop');
    expect(sortTrails(MIXED, 'easiest').map((t) => t.name)[0]).toBe('Walden Pond Loop');
    const levels = new Set(MIXED.filter((t) => t.trailId).map((t) => t.difficulty));
    expect([...levels].sort()).toEqual(['easy', 'hard', 'moderate']);
  });
});

describe('Use case: "a medium trail under 5 miles near the Worcester area"', () => {
  it('understands the place even with "the … area" around it (Ironhide: BUG-034)', () => {
    expect(parseDiscovery("Let's find a medium level trail that's under 5 miles near the Worcester area")!.near).toBe('Worcester, MA');
    expect(parseDiscovery('easy hikes near Concord under 3 miles')!.near).toBe('Concord, MA');
    expect(parseDiscovery('find trails in the Needham region')!.near).toBe('Needham, MA');
  });

  it('reads difficulty and length limits, separately from the search radius', () => {
    const d = parseDiscovery("Let's find a medium level trail that's under 5 miles near the Worcester area")!;
    expect(d.filter).toEqual({ difficulty: 'moderate', maxMiles: 5 });
    expect(d.radiusMiles).toBe(10); // "the … area": a bit wider than a town's 5 miles
    expect(parseDiscovery('hard hikes over 4 miles within 20 miles of Boston')!).toMatchObject({ radiusMiles: 20, filter: { difficulty: 'hard', minMiles: 4 } });
    expect(parseDiscovery('trails near Needham')!.filter).toBeUndefined();
  });

  it('shows only the matching trails, and says so; offers everything if none match', () => {
    const list = [trail('Short Easy', 1.2, 2, 'easy', 0.4), trail('Mid Loop', 3.8, 4, 'moderate', 1.3), trail('Long Mid', 6.5, 3, 'moderate', 1.8), trail('Big One', 9, 5, 'hard', 2.6)];
    const when = { date: null, when: null, season: null };
    const shown = showResults({ type: 'discover', near: 'Worcester, MA', radiusMiles: 10, sort: 'closest', when, filter: { difficulty: 'moderate', maxMiles: 5 } }, list);
    expect(shown.state.results.map((t) => t.name)).toEqual(['Mid Loop']);
    expect(shown.message).toMatch(/^Here is 1 moderate trail under 5 miles within 10 miles of Worcester, MA/);
    const none = showResults({ type: 'discover', near: 'Worcester, MA', radiusMiles: 10, sort: 'closest', when, filter: { difficulty: 'hard', maxMiles: 2 } }, list);
    // Nothing fits: say so, list nothing that breaks the limits (BUG-038); "show all" is offered.
    expect(none.message).toMatch(/^I didn't find any hard trails under 2 miles within 10 miles of Worcester, MA\. .*"show all" to see the 4 I found anyway\.$/);
    expect(none.state.results).toHaveLength(0);
    expect(none.state.unfiltered).toHaveLength(4);
  });
});

describe('Use case: OffGrid knows New England and New York towns and hiking areas', () => {
  it('fixes speech misspellings and adds the right state', () => {
    expect(parsePlace('Worchester')).toBe('Worcester, MA');
    expect(parsePlace('concord new hampshire')).toBe('Concord, NH');
    expect(parsePlace('Stowe')).toBe('Stowe, VT'); // not "Stowe, MA"
    expect(parsePlace('north conway')).toBe('North Conway, NH');
    expect(parsePlace('Lake Placid')).toBe('Lake Placid, NY');
    expect(parsePlace('Bar Harbour')).toBe('Bar Harbor, ME');
    expect(parsePlace('Denver, Colorado')).toBe('Denver, CO'); // outside the list: kept as said
  });

  it('understands hiking areas, each with a sensible search radius', () => {
    expect(parseDiscovery('hikes in the White Mountains')).toMatchObject({ near: 'White Mountains, NH', radiusMiles: 25 });
    expect(parseDiscovery('easy trails near the Berkshires')).toMatchObject({ near: 'Berkshires, MA', radiusMiles: 25, filter: { difficulty: 'easy' } });
    expect(parseDiscovery('hard hikes in the Catskills within 10 miles')).toMatchObject({ near: 'Catskills, NY', radiusMiles: 10 });
    expect(parseDiscovery('trails around the Gunks')).toMatchObject({ near: 'Shawangunks, NY' });
  });
});

describe('Use case: "trails in Western New York" (a vague region)', () => {
  it('understands regions and whole states, not a same-named town (Ironhide: BUG-035)', () => {
    expect(parseDiscovery('trails in Western New York')).toMatchObject({ near: 'Western New York, NY', radiusMiles: 40, sort: 'longest' });
    expect(parseDiscovery('easiest trails in Western New York')!.sort).toBe('easiest'); // asked: kept
    expect(parseDiscovery('trails near Needham')!.sort).toBe('closest'); // a town: closest still makes sense
    expect(parseDiscovery('easy hikes in central mass')).toMatchObject({ near: 'Central Massachusetts, MA', filter: { difficulty: 'easy' } });
    expect(parseDiscovery('hikes in Vermont')).toMatchObject({ near: 'Vermont, VT', radiusMiles: 50 });
  });

  it("lists each trail's town, not a distance from the region's middle", () => {
    const list = [{ ...trail('Niagara Gorge Trail', 3, 25, 'moderate', 1.2), town: 'Niagara Falls, NY' }];
    const when = { date: null, when: null, season: null };
    const shown = showResults({ type: 'discover', near: 'Western New York, NY', radiusMiles: 40, sort: 'closest', when }, list, { vague: true });
    expect(shown.state.vague).toBe(true);
    expect(shown.message).toMatch(/^Here is 1 trail in and around Western New York, NY\. 1, Niagara Gorge Trail \(Niagara Falls, NY\): 3(\.0)? miles/);
    expect(showResults({ type: 'discover', near: 'Needham, MA', radiusMiles: 5, sort: 'closest', when }, list).message).toMatch(/within 5 miles of Needham, MA/);
  });
});

describe('Use case: parks listed while the trail search is down', () => {
  it('says they are parks to be mapped when picked (and they obey the limits by their size estimate)', () => {
    const park = { ...trail('Pleasant Valley Sanctuary', 2.5, 3, 'moderate', 1.1), kind: 'park' as const };
    const when = { date: null, when: null, season: null };
    const shown = showResults({ type: 'discover', near: 'Pittsfield, MA', radiusMiles: 10, sort: 'closest', when, filter: { difficulty: 'moderate', maxMiles: 3 } }, [park]);
    expect(shown.state.results).toHaveLength(1);
    expect(shown.message).toMatch(/^Here is 1 park within 10 miles of Pittsfield, MA.*Pleasant Valley Sanctuary: a park, I'll map a loop and rate it when you pick it/);
  });
});

describe('Use case: "eastern Vermont", "southern Maine": part of a state', () => {
  it('places the search in that part of the state, with a regional radius', () => {
    const vt = parseDiscovery('hikes in Vermont')!;
    const east = parseDiscovery('hikes in eastern Vermont')!;
    expect(east).toMatchObject({ near: 'Eastern Vermont, VT', sort: 'longest' });
    expect(east.radiusMiles).toBeLessThan(vt.radiusMiles);
  });
});

describe('Use case: limits in the request are obeyed, with only a small buffer (Ironhide: BUG-038)', () => {
  const when = { date: null, when: null, season: null };
  it('understands a range of lengths', () => {
    for (const said of ['a hike in northern New Hampshire between 7 and 10 miles', 'northern New Hampshire, 7 to 10 miles', 'hikes in northern New Hampshire 7-10 miles long', 'something from seven to ten miles in northern New Hampshire']) {
      expect({ said, f: parseDiscovery(said)?.filter }).toEqual({ said, f: { minMiles: 7, maxMiles: 10 } });
    }
    expect(parseDiscovery('trails within 20 miles of Worcester')!.filter).toBeUndefined(); // a radius, not a length
  });

  it('keeps only trails within the limits, allowing 10% or half a mile, whichever is more', () => {
    const list = [6.2, 6.6, 8, 10.9, 11.2, 14, 17, 20.5].map((mi) => trail(`T${mi}`, mi, 3, 'moderate', 1.2)); // 7 - 0.7 = 6.3; 10 + 1 = 11
    const f = { minMiles: 7, maxMiles: 10 };
    expect(applyFilter(list, f).map((t) => t.name)).toEqual(['T6.6', 'T8', 'T10.9']);
  });

  it('parks obey the limits too (by their size estimate)', () => {
    const park = (mi: number) => ({ ...trail(`Park${mi}`, mi, 3, 'moderate', 1.2), kind: 'park' as const });
    expect(applyFilter([park(3), park(8)], { minMiles: 7, maxMiles: 10 }).map((t) => t.name)).toEqual(['Park8']);
  });

  it("when nothing fits, says so instead of listing trails that break the limits; \"show all\" shows them", () => {
    const list = [14, 17, 20].map((mi) => trail(`Long${mi}`, mi, 3, 'hard', 2.5));
    const shown = showResults({ type: 'discover', near: 'Northern New Hampshire, NH', radiusMiles: 30, sort: 'longest', when, filter: { minMiles: 7, maxMiles: 10 } }, list, { vague: true });
    expect(shown.state.results).toEqual([]);
    expect(shown.message).toMatch(/^I didn't find any trails over 7 miles and under 10 miles in and around Northern New Hampshire, NH\. .*bigger area.*"show all"/);
    const all = respond(shown.state, 'show all', [], new Date());
    expect(all).toMatchObject({ type: 'show' });
    expect((all as { state: { results: unknown[] } }).state.results).toHaveLength(3);
  });
});

describe('Use case: trail names read cleanly in results', () => {
  it("drops OpenStreetMap blaze shorthand like '(blue rctgl.)' for display, keeps real names", () => {
    expect(tidyTrailName('East Side Trail (blue rctgl.)')).toBe('East Side Trail');
    expect(tidyTrailName('Skyline Trail (Blue Blazes)')).toBe('Skyline Trail');
    expect(tidyTrailName('Pond Loop (white dot)')).toBe('Pond Loop');
    expect(tidyTrailName('Walden Pond Loop')).toBe('Walden Pond Loop');
    expect(tidyTrailName('Bay Circuit Trail (Section 3)')).toBe('Bay Circuit Trail (Section 3)');
    expect(tidyTrailName('Red Dot Trail')).toBe('Red Dot Trail');
    const list = [{ name: 'East Side Trail (blue rctgl.)', lengthMeters: 4000, distanceFromCenterMeters: 900, difficulty: 'moderate', difficultyScore: 3, estimatedMinutes: 90, center: { lat: 42.27, lng: -71.8 } } as NearbyTrail];
    const text = describeResults(list, 'Worcester, MA', 5, 'closest');
    expect(text).toContain('1, East Side Trail: 2.5 miles');
    expect(text).not.toContain('rctgl');
  });
});

describe('Use case: "hiking places near Babson College" shows the built-in trails first', () => {
  const t = (name: string, away: number, extra: Partial<NearbyTrail> = {}) =>
    ({ name, lengthMeters: 3000, distanceFromCenterMeters: away, difficulty: 'easy', difficultyScore: 0.5, estimatedMinutes: 60, center: { lat: 42.3, lng: -71.26 }, ...extra }) as NearbyTrail;
  const list = [t('Sudbury Aqueduct Path', 600), t('Esker Trail', 1100), t('Hemlock Gorge & Echo Bridge', 3900, { trailId: 'hemlock-gorge' }), t('Long Ridge', 9000, { lengthMeters: 9000 })];

  it('nearest-first puts OffGrid\'s built-in trails at the top and says so', () => {
    const sorted = sortTrails(list, 'closest');
    expect(sorted.map((x) => x.name)).toEqual(['Hemlock Gorge & Echo Bridge', 'Sudbury Aqueduct Path', 'Esker Trail', 'Long Ridge']);
    expect(describeResults(sorted, 'Babson College, MA', 5, 'closest')).toMatch(/built-in trails first, then closest first\. 1, Hemlock Gorge & Echo Bridge/);
  });

  it('an explicit sort ("longest") keeps strict order', () => {
    expect(sortTrails(list, 'longest')[0].name).toBe('Long Ridge');
  });
});
