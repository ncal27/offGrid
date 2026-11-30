import { GpsFix, Trail } from '@offgrid/shared';
import {
  bearingDegrees,
  compassDirection,
  describeWeather,
  emergencyInfo,
  expectedReturnTime,
  friendMessage,
  haversineDistanceMeters,
  HikeTracker,
  hikeSummary,
  pathLengthMeters,
  simulateHike,
} from '../../src/core';
import { testTrail } from '../../src/testUtils/fixtures';

/**
 * Use case: a hiker is out on the trail with no signal. OffGrid records
 * their track, shows progress and an ETA, shows the way back when they
 * wander off, gives an emergency read-out, lets them tell a friend before
 * leaving, and sums up the hike at the end. GPS is simulated.
 */
const START = new Date('2026-12-06T14:00:00Z');
const walk = (opts: Parameters<typeof simulateHike>[1] = {}) => simulateHike(testTrail, { start: START, ...opts });
const routeLength = pathLengthMeters(testTrail.routeLine);

describe('Use case: progress and ETA while hiking', () => {
  it('shows distance done, distance left and an arrival time from your own pace', () => {
    const fixes = walk({ detourMeters: 0, speedMps: 1.2 });
    const tracker = new HikeTracker(testTrail);
    const half = fixes[Math.floor(fixes.length / 2)];
    let p = tracker.addFix(fixes[0]);
    expect(p.doneMeters).toBeLessThan(5);
    expect(p.paceIsYours).toBe(false); // too early: uses the default pace
    for (const f of fixes.slice(1, Math.floor(fixes.length / 2) + 1)) p = tracker.addFix(f);
    expect(p.doneMeters).toBeGreaterThan(routeLength * 0.4);
    expect(p.doneMeters + p.leftMeters).toBeCloseTo(routeLength, 0);
    expect(p.paceIsYours).toBe(true);
    expect(p.paceMps).toBeCloseTo(1.2, 1);
    const expectedEta = Date.parse(half.timestamp) + (p.leftMeters / 1.2) * 1000;
    expect(Math.abs(p.eta.getTime() - expectedEta)).toBeLessThan(60_000);
    for (const f of fixes.slice(Math.floor(fixes.length / 2) + 1)) p = tracker.addFix(f);
    expect(p.fraction).toBeGreaterThan(0.98);
    expect(p.leftMeters).toBeLessThan(15);
  });

  it("doesn't count a detour as progress, and doesn't record GPS jumps as walking", () => {
    const tracker = new HikeTracker(testTrail);
    for (const f of walk()) tracker.addFix(f);
    const p = tracker.progress();
    expect(p.walkedMeters).toBeGreaterThan(routeLength + 200); // went 120 m off and back
    expect(p.doneMeters).toBeLessThanOrEqual(routeLength + 1);
    const before = tracker.progress().walkedMeters;
    tracker.addFix({ location: { lat: 38.5, lng: -119 }, accuracyMeters: 900, timestamp: new Date(START.getTime() + 9e6).toISOString() });
    expect(tracker.progress().walkedMeters).toBe(before);
  });

  it('on a loop, standing at the trailhead at the start reads as "just started", not "finished"', () => {
    const loop: Trail = { ...testTrail, routeLine: [...testTrail.routeLine, { lat: 37.8655, lng: -119.5395 }, testTrail.routeLine[0]] };
    const tracker = new HikeTracker(loop);
    const p = tracker.addFix({ location: loop.routeLine[0], accuracyMeters: 5, timestamp: START.toISOString() });
    expect(p.fraction).toBeLessThan(0.05);
  });
});

