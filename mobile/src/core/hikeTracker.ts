import { GpsFix, LatLng, Trail, TripWeather } from '@offgrid/shared';
import { haversineDistanceMeters } from './geo';

/**
 * Everything the app needs while someone is actually hiking, all offline:
 * the GPS track they've walked, progress and ETA, the way back when they're
 * off route, an emergency read-out, the "tell a friend" message, the
 * end-of-hike summary, and a simulated walk for demos.
 *
 * Pure logic, no device APIs: the app feeds it GpsFixes (from expo-location,
 * or from simulateHike() for the classroom demo).
 */

/** Average hiking pace used until we have a few minutes of the hiker's own (~2 mph). */
export const DEFAULT_PACE_MPS = 0.9;
/** Off the trail by more than this counts as off route (matches OfflineNavigator). */
export const OFF_ROUTE_METERS = 50;
/** Fixes worse than this are ignored for the track (a wild GPS jump isn't a walk). */
const MAX_ACCURACY_METERS = 60;
/** Ignore jitter: a new track point needs to be this far from the last. */
const MIN_STEP_METERS = 5;
/** Pace is measured over this recent window. */
const PACE_WINDOW_MS = 10 * 60_000;
const MIN_PACE_SAMPLE_MS = 3 * 60_000;

// ---- small geometry helpers ------------------------------------------------

/** Initial bearing from a to b, degrees clockwise from north (0–360). */
export function bearingDegrees(a: LatLng, b: LatLng): number {
  const r = Math.PI / 180;
  const y = Math.sin((b.lng - a.lng) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lng - a.lng) * r);
  return ((Math.atan2(y, x) / r) % 360 + 360) % 360;
}

const DIRECTIONS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export function compassDirection(bearing: number): string {
  return DIRECTIONS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];
}

export function pathLengthMeters(line: LatLng[]): number {
  let d = 0;
  for (let i = 1; i < line.length; i++) d += haversineDistanceMeters(line[i - 1], line[i]);
  return d;
}

/** Closest point on segment a→b to p (flat-earth approximation, fine at trail scale). */
function projectOnSegment(p: LatLng, a: LatLng, b: LatLng): { point: LatLng; t: number } {
  const k = Math.cos((p.lat * Math.PI) / 180);
  const ax = a.lng * k, ay = a.lat, bx = b.lng * k, by = b.lat, px = p.lng * k, py = p.lat;
  const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / len2));
  return { point: { lat: a.lat + t * (b.lat - a.lat), lng: a.lng + t * (b.lng - a.lng) }, t };
}

export const formatDistance = (meters: number): string =>
  meters < 160 ? `${Math.round(meters)} m` : `${(meters / 1609.344).toFixed(meters < 16093 ? 1 : 0)} mi`;