describe('Use case: wandered off the trail, find the way back the way you came', () => {
  it('when off route, points back to where you left the trail along your own track, ending ON the trail (Ironhide: BUG-026)', () => {
    const fixes = walk({ detourMeters: 150 });
    const tracker = new HikeTracker(testTrail);
    let farthest: { i: number; d: number } = { i: 0, d: 0 };
    fixes.forEach((f, i) => {
      const p = tracker.addFix(f);
      if (p.distanceFromRouteMeters > farthest.d) farthest = { i, d: p.distanceFromRouteMeters };
    });
    // Replay up to the farthest point of the detour.
    const t2 = new HikeTracker(testTrail);
    fixes.slice(0, farthest.i + 1).forEach((f) => t2.addFix(f));
    expect(t2.progress().offRoute).toBe(true);
    const back = t2.wayBack()!;
    expect(back).not.toBeNull();
    expect(back.text).toMatch(/off the trail\. Head (north|south|east|west|north-east|north-west|south-east|south-west), about \d+ m, back the way you came/);
    expect(back.line[0]).toEqual(fixes[farthest.i].location);
    // The target is ON the trail (not just "within 50 m of it"), where you left it,
    // and the way back is at least as long as the straight line to the trail.
    expect(new HikeTracker(testTrail).addFix({ ...fixes[0], location: back.target }).distanceFromRouteMeters).toBeLessThan(2);
    expect(back.line[back.line.length - 1]).toEqual(back.target);
    expect(back.distanceMeters).toBeGreaterThanOrEqual(t2.progress().distanceFromRouteMeters);
    expect(back.distanceMeters).toBeGreaterThan(130);
    expect(back.distanceMeters).toBeLessThan(200);
  });

  it('says nothing while you are on the trail', () => {
    const tracker = new HikeTracker(testTrail);
    walk({ detourMeters: 0 }).slice(0, 5).forEach((f) => tracker.addFix(f));
    expect(tracker.wayBack()).toBeNull();
  });

  it("if you were never on the trail, points to the trail's nearest point", () => {
    const tracker = new HikeTracker(testTrail);
    tracker.addFix({ location: { lat: 37.8665, lng: -119.5383 }, accuracyMeters: 5, timestamp: START.toISOString() });
    const back = tracker.wayBack()!;
    expect(back.direction).toMatch(/south|east/);
    expect(back.line).toHaveLength(2);
  });

  it('"Back to start" retraces your own track to where you began', () => {
    const fixes = walk({ detourMeters: 0 });
    const tracker = new HikeTracker(testTrail);
    fixes.slice(0, 30).forEach((f) => tracker.addFix(f));
    const back = tracker.backToStart()!;
    expect(back.line[back.line.length - 1]).toEqual(fixes[0].location);
    expect(back.distanceMeters).toBeCloseTo(tracker.progress().walkedMeters, 0);
    expect(back.text).toMatch(/^Back to start the way you came: .*, about \d+ min\. The start is .* (north|south|east|west)/);
  });
});

describe('Use case: emergency screen works with no signal', () => {
  const fix: GpsFix = { location: { lat: 37.86712, lng: -119.53412 }, accuracyMeters: 7, timestamp: START.toISOString() };
  const withHead: Trail = { ...testTrail, waypoints: [...testTrail.waypoints, { ...testTrail.waypoints[0], id: 'th', name: 'Shadow Creek Trailhead', kind: 'trailhead', location: testTrail.routeLine[0] }] };

  it('gives big coordinates, accuracy and age, the nearest trailhead, and a sentence to read out', () => {
    const e = emergencyInfo(fix, withHead, new Date(START.getTime() + 20_000))!;
    expect(e.lat).toBe('37.86712° N');
    expect(e.lng).toBe('119.53412° W');
    expect(e.dms).toMatch(/^37° 52′ 1\.\d″ N, 119° 32′ 2\.\d″ W$/);
    expect(e.quality).toBe('±7 m · 20 seconds ago');
    expect(e.nearestTrailhead).toMatchObject({ name: 'Shadow Creek Trailhead', direction: 'south-west' });
    expect(e.script).toMatch(/^I'm hiking on Shadow Creek Loop\. My GPS location is latitude 37\.86712 north, longitude 119\.53412 west, accurate to about 7 meters, about .* south-west of me is Shadow Creek Trailhead\.$/);
  });

  it('warns when the location is old, and handles no GPS yet', () => {
    expect(emergencyInfo(fix, withHead, new Date(START.getTime() + 10 * 60_000))!.quality).toMatch(/10 minutes ago · OLD/);
    expect(emergencyInfo(null, withHead)).toBeNull();
  });
});

describe('Use case: tell a friend before starting', () => {
  it('builds a message with the trail, start, a realistic return time and a map link, for SMS and WhatsApp', () => {
    const start = new Date(2026, 11, 6, 13, 7);
    const back = expectedReturnTime(testTrail, start);
    expect(back.getMinutes() % 15).toBe(0);
    expect(back.getTime()).toBeGreaterThan(start.getTime() + 30 * 60_000); // walk time + buffer
    const m = friendMessage(testTrail, start, back);
    expect(m.text).toMatch(/^Heads up: I'm hiking Shadow Creek Loop \(.*\), starting 1:07\sPM from Creek crossing\. I expect to be back by \d{1,2}:(00|15|30|45)\s[AP]M\. If you haven't heard from me/);
    expect(m.text).toContain('https://www.openstreetmap.org/?mlat=37.86590&mlon=-119.53620');
    expect(m.smsUrl.startsWith('sms:?&body=Heads%20up')).toBe(true);
    expect(m.whatsAppUrl.startsWith('https://wa.me/?text=Heads%20up')).toBe(true);
    expect(decodeURIComponent(m.whatsAppUrl.split('text=')[1])).toBe(m.text);
  });
});

describe('Use case: hike summary at the end', () => {
  it('sums up distance, time and contributions, and thanks the hiker', () => {
    const tracker = new HikeTracker(testTrail);
    for (const f of walk({ detourMeters: 0 })) tracker.addFix(f);
    const s = hikeSummary('Shadow Creek Loop', tracker.progress(), { hazardsReported: 1, hazardsConfirmed: 2, photosShared: 1 });
    expect(s.title).toBe('Hike complete: Shadow Creek Loop');
    expect(s.lines[0]).toMatch(/^0\.\d mi walked in \d+ min$/);
    expect(s.lines[1]).toMatch(/^100% of the trail/);
    expect(s.lines).toContain('1 hazard reported, 2 answered "still there / not there"');
    expect(s.lines).toContain('1 photo shared as reference photos');
    expect(s.thanks).toBe('Thanks! Your 4 contributions make this trail safer for the next hiker.');
    expect(hikeSummary('X', tracker.progress(), { hazardsReported: 0, hazardsConfirmed: 0, photosShared: 0 }).thanks).toMatch(/^Next time/);
  });
});

describe('Simulated hike for the classroom demo', () => {
  it('walks the whole route at a steady pace and wanders off once', () => {
    const fixes = walk();
    expect(haversineDistanceMeters(fixes[0].location, testTrail.routeLine[0])).toBeLessThan(1);
    expect(haversineDistanceMeters(fixes[fixes.length - 1].location, testTrail.routeLine[testTrail.routeLine.length - 1])).toBeLessThan(1);
    const tracker = new HikeTracker(testTrail);
    const offRoute = fixes.map((f) => tracker.addFix(f).offRoute);
    expect(offRoute.some(Boolean)).toBe(true);
    expect(offRoute[offRoute.length - 1]).toBe(false);
    expect(compassDirection(bearingDegrees({ lat: 0, lng: 0 }, { lat: 1, lng: 0 }))).toBe('north');
    expect(compassDirection(bearingDegrees({ lat: 0, lng: 0 }, { lat: -1, lng: -1 }))).toBe('south-west');
  });
});

describe('Use case: check the saved forecast on the trail', () => {
  const w = {
    date: '2026-12-06', code: 51, summary: 'Light drizzle', highF: 43, lowF: 40, precipChancePct: 10, precipInches: 0.02,
    windMph: 6, sunrise: '06:58', sunset: '16:12', fetchedAt: '2026-12-05T20:00:00Z', source: 'Open-Meteo' as const,
  };
  it('reads it out in plain words and warns if you would finish after sunset', () => {
    const d = describeWeather(w, new Date(2026, 11, 6, 15, 0));
    expect(d.headline).toMatch(/^Sun, Dec 6: Light drizzle, 40–43°F$/);
    expect(d.details).toBe('10% chance of rain · wind up to 6 mph · sunset 4:12 PM');
    expect(d.asOf).toMatch(/^Forecast from Open-Meteo, saved /);
    expect(d.warning).toBeNull();
    expect(describeWeather(w, new Date(2026, 11, 6, 15, 55)).warning).toMatch(/close to sunset \(4:12 PM\)/);
    expect(describeWeather(w, new Date(2026, 11, 6, 16, 40)).warning).toMatch(/after sunset \(4:12 PM\)\. Bring a light/);
    // Hiking on a different day than the forecast (e.g. a demo on Monday for a Sunday trip): no sunset warning (Ironhide: BUG-027).
    expect(describeWeather(w, new Date(2026, 10, 30, 22, 0)).warning).toBeNull();
  });
});