export const formatDuration = (ms: number): string => {
  const min = Math.max(0, Math.round(ms / 60_000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
};

export const formatClock = (d: Date): string => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

// ---- the tracker -------------------------------------------------------------

export interface HikeProgress {
  /** Distance covered along the trail's main route. */
  doneMeters: number;
  leftMeters: number;
  totalMeters: number;
  /** 0–1 */
  fraction: number;
  /** Distance actually walked (the GPS track), including detours. */
  walkedMeters: number;
  elapsedMs: number;
  /** Metres per second used for the ETA. */
  paceMps: number;
  /** True once the pace comes from the hiker's own walking, not the default. */
  paceIsYours: boolean;
  eta: Date;
  offRoute: boolean;
  distanceFromRouteMeters: number;
}

export interface WayBack {
  /** Where to head: the last point where you were on the trail (the way you came). */
  target: LatLng;
  distanceMeters: number;
  bearing: number;
  direction: string;
  /** The track you walked since leaving the trail, reversed: follow it back. */
  line: LatLng[];
  /** Plain-language instruction. */
  text: string;
}

export interface BackToStart {
  /** The track you walked, reversed, from here to where you started. */
  line: LatLng[];
  distanceMeters: number;
  /** Straight-line distance and direction to the start, for orientation. */
  straightMeters: number;
  direction: string;
  estimatedMs: number;
  text: string;
}

export class HikeTracker {
  private readonly track: GpsFix[] = [];
  private onRouteFlags: boolean[] = [];
  private readonly cumulative: number[];
  private readonly total: number;
  private lastAlong = 0;
  private lastFix: GpsFix | null = null;
  private lastDistanceFromRoute = 0;

  constructor(private readonly trail: Trail, private readonly now: () => Date = () => new Date()) {
    this.cumulative = [0];
    for (let i = 1; i < trail.routeLine.length; i++) {
      this.cumulative.push(this.cumulative[i - 1] + haversineDistanceMeters(trail.routeLine[i - 1], trail.routeLine[i]));
    }
    this.total = this.cumulative[this.cumulative.length - 1] ?? 0;
  }

  get started(): boolean {
    return this.track.length > 0;
  }

  /** The walked track (for drawing). */
  get line(): LatLng[] {
    return this.track.map((f) => f.location);
  }

  get latestFix(): GpsFix | null {
    return this.lastFix;
  }

  get startedAt(): Date | null {
    return this.track.length ? new Date(this.track[0].timestamp) : null;
  }

  /** The closest point on the trail (main route or any side trail). */
  private nearestTrailPoint(p: LatLng): LatLng {
    let best = this.trail.routeLine[0] ?? p;
    let bestD = haversineDistanceMeters(p, best);
    for (const line of [this.trail.routeLine, ...(this.trail.branches ?? []).map((b) => b.line)]) {
      for (let i = 0; i < line.length - 1; i++) {
        const q = projectOnSegment(p, line[i], line[i + 1]).point;
        const d = haversineDistanceMeters(p, q);
        if (d < bestD) [best, bestD] = [q, d];
      }
    }
    return best;
  }

  /** Distance from the trail (main route or any side trail). */
  private distanceFromTrail(p: LatLng): number {
    let best = Infinity;
    for (const line of [this.trail.routeLine, ...(this.trail.branches ?? []).map((b) => b.line)]) {
      for (let i = 0; i < line.length - 1; i++) {
        best = Math.min(best, haversineDistanceMeters(p, projectOnSegment(p, line[i], line[i + 1]).point));
      }
      if (line.length === 1) best = Math.min(best, haversineDistanceMeters(p, line[0]));
    }
    return best;
  }

  /**
   * How far along the main route this point is. Searches only from a little
   * behind the last known progress, so on a loop (start = end) standing at
   * the trailhead early on reads as "just started", not "finished".
   */
  private alongRoute(p: LatLng): { along: number; distance: number } {
    const line = this.trail.routeLine;
    let best = { along: this.lastAlong, distance: Infinity };
    for (let i = 0; i < line.length - 1; i++) {
      if (this.cumulative[i + 1] < this.lastAlong - 150) continue;
      const { point, t } = projectOnSegment(p, line[i], line[i + 1]);
      const d = haversineDistanceMeters(p, point);
      if (d < best.distance - 1) best = { along: this.cumulative[i] + t * (this.cumulative[i + 1] - this.cumulative[i]), distance: d };
    }
    return best;
  }

  /** Feed every GPS fix here. Returns the updated progress. */
  addFix(fix: GpsFix): HikeProgress {
    this.lastFix = fix;
    const fromTrail = this.distanceFromTrail(fix.location);
    this.lastDistanceFromRoute = fromTrail;
    const onRoute = fromTrail <= OFF_ROUTE_METERS;
    if (fix.accuracyMeters <= MAX_ACCURACY_METERS) {
      const prev = this.track[this.track.length - 1];
      if (!prev || haversineDistanceMeters(prev.location, fix.location) >= MIN_STEP_METERS) {
        this.track.push(fix);
        this.onRouteFlags.push(onRoute);
      } else if (onRoute) {
        this.onRouteFlags[this.onRouteFlags.length - 1] = true;
      }
      if (onRoute) {
        const { along, distance } = this.alongRoute(fix.location);
        if (distance <= OFF_ROUTE_METERS) this.lastAlong = along;
      }
    }
    return this.progress();
  }

  /** Recent walking speed, or the default until there are a few minutes of data. */
  private pace(): { mps: number; yours: boolean } {
    if (this.track.length < 2) return { mps: DEFAULT_PACE_MPS, yours: false };
    const end = Date.parse(this.track[this.track.length - 1].timestamp);
    let i = this.track.length - 1;
    while (i > 0 && end - Date.parse(this.track[i - 1].timestamp) <= PACE_WINDOW_MS) i--;
    const span = end - Date.parse(this.track[i].timestamp);
    if (span < MIN_PACE_SAMPLE_MS) return { mps: DEFAULT_PACE_MPS, yours: false };
    const walked = pathLengthMeters(this.track.slice(i).map((f) => f.location));
    const mps = walked / (span / 1000);
    // Stopped for lunch? Don't predict "never". Sprinting GPS noise? Cap it.
    return { mps: Math.min(2, Math.max(0.3, mps)), yours: true };
  }

  progress(): HikeProgress {
    const left = Math.max(0, this.total - this.lastAlong);
    const { mps, yours } = this.pace();
    const now = this.lastFix ? new Date(this.lastFix.timestamp) : this.now();
    const start = this.startedAt ?? now;
    return {
      doneMeters: this.lastAlong,
      leftMeters: left,
      totalMeters: this.total,
      fraction: this.total ? this.lastAlong / this.total : 0,
      walkedMeters: pathLengthMeters(this.line),
      elapsedMs: now.getTime() - start.getTime(),
      paceMps: mps,
      paceIsYours: yours,
      eta: new Date(now.getTime() + (left / mps) * 1000),
      offRoute: this.lastFix ? this.lastDistanceFromRoute > OFF_ROUTE_METERS : false,
      distanceFromRouteMeters: this.lastDistanceFromRoute,
    };
  }

  /**
   * When off route: the way back the way you came, to the last point where
   * you were on the trail. If you were never on it (started off-trail), the
   * nearest point of the trail. Null when you're on the trail.
   */
  wayBack(): WayBack | null {
    const here = this.lastFix?.location;
    if (!here || this.lastDistanceFromRoute <= OFF_ROUTE_METERS) return null;
    const lastOn = this.onRouteFlags.lastIndexOf(true);
    let target: LatLng;
    let line: LatLng[];
    if (lastOn >= 0) {
      // Retrace your steps to where you were last near the trail, then step
      // onto the trail itself ("near" means within 50 m, which isn't on it).
      const rejoin = this.track[lastOn].location;
      target = this.nearestTrailPoint(rejoin);
      line = [here, ...this.track.slice(lastOn).map((f) => f.location).reverse(), target];
    } else {
      target = this.nearestTrailPoint(here);
      line = [here, target];
    }
    const bearing = bearingDegrees(here, target);
    const direction = compassDirection(bearing);
    const distanceMeters = lastOn >= 0 ? pathLengthMeters(line) : haversineDistanceMeters(here, target);
    return {
      target,
      distanceMeters,
      bearing,
      direction,
      line,
      text: `You're ${formatDistance(this.lastDistanceFromRoute)} off the trail. Head ${direction}, about ${formatDistance(distanceMeters)}, back the way you came (dashed line).`,
    };
  }

  /** Retrace your own steps to where you started. Null before the hike starts. */
  backToStart(): BackToStart | null {
    if (this.track.length === 0 || !this.lastFix) return null;
    const line = [this.lastFix.location, ...this.line.slice().reverse()];
    const distanceMeters = pathLengthMeters(line);
    const start = this.track[0].location;
    const straightMeters = haversineDistanceMeters(this.lastFix.location, start);
    const direction = compassDirection(bearingDegrees(this.lastFix.location, start));
    const estimatedMs = (distanceMeters / this.pace().mps) * 1000;
    return {
      line,
      distanceMeters,
      straightMeters,
      direction,
      estimatedMs,
      text:
        straightMeters < 30
          ? "You're back where you started."
          : `Back to start the way you came: ${formatDistance(distanceMeters)}, about ${formatDuration(estimatedMs)}. The start is ${formatDistance(straightMeters)} ${direction} of you in a straight line.`,
    };
  }
}

// ---- emergency read-out ---------------------------------------------------------

export interface EmergencyInfo {
  /** Big-number lines to read out, e.g. "42.21143° N", "71.11420° W". */
  lat: string;
  lng: string;
  /** Degrees-minutes-seconds, which some dispatchers prefer. */
  dms: string;
  /** "±8 m · 12 seconds ago", or a warning when it's old or imprecise. */
  quality: string;
  stale: boolean;
  nearestTrailhead: { name: string; distance: string; direction: string } | null;
  /** A sentence to read to the dispatcher. */
  script: string;
}

const dmsOf = (v: number, pos: string, neg: string) => {
  const a = Math.abs(v);
  const d = Math.floor(a);
  const m = Math.floor((a - d) * 60);
  const s = ((a - d) * 60 - m) * 60;
  return `${d}° ${m}′ ${s.toFixed(1)}″ ${v >= 0 ? pos : neg}`;
};

const ago = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 90 ? `${s} seconds ago` : s < 5400 ? `${Math.round(s / 60)} minutes ago` : `${Math.round(s / 3600)} hours ago`;
};

export function emergencyInfo(fix: GpsFix | null, trail: Trail | null, now: Date = new Date()): EmergencyInfo | null {
  if (!fix) return null;
  const { lat, lng } = fix.location;
  const age = now.getTime() - Date.parse(fix.timestamp);
  const stale = age > 2 * 60_000;
  const imprecise = fix.accuracyMeters > 50;
  const quality =
    `±${Math.round(fix.accuracyMeters)} m · ${ago(age)}` +
    (stale ? ' · OLD: move to open sky and wait for a new fix' : imprecise ? ' · weak signal: move to open sky if you can' : '');
  const heads = trail?.waypoints.filter((w) => w.kind === 'trailhead') ?? [];
  const candidates = heads.length ? heads : trail?.waypoints.slice(0, 1) ?? [];
  let nearest: EmergencyInfo['nearestTrailhead'] = null;
  let best = Infinity;
  for (const w of candidates) {
    const d = haversineDistanceMeters(fix.location, w.location);
    if (d < best) {
      best = d;
      nearest = { name: w.name, distance: formatDistance(d), direction: compassDirection(bearingDegrees(fix.location, w.location)) };
    }
  }
  const latText = `${Math.abs(lat).toFixed(5)}° ${lat >= 0 ? 'N' : 'S'}`;
  const lngText = `${Math.abs(lng).toFixed(5)}° ${lng >= 0 ? 'E' : 'W'}`;
  const where = trail ? ` on ${trail.name}` : '';
  const near = nearest ? `, about ${nearest.distance} ${nearest.direction} of me is ${nearest.name}` : '';
  return {
    lat: latText,
    lng: lngText,
    dms: `${dmsOf(lat, 'N', 'S')}, ${dmsOf(lng, 'E', 'W')}`,
    quality,
    stale,
    nearestTrailhead: nearest,
    script: `I'm hiking${where}. My GPS location is latitude ${Math.abs(lat).toFixed(5)} ${lat >= 0 ? 'north' : 'south'}, longitude ${Math.abs(lng).toFixed(5)} ${lng >= 0 ? 'east' : 'west'}, accurate to about ${Math.round(fix.accuracyMeters)} meters${near}.`,
  };
}

// ---- tell a friend ----------------------------------------------------------------

export interface FriendMessage {
  text: string;
  expectedReturn: Date;
  smsUrl: string;
  whatsAppUrl: string;
}

/** Expected walking time for the whole trail at the default pace, plus a buffer. */
export function expectedReturnTime(trail: Trail, start: Date, bufferMinutes = 30): Date {
  const minutes = pathLengthMeters(trail.routeLine) / DEFAULT_PACE_MPS / 60 + bufferMinutes;
  const t = new Date(start.getTime() + minutes * 60_000);
  // Round up to the next quarter hour: "back by 3:45", not "back by 3:41".
  const q = 15 * 60_000;
  return new Date(Math.ceil(t.getTime() / q) * q);
}

export function friendMessage(trail: Trail, start: Date, expectedReturn: Date): FriendMessage {
  const head = trail.waypoints.find((w) => w.kind === 'trailhead') ?? trail.waypoints[0];
  const at = head ? head.location : trail.routeLine[0];
  const map = at ? `https://www.openstreetmap.org/?mlat=${at.lat.toFixed(5)}&mlon=${at.lng.toFixed(5)}#map=15/${at.lat.toFixed(5)}/${at.lng.toFixed(5)}` : '';
  const sameDay = start.toDateString() === expectedReturn.toDateString();
  const back = sameDay ? formatClock(expectedReturn) : `${expectedReturn.toLocaleDateString([], { weekday: 'short' })} ${formatClock(expectedReturn)}`;
  const text =
    `Heads up: I'm hiking ${trail.name} (${formatDistance(pathLengthMeters(trail.routeLine))}), starting ${formatClock(start)}` +
    `${head ? ` from ${head.name}` : ''}. I expect to be back by ${back}. ` +
    `If you haven't heard from me by then, try calling me, and if you can't reach me, call 911 and give them this location: ${map}` +
    ' (sent from OffGrid)';
  const body = encodeURIComponent(text);
  return { text, expectedReturn, smsUrl: `sms:?&body=${body}`, whatsAppUrl: `https://wa.me/?text=${body}` };
}

// ---- end-of-hike summary -------------------------------------------------------------

export interface HikeStats {
  hazardsReported: number;
  hazardsConfirmed: number;
  photosShared: number;
}

export interface HikeSummary {
  title: string;
  lines: string[];
  thanks: string;
}

export function hikeSummary(trailName: string, progress: HikeProgress, stats: HikeStats): HikeSummary {
  const lines = [
    `${formatDistance(progress.walkedMeters)} walked in ${formatDuration(progress.elapsedMs)}`,
    `${Math.round(progress.fraction * 100)}% of the trail (${formatDistance(progress.doneMeters)} of ${formatDistance(progress.totalMeters)})`,
  ];
  if (progress.paceIsYours) lines.push(`Average pace ${(progress.paceMps * 2.23694).toFixed(1)} mph`);
  lines.push(
    `${stats.hazardsReported} hazard${stats.hazardsReported === 1 ? '' : 's'} reported, ${stats.hazardsConfirmed} answered "still there / not there"`,
    `${stats.photosShared} photo${stats.photosShared === 1 ? '' : 's'} shared as reference photos`,
  );
  const helped = stats.hazardsReported + stats.hazardsConfirmed + stats.photosShared;
  return {
    title: `Hike complete: ${trailName}`,
    lines,
    thanks: helped
      ? `Thanks! Your ${helped} contribution${helped === 1 ? '' : 's'} make${helped === 1 ? 's' : ''} this trail safer for the next hiker.`
      : 'Next time, report a hazard or share a photo along the way: it helps the next hiker.',
  };
}

// ---- simulated walk (classroom demo) ------------------------------------------------

/**
 * A believable walk along the trail's main route, one fix every `stepSeconds`,
 * with an optional detour off the trail partway through (to show "off route"
 * and the way back) that returns the way it went.
 */
export function simulateHike(
  trail: Trail,
  options: { start?: Date; speedMps?: number; stepSeconds?: number; detourAt?: number; detourMeters?: number } = {},
): GpsFix[] {
  const speed = options.speedMps ?? 1.2;
  const step = options.stepSeconds ?? 15;
  const start = options.start ?? new Date();
  const detourAt = options.detourAt ?? 0.4;
  const detourMeters = options.detourMeters ?? 120;
  const line = trail.routeLine;
  if (line.length < 2) return [];
  const cum = [0];
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + haversineDistanceMeters(line[i - 1], line[i]));
  const total = cum[cum.length - 1];
  const pointAt = (d: number): { p: LatLng; seg: number } => {
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const t = cum[i] === cum[i - 1] ? 0 : (d - cum[i - 1]) / (cum[i] - cum[i - 1]);
    return { p: { lat: line[i - 1].lat + t * (line[i].lat - line[i - 1].lat), lng: line[i - 1].lng + t * (line[i].lng - line[i - 1].lng) }, seg: i - 1 };
  };
  const fixes: GpsFix[] = [];
  let time = start.getTime();
  const push = (p: LatLng) => {
    fixes.push({ location: { lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6) }, accuracyMeters: 8, timestamp: new Date(time).toISOString() });
    time += step * 1000;
  };
  const stride = speed * step;
  let detoured = detourMeters <= 0;
  for (let d = 0; d < total; d += stride) {
    const { p, seg } = pointAt(d);
    push(p);
    if (!detoured && d >= total * detourAt) {
      detoured = true;
      // Walk off at a right angle to the trail, then come back the same way.
      const a = line[seg], b = line[seg + 1];
      const k = Math.cos((p.lat * Math.PI) / 180);
      const dx = (b.lng - a.lng) * k, dy = b.lat - a.lat;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len; // perpendicular, unit (in degrees-ish)
      const perMeterLat = 1 / 111_320;
      const out: LatLng[] = [];
      for (let m = stride; m <= detourMeters; m += stride) {
        out.push({ lat: p.lat + ny * m * perMeterLat, lng: p.lng + (nx * m * perMeterLat) / k });
      }
      out.forEach(push);
      out.reverse().slice(1).forEach(push);
    }
  }
  push(line[line.length - 1]);
  return fixes;
}

// ---- saved forecast ----------------------------------------------------------------

/** "16:12" -> "4:12 PM" */
export const twelveHour = (hhmm: string): string => {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

/**
 * The saved forecast in plain words, plus a sunset warning when the expected
 * finish (`eta`, same local day) is after sunset or within 30 minutes of it.
 */
export function describeWeather(w: TripWeather, eta?: Date): { headline: string; details: string; asOf: string; warning: string | null } {
  const rain = w.precipChancePct === null ? '' : `${w.precipChancePct}% chance of rain · `;
  const day = new Date(`${w.date}T12:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  let warning: string | null = null;
  // Only on the forecast's own day: the sunset of Saturday says nothing about a walk on Monday.
  if (eta && eta.toLocaleDateString('en-CA') === w.date) {
    const [h, m] = w.sunset.split(':').map(Number);
    const sunsetMin = h * 60 + m;
    const etaMin = eta.getHours() * 60 + eta.getMinutes();
    if (etaMin > sunsetMin) warning = `You'd finish after sunset (${twelveHour(w.sunset)}). Bring a light or turn back early.`;
    else if (sunsetMin - etaMin < 30) warning = `You'd finish close to sunset (${twelveHour(w.sunset)}). Keep an eye on the time.`;
  }
  return {
    headline: `${day}: ${w.summary}, ${w.lowF}–${w.highF}°F`,
    details: `${rain}wind up to ${w.windMph} mph · sunset ${twelveHour(w.sunset)}`,
    asOf: `Forecast from ${w.source}, saved ${new Date(w.fetchedAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`,
    warning,
  };
}
