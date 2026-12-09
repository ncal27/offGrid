import { StatusBar } from 'expo-status-bar';
import * as ImagePicker from 'expo-image-picker';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  LayoutChangeEvent,
  Linking,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Svg, { Circle, G, Line, Polygon, Polyline, Rect, Text as SvgText } from 'react-native-svg';
// Types only (erased at build time), so the app shares the backend contract
// without bundling anything from outside this folder.
import type {
  HazardReport,
  HazardSeverity,
  HazardType,
  LandmarkPhoto,
  LatLng,
  Season,
  NearbyTrail,
  TrailSummary,
  TripPackage,
  Waypoint,
} from '../packages/shared/src/types';
// Shared, platform-agnostic offline photo matching (resolved via metro.config.js).
import { ALSO_POSSIBLE, CONFIDENCE_LABEL, confidenceLevel, decodeJpeg, fingerprint, isLearned, learnPlace, LEARNED_PREFIX, rankPlaces, ReferenceEmbedding } from '../mobile/src/core/imageFingerprint';
import { afterSearchNotFound, IDLE, pickBestTranscript, PlannerAction, PlannerState, respond, showResults } from '../mobile/src/core/tripPlannerDialog';
import { formatMinutes, miles, SortKey, tidyTrailName } from '../mobile/src/core/trailDiscovery';
import { ApiError, describeFailure, Dictation, DownloadReport, fetchImage, installNetworkGuard, readinessFor, withTimeout } from '../mobile/src/core/appSupport';
import type { WhenInfo } from '../mobile/src/core/tripPlannerDialog';
import { cellShade, contourInterval, contourSegments, gridPoint, gridRange, profileOf, shadedReliefColor } from '../mobile/src/core/terrain';
import { EmergencyScreen, HikePanel, TellAFriend, useHike, WeatherCard } from './hike';
import { BRAND, FullLogo, Wordmark } from './Logo';

/**
 * Speech-to-text for "Plan by voice". In browsers that have it (Chrome, Edge,
 * Safari) this is the built-in SpeechRecognition (it uses the browser
 * maker's online service, which is fine: planning happens while online).
 * On phones in Expo Go, people use the keyboard's own microphone button to
 * dictate into the text box; native speech recognition would need a custom build.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const BrowserSpeechRecognition: any =
  Platform.OS === 'web' && typeof window !== 'undefined'
    ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition
    : undefined;

/**
 * OffGrid app (demo build). Talks to the real backend.
 *   - EXPO_PUBLIC_API_URL: backend address. On a phone this must be your
 *     laptop's LAN IP (e.g. http://192.168.1.20:4000), not localhost.
 *     "same-origin" = the address the app is served from (npm run preview).
 * Features: add trails live from OpenStreetMap, download for offline, tap the
 * route to drop a hazard, confidence tiers, a "Simulate no internet" switch
 * with an on-device queue that syncs when back online.
 * Not wired yet (see HANDOFF.md): live GPS, real map tiles, storage that
 * survives an app restart, camera/photo matching, sign-in.
 */
// "same-origin" = call the API at the address the app itself is served from
// (web builds, see .env.production and `npm run preview`).
const API_SETTING = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4000';
const API_URL = API_SETTING === 'same-origin' ? '' : API_SETTING;

// Stand-in for sign-in (Supabase anonymous auth is the plan): one random ID per app launch.
const makeId = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
const DEVICE_HIKER_ID = makeId('hiker');

const HAZARD_TYPES: { type: HazardType; label: string }[] = [
  { type: 'downed_tree', label: 'Downed tree' },
  { type: 'flooding', label: 'Flooding' },
  { type: 'washout', label: 'Washout' },
  { type: 'bridge_out', label: 'Bridge out' },
  { type: 'other', label: 'Other' },
];
const SEVERITIES: HazardSeverity[] = ['minor', 'moderate', 'severe', 'impassable'];
const TIER_LABEL: Record<HazardReport['confidenceLevel'], string> = {
  very_low: 'Very low confidence',
  low: 'Low confidence',
  medium: 'Medium confidence',
  high: 'High confidence',
};
const TIER_COLOR: Record<HazardReport['confidenceLevel'], string> = {
  very_low: '#9e9e9e',
  low: '#f2b134',
  medium: '#ef7d22',
  high: '#d64545',
};

// ---- The "Go offline" button: a guard around EVERY network request --------------
// While offline, each fetch the app attempts is blocked and counted; the
// on-screen counter is the demo's proof that nothing reaches the internet.
// Offline changes ONLY when the button is pressed. Logic and tests:
// mobile/src/core/appSupport.ts. (On a phone, airplane mode is the strongest proof.)
const net = installNetworkGuard(globalThis as unknown as { fetch: typeof fetch });
function useBlockedCount() {
  const [n, setN] = useState(net.blocked);
  useEffect(() => net.subscribe(() => setN(net.blocked)), []);
  return n;
}

/** Photos/assets the API serves (e.g. promoted hiker photos) have relative URLs. */
const assetUrl = (u: string) => (u.startsWith('/') ? `${API_URL}${u}` : u);

async function toDataUri(url: string): Promise<string> {
  // Only real images count as saved (BUG-030: error pages were counted as photos).
  const blob = await fetchImage(url);
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Could not read photo'));
    r.readAsDataURL(blob);
  });
}

/** Something done while offline, waiting to be sent. */
type QueuedUpload =
  | { kind: 'report'; trailId: string; body: Record<string, unknown>; label: string; location: LatLng }
  | { kind: 'vote'; trailId: string; body: Record<string, unknown>; label: string }
  | { kind: 'photo'; trailId: string; body: Record<string, unknown>; label: string; preview: string };
const UPLOAD_PATH: Record<QueuedUpload['kind'], string> = {
  report: '/hazards/reports',
  vote: '/hazards/votes',
  photo: '/contributions/photos',
};

const API_TIMEOUT_MS = 90_000;

async function api<T>(_offline: boolean, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  // While offline the fetch guard above blocks (and counts) this request.
  // Never wait forever (BUG-040): the server gives up on slow map servers by
  // about a minute, so 90 s here only catches a hung connection.
  const controller = new AbortController();
  const { res, json } = await withTimeout(
    (async () => {
      const r = await fetch(`${API_URL}${path}`, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      return { res: r, json: await r.json().catch(() => null) };
    })(),
    API_TIMEOUT_MS,
    'The OffGrid server took too long to answer',
    () => controller.abort(),
  );
  if (!res.ok) {
    const err = new ApiError(res.status, json?.error ?? `http_${res.status}`, json?.detail);
    if (json?.details?.[0]) err.message = json.details[0]; // validation reason, for display
    throw err;
  }
  return json as T;
}

function hazardPosition(h: HazardReport, pkg: TripPackage): LatLng | undefined {
  return h.location ?? pkg.trail.waypoints.find((w) => w.id === h.waypointId)?.location;
}

// ---- Map: drawn trail network (placeholder for real tiles) ----------------------
// Zoom (+/−/fit), drag to pan, tap a place to zoom in and see its photos, tap
// any path (main route or side trail) to drop a hazard there.

const MAP_W = 320;
const MAP_H = 260;
const MAP_PAD = 18;
const SNAP_MAX = 40; // view units at zoom 1: taps further than this from any path are ignored
const PLACE_HIT = 14; // view units at zoom 1: taps this close to a place select it
const MAX_ZOOM = 8;

const KIND_COLOR: Record<NonNullable<Waypoint['kind']>, string> = {
  trailhead: '#1565c0',
  summit: '#6d4c41',
  viewpoint: '#7b1fa2',
  landmark: '#455a64',
  junction: '#455a64',
  point: BRAND.green,
};
const KIND_LABEL: Record<NonNullable<Waypoint['kind']>, string> = {
  trailhead: 'Trailhead',
  summit: 'Summit',
  viewpoint: 'Viewpoint',
  landmark: 'Landmark',
  junction: 'Junction',
  point: 'Point',
};

function useProjection(pkg: TripPackage) {
  return useMemo(() => {
    const pts = [
      ...pkg.trail.routeLine,
      ...(pkg.trail.branches ?? []).flatMap((b) => b.line),
      ...pkg.trail.waypoints.map((w) => w.location),
    ];
    const lats = pts.map((p) => p.lat);
    const lngs = pts.map((p) => p.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    // Shrink longitude by cos(latitude) so the shape isn't stretched east-west.
    const kx = Math.cos(((minLat + maxLat) / 2) * (Math.PI / 180));
    const scale = Math.min(
      (MAP_W - 2 * MAP_PAD) / (((maxLng - minLng) * kx) || 1e-6),
      (MAP_H - 2 * MAP_PAD) / ((maxLat - minLat) || 1e-6),
    );
    // Centre the drawing in the box.
    const ox = (MAP_W - (maxLng - minLng) * kx * scale) / 2;
    const oy = (MAP_H - (maxLat - minLat) * scale) / 2;
    const toXY = (p: LatLng) => ({ x: ox + (p.lng - minLng) * kx * scale, y: MAP_H - oy - (p.lat - minLat) * scale });
    const toLatLng = (x: number, y: number): LatLng => ({
      lat: minLat + (MAP_H - oy - y) / scale,
      lng: minLng + (x - ox) / (kx * scale),
    });
    return { toXY, toLatLng };
  }, [pkg]);
}

/** Nearest point on any of the lines (in map units) to a tap, or null if it's further than `max`. */
function snapToLines(x: number, y: number, lines: { x: number; y: number }[][], max: number) {
  let best: { x: number; y: number; d: number } | null = null;
  for (const line of lines) {
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i];
      const b = line[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2));
      const px = a.x + t * dx;
      const py = a.y + t * dy;
      const d = Math.hypot(x - px, y - py);
      if (!best || d < best.d) best = { x: px, y: py, d };
    }
  }
  return best && best.d <= max ? best : null;
}

type View2D = { zoom: number; cx: number; cy: number };
const clampView = (v: View2D): View2D => {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, v.zoom));
  const w = MAP_W / zoom;
  const h = MAP_H / zoom;
  return { zoom, cx: Math.min(MAP_W - w / 2, Math.max(w / 2, v.cx)), cy: Math.min(MAP_H - h / 2, Math.max(h / 2, v.cy)) };
};
const FIT: View2D = { zoom: 1, cx: MAP_W / 2, cy: MAP_H / 2 };

function RouteMap({
  pkg,
  picked,
  queued,
  selectedPlaceId,
  onPick,
  onMiss,
  onSelectPlace,
  track = [],
  guide = [],
  you = null,
}: {
  pkg: TripPackage;
  /** The GPS track walked so far, the way back to follow (dashed), and "you are here". */
  track?: LatLng[];
  guide?: LatLng[];
  you?: LatLng | null;
  picked: LatLng | null;
  queued: LatLng[];
  selectedPlaceId: string | null;
  onPick: (p: LatLng) => void;
  onMiss: () => void;
  onSelectPlace: (id: string) => void;
}) {
  const { toXY, toLatLng } = useProjection(pkg);
  const [view, setView] = useState<View2D>(FIT);
  const viewRef = useRef(view);
  viewRef.current = view;
  const size = useRef({ w: MAP_W, h: MAP_H });
  const route = useMemo(() => pkg.trail.routeLine.map(toXY), [pkg, toXY]);
  const branches = useMemo(() => (pkg.trail.branches ?? []).map((b) => ({ ...b, pts: b.line.map(toXY) })), [pkg, toXY]);
  const z = view.zoom;
  const vbW = MAP_W / z;
  const vbH = MAP_H / z;
  const vbX = view.cx - vbW / 2;
  const vbY = view.cy - vbH / 2;

  // Zoom in on a place when it's selected (from the map or the photo filters).
  useEffect(() => {
    const wp = pkg.trail.waypoints.find((w) => w.id === selectedPlaceId);
    if (wp) {
      const p = toXY(wp.location);
      setView(clampView({ zoom: Math.max(viewRef.current.zoom, 3), cx: p.x, cy: p.y }));
    }
  }, [selectedPlaceId, pkg, toXY]);

  /** Screen pixels inside the map -> map units, undoing zoom/pan and the SVG's fit-and-centre scaling. */
  const toMap = (px: number, py: number) => {
    const v = viewRef.current;
    const w = MAP_W / v.zoom;
    const h = MAP_H / v.zoom;
    const ps = Math.min(size.current.w / w, size.current.h / h);
    const ox = (size.current.w - w * ps) / 2;
    const oy = (size.current.h - h * ps) / 2;
    return { x: v.cx - w / 2 + (px - ox) / ps, y: v.cy - h / 2 + (py - oy) / ps, ps };
  };

  const handleTap = (px: number, py: number) => {
    const { x, y } = toMap(px, py);
    const zoom = viewRef.current.zoom;
    const place = pkg.trail.waypoints
      .map((w) => ({ w, d: Math.hypot(toXY(w.location).x - x, toXY(w.location).y - y) }))
      .sort((a, b) => a.d - b.d)[0];
    if (place && place.d <= PLACE_HIT / zoom) return onSelectPlace(place.w.id);
    const snapped = snapToLines(x, y, [route, ...branches.map((b) => b.pts)], SNAP_MAX / zoom);
    if (snapped) onPick(toLatLng(snapped.x, snapped.y));
    else onMiss();
  };
  const tapRef = useRef(handleTap);
  tapRef.current = handleTap;

  // Drag to pan: the pan handler only takes over once the finger/mouse has
  // actually moved, so a plain tap still reaches the Pressable below (on the
  // web, a pan handler that claims every press never reports a tap).
  const start = useRef({ cx: 0, cy: 0 });
  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponderCapture: (_e, g) => Math.hypot(g.dx, g.dy) > 6,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        start.current = { cx: viewRef.current.cx, cy: viewRef.current.cy };
      },
      onPanResponderMove: (_e, g) => {
        const { ps } = toMapRef.current(0, 0);
        setView(clampView({ zoom: viewRef.current.zoom, cx: start.current.cx - g.dx / ps, cy: start.current.cy - g.dy / ps }));
      },
    }),
  ).current;
  const toMapRef = useRef(toMap);
  toMapRef.current = toMap;

  const zoomBy = (f: number) => setView((v) => clampView({ ...v, zoom: v.zoom * f }));

  // The land: relief shading + contours from the saved elevation grid, and the surroundings.
  const [showTerrain, setShowTerrain] = useState(true);
  const land = useMemo(() => {
    const t = pkg.trail.terrain;
    const cells: { x: number; y: number; w: number; h: number; fill: string }[] = [];
    let contours: { x1: number; y1: number; x2: number; y2: number; index: boolean }[] = [];
    let intervalFt = 0;
    if (t && t.rows > 1 && t.cols > 1) {
      const { min, max } = gridRange(t);
      for (let r = 0; r < t.rows - 1; r++) {
        for (let c = 0; c < t.cols - 1; c++) {
          const e = (t.elevations[r * t.cols + c] + t.elevations[r * t.cols + c + 1] + t.elevations[(r + 1) * t.cols + c] + t.elevations[(r + 1) * t.cols + c + 1]) / 4;
          const a = toXY(gridPoint(t, r, c));
          const b = toXY(gridPoint(t, r + 1, c + 1));
          cells.push({ x: a.x, y: a.y, w: b.x - a.x + 0.4, h: b.y - a.y + 0.4, fill: shadedReliefColor(e, min, max, cellShade(t, r, c)) });
        }
      }
      const interval = contourInterval(min, max);
      intervalFt = Math.round(interval * 3.28084);
      contours = contourSegments(t, interval).map((sgm) => {
        const a = toXY(sgm.a);
        const b = toXY(sgm.b);
        return { x1: a.x, y1: a.y, x2: b.x, y2: b.y, index: sgm.index };
      });
    }
    const ctx = pkg.trail.context;
    const path = (pts: LatLng[]) => pts.map((q) => { const p = toXY(q); return `${p.x},${p.y}`; }).join(' ');
    return {
      cells,
      contours,
      intervalFt,
      water: (ctx?.water ?? []).map(path),
      streams: (ctx?.streams ?? []).map(path),
      roads: (ctx?.roads ?? []).map(path),
      parking: (ctx?.parking ?? []).map(toXY),
    };
  }, [pkg, toXY]);

  // Always: how far is far (scale bar) and which way is north. Without terrain data,
  // a map-paper grid, and the trail coloured by height when its profile is known.
  const metersPerUnit = useMemo(() => {
    const p0 = pkg.trail.routeLine[0];
    const a = toXY(p0);
    const b = toXY({ lat: p0.lat + 0.01, lng: p0.lng });
    return 1113.2 / Math.max(1e-6, Math.abs(a.y - b.y));
  }, [pkg, toXY]);
  const heightLine = useMemo(() => {
    const prof = pkg.trail.elevationProfile;
    if (pkg.trail.terrain || prof.length < 2) return [];
    const es = prof.map((q) => q.elevationMeters);
    const lo = Math.min(...es), hi = Math.max(...es);
    return prof.slice(1).map((q, i) => {
      const a = toXY(prof[i]);
      const b = toXY(q);
      return { x1: a.x, y1: a.y, x2: b.x, y2: b.y, color: shadedReliefColor((prof[i].elevationMeters + q.elevationMeters) / 2, lo, hi, 0.25) };
    });
  }, [pkg, toXY]);
  const scale = useMemo(() => {
    const target = (70 / z) * metersPerUnit; // a bar about 70 px long
    const nice = [15.24, 30.48, 76.2, 152.4, 160.9, 402.3, 804.7, 1609.3, 3218.7, 8046.7, 16093]; // 50/100/250/500 ft, 0.1/0.25/0.5/1/2/5/10 mi
    const m = nice.reduce((best, v) => (Math.abs(v - target) < Math.abs(best - target) ? v : best), nice[0]);
    const label = m < 160 ? `${Math.round(m * 3.28084)} ft` : `${+(m / 1609.344).toFixed(2)} mi`;
    return { units: m / metersPerUnit, label };
  }, [metersPerUnit, z]);
  const hasLand = land.cells.length > 0;

  return (
    <View style={styles.mapWrap}>
      <Svg width="100%" height={MAP_H} viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}>
        {!hasLand && (
          <G>
            <Rect x={vbX} y={vbY} width={vbW} height={vbH} fill="#f3f1e7" />
            {Array.from({ length: 13 }, (_, i) => (
              <G key={`g${i}`}>
                <Line x1={-MAP_W + i * (MAP_W / 4)} y1={-MAP_H} x2={-MAP_W + i * (MAP_W / 4)} y2={MAP_H * 2} stroke="#e3dfcf" strokeWidth={0.6 / z} />
                <Line x1={-MAP_W} y1={-MAP_H + i * (MAP_H / 4)} x2={MAP_W * 2} y2={-MAP_H + i * (MAP_H / 4)} stroke="#e3dfcf" strokeWidth={0.6 / z} />
              </G>
            ))}
          </G>
        )}
        {showTerrain && (
          <G>
            {land.cells.map((c, i) => (
              <Rect key={`t${i}`} x={c.x} y={c.y} width={c.w} height={c.h} fill={c.fill} />
            ))}
            {land.water.map((d, i) => (
              <Polygon key={`w${i}`} points={d} fill="#a9d2ef" stroke="#7fb3dc" strokeWidth={0.8 / z} />
            ))}
            {land.contours.map((l, i) => (
              <Line key={`c${i}`} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke="#9c7b5b" strokeOpacity={l.index ? 0.75 : 0.4} strokeWidth={(l.index ? 1 : 0.5) / z} />
            ))}
            {land.streams.map((d, i) => (
              <Polyline key={`s${i}`} points={d} fill="none" stroke="#6aa7d8" strokeWidth={1 / z} />
            ))}
            {land.roads.map((d, i) => (
              <Polyline key={`r${i}`} points={d} fill="none" stroke="#9e958a" strokeWidth={1.6 / z} strokeOpacity={0.8} />
            ))}
            {land.parking.map((p, i) => (
              <SvgText key={`p${i}`} x={p.x} y={p.y + 3 / z} fontSize={8 / z} fontWeight="bold" fill="#1565c0" textAnchor="middle">
                P
              </SvgText>
            ))}
          </G>
        )}
        {branches.map((b) => (
          <Polyline
            key={b.id}
            points={b.pts.map((p) => `${p.x},${p.y}`).join(' ')}
            fill="none"
            stroke="#86b596"
            strokeWidth={2.5 / z}
            strokeDasharray={`${6 / z},${4 / z}`}
            strokeLinecap="round"
          />
        ))}
        {z >= 2.5 &&
          branches.map((b) => {
            const mid = b.pts[Math.floor(b.pts.length / 2)];
            return (
              <SvgText key={`${b.id}-label`} x={mid.x} y={mid.y - 4 / z} fontSize={8 / z} fill="#4f6b5a" textAnchor="middle">
                {b.name}
              </SvgText>
            );
          })}
        <Polyline
          points={route.map((p) => `${p.x},${p.y}`).join(' ')}
          fill="none"
          stroke="#2e7d4f"
          strokeWidth={4 / z}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {heightLine.map((l, i) => (
          <Line key={`h${i}`} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke={l.color} strokeWidth={2.6 / z} strokeLinecap="round" />
        ))}
        {pkg.hazards.map((h) => {
          const pos = hazardPosition(h, pkg);
          if (!pos) return null;
          const p = toXY(pos);
          return <Circle key={h.id} cx={p.x} cy={p.y - 12 / z} r={7 / z} fill={TIER_COLOR[h.confidenceLevel]} stroke="#fff" strokeWidth={2 / z} />;
        })}
        {queued.map((q, i) => {
          const p = toXY(q);
          return <Circle key={`q${i}`} cx={p.x} cy={p.y - 12 / z} r={7 / z} fill="#fff" stroke="#5d6f64" strokeWidth={2 / z} strokeDasharray={`${3 / z},${2 / z}`} />;
        })}
        {pkg.trail.waypoints.map((w) => {
          const p = toXY(w.location);
          const right = p.x > view.cx;
          const selected = w.id === selectedPlaceId;
          return (
            <G key={w.id}>
              {selected && <Circle cx={p.x} cy={p.y} r={12 / z} fill="none" stroke={KIND_COLOR[w.kind ?? 'point']} strokeWidth={3 / z} />}
              <Circle cx={p.x} cy={p.y} r={6.5 / z} fill={w.kind ? KIND_COLOR[w.kind] : '#fff'} stroke={w.kind ? '#fff' : BRAND.green} strokeWidth={2.5 / z} />
              <SvgText
                x={p.x + (right ? -10 : 10) / z}
                y={p.y + 4 / z}
                fontSize={11 / z}
                fontWeight={selected ? 'bold' : 'normal'}
                fill="#1b3a2a"
                textAnchor={right ? 'end' : 'start'}
              >
                {w.name}
              </SvgText>
            </G>
          );
        })}
        {track.length > 1 && (
          <Polyline points={track.map((q) => `${toXY(q).x},${toXY(q).y}`).join(' ')} fill="none" stroke="#1565c0" strokeOpacity={0.55} strokeWidth={3 / z} strokeLinejoin="round" />
        )}
        {guide.length > 1 && (
          <Polyline points={guide.map((q) => `${toXY(q).x},${toXY(q).y}`).join(' ')} fill="none" stroke="#ef6c00" strokeWidth={4 / z} strokeDasharray={`${8 / z},${5 / z}`} strokeLinecap="round" />
        )}
        {you && (
          <G>
            <Circle cx={toXY(you).x} cy={toXY(you).y} r={13 / z} fill="#1e88e5" fillOpacity={0.2} />
            <Circle cx={toXY(you).x} cy={toXY(you).y} r={6 / z} fill="#1e88e5" stroke="#fff" strokeWidth={2.5 / z} />
          </G>
        )}
        {picked && (
          <G>
            <Circle cx={toXY(picked).x} cy={toXY(picked).y} r={10 / z} fill="none" stroke="#1565c0" strokeWidth={3 / z} />
            <Circle cx={toXY(picked).x} cy={toXY(picked).y} r={3 / z} fill="#1565c0" />
          </G>
        )}
        {/* north arrow (top left) and scale bar (bottom right), drawn last so nothing covers them */}
        <G>
          <Polygon
            points={`${vbX + 14 / z},${vbY + 8 / z} ${vbX + 9 / z},${vbY + 22 / z} ${vbX + 14 / z},${vbY + 19 / z} ${vbX + 19 / z},${vbY + 22 / z}`}
            fill="#1b3a2a"
          />
          <SvgText x={vbX + 14 / z} y={vbY + 32 / z} fontSize={8 / z} fontWeight="bold" fill="#1b3a2a" textAnchor="middle">N</SvgText>
          <Rect x={vbX + vbW - 14 / z - scale.units} y={vbY + vbH - (showTerrain && hasLand ? 36 : 24) / z} width={scale.units + 8 / z} height={16 / z} fill="#ffffff" fillOpacity={0.75} rx={3 / z} />
          <Line x1={vbX + vbW - 10 / z - scale.units} y1={vbY + vbH - (showTerrain && hasLand ? 24 : 12) / z} x2={vbX + vbW - 10 / z} y2={vbY + vbH - (showTerrain && hasLand ? 24 : 12) / z} stroke="#1b3a2a" strokeWidth={2 / z} />
          <SvgText x={vbX + vbW - 10 / z - scale.units / 2} y={vbY + vbH - (showTerrain && hasLand ? 27 : 15) / z} fontSize={8 / z} fill="#1b3a2a" textAnchor="middle">
            {scale.label}
          </SvgText>
        </G>
      </Svg>
      {/* Transparent layer on top: drag to pan, tap to select a place or drop a hazard.
          Tap positions are measured relative to this layer (phones and web). */}
      <View style={StyleSheet.absoluteFill} {...responder.panHandlers}>
        <Pressable
          accessibilityLabel="Trail map: drag to move, tap a place or the trail"
          style={StyleSheet.absoluteFill}
          onLayout={(e: LayoutChangeEvent) => {
            size.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height };
          }}
          onPress={(e) => {
            // Phones report locationX/Y; on the web a click has offsetX/Y instead.
            const ne = e.nativeEvent as unknown as { locationX?: number; locationY?: number; offsetX?: number; offsetY?: number };
            const x = ne.locationX ?? ne.offsetX;
            const y = ne.locationY ?? ne.offsetY;
            if (x === undefined || y === undefined) return onMiss();
            tapRef.current(x, y);
          }}
        />
      </View>
      <View style={styles.zoomBar}>
        <Pressable accessibilityLabel="Zoom in" style={styles.zoomBtn} onPress={() => zoomBy(1.6)}>
          <Text style={styles.zoomText}>+</Text>
        </Pressable>
        <Pressable accessibilityLabel="Zoom out" style={styles.zoomBtn} onPress={() => zoomBy(1 / 1.6)}>
          <Text style={styles.zoomText}>−</Text>
        </Pressable>
        <Pressable accessibilityLabel="Show whole trail" style={styles.zoomBtn} onPress={() => setView(FIT)}>
          <Text style={[styles.zoomText, { fontSize: 13 }]}>Fit</Text>
        </Pressable>
        {(land.cells.length > 0 || land.water.length > 0) && (
          <Pressable accessibilityLabel={showTerrain ? 'Hide terrain' : 'Show terrain'} style={styles.zoomBtn} onPress={() => setShowTerrain((v) => !v)}>
            <Text style={[styles.zoomText, { fontSize: 11 }]}>{showTerrain ? '⛰ on' : '⛰ off'}</Text>
          </Pressable>
        )}
      </View>
      {showTerrain && land.intervalFt > 0 && (
        <Text style={styles.mapLegend}>Contours every {land.intervalFt} ft · shading: green low → brown high · blue: water</Text>
      )}
      {!hasLand && (
        <Text style={[styles.mapLegend, { bottom: 'auto', top: 4, left: 34 }]}>
          {heightLine.length ? 'No terrain data yet · line coloured by height' : 'No terrain data yet'}
        </Text>
      )}
    </View>
  );
}

/** The hike's ups and downs, with the high and low points, and where you are during a hike. */
function ElevationProfile({ pkg, doneMeters }: { pkg: TripPackage; doneMeters: number | null }) {
  const prof = useMemo(() => profileOf(pkg.trail.elevationProfile), [pkg]);
  if (!prof || prof.max - prof.min < 1) return null;
  const W = 320, H = 86, L = 34, B = 16, T = 6;
  const ft = (m: number) => Math.round(m * 3.28084);
  const x = (d: number) => L + (d / prof.length) * (W - L - 4);
  const y = (e: number) => T + (1 - (e - prof.min) / (prof.max - prof.min)) * (H - T - B);
  const line = prof.points.map((p) => `${x(p.d)},${y(p.e)}`).join(' ');
  const area = `${x(0)},${H - B} ${line} ${x(prof.length)},${H - B}`;
  const top = prof.points.reduce((a, b) => (b.e > a.e ? b : a));
  const here = doneMeters !== null ? Math.min(prof.length, (doneMeters / Math.max(1, pkg.trail.distanceMeters)) * prof.length) : null;
  const miles = prof.length / 1609.344;
  return (
    <View accessibilityLabel="Elevation profile">
      <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`}>
        <Polygon points={area} fill="#d9e8d3" />
        <Polyline points={line} fill="none" stroke="#2e7d4f" strokeWidth={1.6} />
        <SvgText x={L - 4} y={y(prof.max) + 4} fontSize={9} fill="#5d6f64" textAnchor="end">{ft(prof.max)} ft</SvgText>
        <SvgText x={L - 4} y={y(prof.min)} fontSize={9} fill="#5d6f64" textAnchor="end">{ft(prof.min)} ft</SvgText>
        <Circle cx={x(top.d)} cy={y(top.e)} r={2.5} fill="#8d6e63" />
        <SvgText x={x(0)} y={H - 3} fontSize={9} fill="#5d6f64">start</SvgText>
        <SvgText x={W - 4} y={H - 3} fontSize={9} fill="#5d6f64" textAnchor="end">{miles.toFixed(1)} mi</SvgText>
        {here !== null && (
          <G>
            <Line x1={x(here)} y1={T} x2={x(here)} y2={H - B} stroke="#1e88e5" strokeWidth={1.2} strokeDasharray="3,2" />
            <Circle cx={x(here)} cy={y(prof.points.reduce((a, b) => (Math.abs(b.d - here) < Math.abs(a.d - here) ? b : a)).e)} r={3.5} fill="#1e88e5" stroke="#fff" strokeWidth={1.5} />
          </G>
        )}
      </Svg>
      <Text style={styles.meta}>
        Elevation: {ft(prof.min)}–{ft(prof.max)} ft · climb +{ft(pkg.trail.elevationGainMeters)} ft
      </Text>
    </View>
  );
}

// ---- Photos: filter by season and place, tap for full size with credit -----------

/** Tap to fill the planner: the kinds of things people say (good for a demo, too). */
const EXAMPLE_REQUESTS = [
  "I'm hiking Walden Pond this Saturday",
  'A medium hike under 5 miles near Worcester',
  'Something easy near Wellesley',
  'A hard hike in the White Mountains',
];
const SEASON_NAMES: Record<Season, string> = { spring: 'Spring', summer: 'Summer', fall: 'Fall', winter: 'Winter' };
const SEASONS: Season[] = ['spring', 'summer', 'fall', 'winter'];
const SEASON_ICON: Record<Season, string> = { spring: '🌱', summer: '☀️', fall: '🍂', winter: '❄️' };
/** A colour per season, so each one reads at a glance. */
const SEASON_LOOK: Record<Season, RegExp> = { spring: /\b(spring|blossom\w*|bloom\w*|flowers?)\b/i, summer: /\b(summer|swim\w*|beach)\b/i, fall: /\b(fall|autumn|foliage|leaves|october)\b/i, winter: /\b(winter|snow\w*|frozen|icy)\b/i };
const SEASON_COLOR: Record<Season, string> = { spring: '#5f9e3a', summer: '#d99a1e', fall: '#c0532a', winter: '#3f7fb5' };
/** New England seasons by month. */
function seasonOf(d: Date): Season {
  const m = d.getMonth();
  if (m === 11 || m <= 1) return 'winter';
  if (m <= 4) return 'spring';
  if (m <= 7) return 'summer';
  return 'fall';
}
const isWebImage = (p: LandmarkPhoto) => /^(https:\/\/|\/photos\/)/.test(p.thumbnailUrl ?? p.uri);

function PhotoGallery({
  pkg,
  placeId,
  onPlace,
  season,
  onSeason,
  onOpen,
  photoSrc,
  pending,
}: {
  pkg: TripPackage;
  placeId: string | null;
  onPlace: (id: string | null) => void;
  season: Season | 'all';
  onSeason: (s: Season | 'all') => void;
  onOpen: (p: LandmarkPhoto) => void;
  photoSrc: (p: LandmarkPhoto) => string | null;
  pending: string[];
}) {
  const all = pkg.landmarkPhotos.filter(isWebImage);
  if (all.length === 0) {
    return (
      <View style={styles.card} accessibilityLabel="Trail photos">
        <Text style={styles.cardTitle}>Photos</Text>
        <Text style={styles.body}>
          No photos of this trail yet. OffGrid looks again each time you download it with signal. Out on the trail, take one
          with "Where am I?" and share it: it becomes a reference photo for the next hiker.
        </Text>
      </View>
    );
  }
  const now = seasonOf(new Date());
  const inPlace = placeId ? all.filter((p) => p.waypointId === placeId) : all;
  const shown = season === 'all' ? inPlace : inPlace.filter((p) => p.season === season);
  const place = pkg.trail.waypoints.find((w) => w.id === placeId);
  const placesWithPhotos = pkg.trail.waypoints.filter((w) => all.some((p) => p.waypointId === w.id));
  // One photo per season, side by side: how the same trail changes through the year.
  // Prefers a photo whose title says it ("snow", "foliage"), so the difference shows.
  const seasonsShown = SEASONS.flatMap((s) => {
    const photo = inPlace.find((p) => p.season === s && SEASON_LOOK[s].test(p.title ?? '')) ?? inPlace.find((p) => p.season === s);
    return photo ? [{ s, photo }] : [];
  });

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{place ? place.name : 'Reference photos'}</Text>
      {place && (
        <Text style={styles.meta}>
          {place.kind ? `${KIND_LABEL[place.kind]} · ` : ''}
          {place.description ?? ''}
        </Text>
      )}
      {seasonsShown.length >= 2 && (
        <>
          <Text style={styles.label}>Through the seasons</Text>
          <View style={styles.seasonStrip} accessibilityLabel="Through the seasons">
            {seasonsShown.map(({ s, photo }) => (
              <Pressable
                key={s}
                style={[styles.seasonCell, season === s && { borderColor: SEASON_COLOR[s] }]}
                accessibilityLabel={`${SEASON_NAMES[s]} photos`}
                onPress={() => onSeason(season === s ? 'all' : s)}
              >
                {photoSrc(photo) ? (
                  <Image source={{ uri: photoSrc(photo)! }} style={styles.seasonImg} resizeMode="cover" />
                ) : (
                  <View style={[styles.seasonImg, styles.thumbMissing]} />
                )}
                <Text style={[styles.seasonTag, { backgroundColor: SEASON_COLOR[s] }]}>
                  {SEASON_ICON[s]} {SEASON_NAMES[s]}
                </Text>
              </Pressable>
            ))}
          </View>
        </>
      )}
      <Text style={styles.label}>Season</Text>
      <View style={styles.wrap}>
        {(['all', 'spring', 'summer', 'fall', 'winter'] as const).map((s) => {
          const n = s === 'all' ? inPlace.length : inPlace.filter((p) => p.season === s).length;
          const name = s === 'all' ? 'All' : `${SEASON_ICON[s]} ${SEASON_NAMES[s]}`;
          return (
            <Button
              key={s}
              title={`${name}${s === now ? ' (now)' : ''} · ${n}`}
              kind={season === s ? 'selected' : 'secondary'}
              onPress={() => onSeason(s)}
            />
          );
        })}
      </View>
      <Text style={styles.label}>Place</Text>
      <View style={styles.wrap}>
        <Button title="All places" kind={placeId === null ? 'selected' : 'secondary'} onPress={() => onPlace(null)} />
        {placesWithPhotos.map((w) => (
          <Button key={w.id} title={w.name} kind={placeId === w.id ? 'selected' : 'secondary'} onPress={() => onPlace(w.id)} />
        ))}
      </View>
      {shown.length === 0 ? (
        <Text style={styles.body}>
          No {season === 'all' ? '' : `${SEASON_NAMES[season].toLowerCase()} `}photos of {place ? place.name : 'this trail'} yet. Hikers can
          add theirs from the trail.
        </Text>
      ) : (
        <View style={styles.grid}>
          {shown.map((p) => (
            <Pressable key={p.id} accessibilityLabel={`Photo: ${p.title ?? 'trail photo'}`} onPress={() => onOpen(p)} style={styles.thumbWrap}>
              {photoSrc(p) ? (
                <Image source={{ uri: photoSrc(p)! }} style={styles.thumb} resizeMode="cover" />
              ) : (
                <View style={[styles.thumb, styles.thumbMissing]}>
                  <Text style={styles.thumbCaption}>Not saved offline</Text>
                </View>
              )}
              <Text style={[styles.thumbCaption, p.season && { color: SEASON_COLOR[p.season], fontWeight: '700' }]} numberOfLines={1}>
                {p.season ? `${SEASON_ICON[p.season]} ${SEASON_NAMES[p.season]}` : ''} {p.capturedAt.slice(0, 4)}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      {pending.length > 0 && (
        <>
          <Text style={styles.label}>Your photos waiting to upload ({pending.length})</Text>
          <View style={styles.grid}>
            {pending.map((src, i) => (
              <Image key={i} source={{ uri: src }} style={[styles.thumb, styles.thumbPending, { width: '31%' }]} accessibilityLabel="Photo waiting to upload" />
            ))}
          </View>
        </>
      )}
      <Text style={styles.meta}>Photos from Wikimedia Commons and hikers; tap one for the credit.</Text>
    </View>
  );
}

function PhotoViewer({
  photo,
  pkg,
  src,
  onClose,
}: {
  photo: LandmarkPhoto | null;
  pkg: TripPackage | null;
  src: string | null;
  onClose: () => void;
}) {
  if (!photo || !pkg) return null;
  const place = pkg.trail.waypoints.find((w) => w.id === photo.waypointId);
  const a = photo.attribution;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.viewer}>
        {src ? (
          <Image source={{ uri: src }} style={styles.viewerImage} resizeMode="contain" accessibilityLabel={photo.title ?? 'Trail photo'} />
        ) : (
          <Text style={styles.viewerMeta}>This photo wasn't saved for offline use.</Text>
        )}
        <View style={styles.viewerInfo}>
          <Text style={[styles.cardTitle, { color: '#fff' }]}>{photo.title ?? 'Trail photo'}</Text>
          <Text style={styles.viewerMeta}>
            {place?.name ?? ''} · {photo.season ? SEASON_NAMES[photo.season] : ''} · {photo.capturedAt.slice(0, 10)}
          </Text>
          {a && (
            <Text style={styles.viewerMeta}>
              Photo: {a.author} · {a.license}
            </Text>
          )}
          <View style={styles.row}>
            {a && /^https:\/\//.test(a.sourceUrl) && (
              <Button title="View on Wikimedia Commons" kind="secondary" onPress={() => Linking.openURL(a.sourceUrl)} />
            )}
            <Button title="Close" onPress={onClose} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ---- "Where am I?": match your photo against the downloaded reference photos ----
// Runs entirely on the device (no internet): see mobile/src/core/imageFingerprint.ts.

type SeriesPhoto = { id: string; base64: string; preview: string; embedding: number[] };

function WhereAmI({
  pkg,
  refs,
  photoSrc,
  onShowPlace,
  onShare,
  onLearn,
  learnedPreviews,
}: {
  pkg: TripPackage;
  refs: ReferenceEmbedding[];
  photoSrc: (p: LandmarkPhoto) => string | null;
  onShowPlace: (placeId: string) => void;
  onShare: (photos: SeriesPhoto[], placeId: string, confidence: number) => void;
  /** "Teach it": these photos show this place; use them as reference photos on this device from now on. */
  onLearn: (photos: SeriesPhoto[], placeId: string) => void;
  learnedPreviews: Record<string, string>;
}) {
  const [series, setSeries] = useState<SeriesPhoto[]>([]);
  const [problem, setProblem] = useState('');
  const [teaching, setTeaching] = useState(false);
  const [taughtNote, setTaughtNote] = useState('');
  const taughtCount = refs.filter((r) => isLearned(r.photoId)).length;
  const teach = (placeId: string) => {
    const name = pkg.trail.waypoints.find((w) => w.id === placeId)?.name ?? 'that place';
    onLearn(series, placeId);
    setTaughtNote(
      `🧠 Learned ${series.length === 1 ? 'your photo' : `${series.length} photos`} of ${name}. Take another photo there: it should now match.`,
    );
    setSeries([]);
    setTeaching(false);
  };
  const guesses = useMemo(() => rankPlaces(series.map((s) => s.embedding), refs), [series, refs]);
  const top = guesses[0];
  const level = top ? confidenceLevel(top.confidence) : 'low';
  const place = top && pkg.trail.waypoints.find((w) => w.id === top.placeId);
  const lookalike = top && pkg.landmarkPhotos.find((p) => p.id === top.bestPhotoId);
  const lookalikeSrc = top && isLearned(top.bestPhotoId) ? learnedPreviews[top.bestPhotoId] ?? null : lookalike ? photoSrc(lookalike) : null;
  const placeCount = new Set(refs.map((r) => r.placeId)).size;

  const addPhoto = async (from: 'camera' | 'library') => {
    setProblem('');
    try {
      if (from === 'camera') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) return setProblem('Camera permission is needed to take a photo.');
      }
      const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], base64: true, quality: 0.6, exif: false };
      const result = from === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
      if (result.canceled || !result.assets?.[0]) return;
      const a = result.assets[0];
      const base64 = a.base64 ?? (a.uri.startsWith('data:') ? a.uri.slice(a.uri.indexOf(',') + 1) : '');
      const mime = a.mimeType ?? (/^data:([^;]+)/.exec(a.uri)?.[1] ?? '');
      if (!base64 || !/jpe?g/i.test(mime || 'image/jpeg')) {
        return setProblem('Please use a JPEG photo (phone cameras take JPEGs by default).');
      }
      const embedding = fingerprint(decodeJpeg(base64));
      setTaughtNote('');
      setSeries((s) => [...s, { id: makeId('photo'), base64, preview: `data:image/jpeg;base64,${base64}`, embedding }]);
    } catch (e) {
      setProblem(`Couldn't read that photo (${e instanceof Error ? e.message : e}).`);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Where am I?</Text>
      <Text style={styles.meta}>
        Take a photo and OffGrid compares it with the {refs.length} reference photos of {placeCount} places saved on this
        device{taughtCount ? ` (${taughtCount} taught by you)` : ''}. Works with no internet. If it guesses wrong, teach it
        the right place and it learns from your photo.
      </Text>
      {refs.length === 0 ? (
        <Text style={styles.body}>No reference photos saved for this trail yet. Open it while online to save them.</Text>
      ) : (
        <View style={styles.row}>
          <Button title="Take a photo" onPress={() => addPhoto('camera')} />
          <Button title="Choose a photo" kind="secondary" onPress={() => addPhoto('library')} />
          {series.length > 0 && <Button title="Start over" kind="secondary" onPress={() => { setSeries([]); setTeaching(false); }} />}
        </View>
      )}
      {!!problem && <Text style={styles.error}>{problem}</Text>}
      {!!taughtNote && series.length === 0 && <Text style={styles.taughtNote}>{taughtNote}</Text>}

      {top && place && (
        <View style={styles.guess}>
          <Text style={styles.guessTitle}>
            {level === 'low' ? CONFIDENCE_LABEL.low : `${level === 'high' ? 'Probably' : 'Maybe'} ${place.name}`}
          </Text>
          <Text style={styles.meta}>
            {level === 'low'
              ? `Best guess: ${place.name}. Take another photo of something distinctive (a sign, a building, a view), or teach it below.`
              : `${CONFIDENCE_LABEL[level]}, from ${series.length} photo${series.length === 1 ? '' : 's'}.`}
          </Text>
          <View style={styles.row}>
            {series.map((s) => (
              <Image key={s.id} source={{ uri: s.preview }} style={styles.compareThumb} accessibilityLabel="Your photo" />
            ))}
            {lookalikeSrc && (
              <View style={{ alignItems: 'center' }}>
                <Image source={{ uri: lookalikeSrc }} style={[styles.compareThumb, styles.compareRef]} accessibilityLabel="Closest reference photo" />
                <Text style={styles.thumbCaption}>{isLearned(top.bestPhotoId) ? 'your earlier photo' : 'closest match'}</Text>
              </View>
            )}
          </View>
          {(() => {
            const also = guesses.slice(1, 3).filter((g) => g.confidence >= ALSO_POSSIBLE);
            return also.length ? (
              <Text style={styles.meta}>
                Could also be: {also.map((g) => pkg.trail.waypoints.find((w) => w.id === g.placeId)?.name).join(', ')}
              </Text>
            ) : null;
          })()}
          <View style={styles.row}>
            <Button title="Show on map" kind="secondary" onPress={() => onShowPlace(place.id)} />
            {level === 'high' && (
              <Button
                title={`Share ${series.length === 1 ? 'photo' : `${series.length} photos`} as a reference`}
                onPress={() => {
                  onLearn(series, place.id);
                  onShare(series, place.id, top.confidence);
                  setSeries([]);
                }}
              />
            )}
            {level === 'medium' && (
              <Button
                title={`Yes, I'm at ${place.name}: share`}
                onPress={() => {
                  onLearn(series, place.id);
                  onShare(series, place.id, top.confidence);
                  setSeries([]);
                }}
              />
            )}
          </View>
          {level === 'low' && <Text style={styles.meta}>Low-confidence photos stay on this phone and aren't shared.</Text>}
          <Button
            title={teaching ? 'Cancel' : level === 'low' ? '🧠 Know where you are? Teach it' : '🧠 Wrong place? Teach it'}
            kind="secondary"
            onPress={() => setTeaching((t) => !t)}
          />
          {teaching && (
            <View>
              <Text style={styles.meta}>Where did you take {series.length === 1 ? 'this photo' : 'these photos'}? (Saved on this phone only.)</Text>
              <View style={styles.row}>
                {pkg.trail.waypoints.map((w) => (
                  <Button key={w.id} title={w.name} kind={w.id === place.id ? 'selected' : 'secondary'} onPress={() => teach(w.id)} />
                ))}
              </View>
            </View>
          )}
        </View>
      )}
    </View>
  );
}

function Button({
  title,
  onPress,
  kind = 'primary',
  disabled,
}: {
  title: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'demo' | 'selected';
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.button, styles[kind], (pressed || disabled) && { opacity: 0.5 }]}
    >
      <Text style={[styles.buttonText, (kind === 'secondary' || kind === 'demo') && { color: '#1b3a2a' }]}>{title}</Text>
    </Pressable>
  );
}

// ---- App ----------------------------------------------------------------------

export default function App() {
  const [accepted, setAccepted] = useState(false);
  const [offline, setOffline] = useState(false);
  const [trails, setTrails] = useState<TrailSummary[] | null>(null);
  const [packages, setPackages] = useState<Record<string, TripPackage>>({});
  const [openTrailId, setOpenTrailId] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueuedUpload[]>([]);
  const [photoData, setPhotoData] = useState<Record<string, string>>({}); // photo id -> image saved on device
  const [refEmbeddings, setRefEmbeddings] = useState<Record<string, ReferenceEmbedding[]>>({}); // trail id -> fingerprints
  const [learnedPreviews, setLearnedPreviews] = useState<Record<string, string>>({}); // taught photo id -> image
  /** "Teach it": the hiker's photos become reference photos for that place on this device (no internet needed). */
  const learnPhotos = (trailId: string, photos: { id: string; preview: string; embedding: number[] }[], placeId: string) => {
    setRefEmbeddings((all) => ({
      ...all,
      [trailId]: learnPlace(all[trailId] ?? [], placeId, photos.map((p) => ({ photoId: p.id, embedding: p.embedding }))),
    }));
    setLearnedPreviews((m) => ({ ...m, ...Object.fromEntries(photos.map((p) => [LEARNED_PREFIX + p.id, p.preview])) }));
  };
  const blocked = useBlockedCount();
  const [picked, setPicked] = useState<LatLng | null>(null);
  const [placingHazard, setPlacingHazard] = useState(false); // "Report a hazard" pressed: waiting for a tap on the trail
  const [placeId, setPlaceId] = useState<string | null>(null);
  const [planText, setPlanText] = useState('');
  const [listening, setListening] = useState(false);
  const dictation = useRef(new Dictation());
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recognizer = useRef<any>(null);
  // The "Ready to hike" checklist for the most recent download (per trail).
  // (note: what the planner arranged, e.g. "Planned for Saturday · showing fall photos")
  const [readiness, setReadiness] = useState<{ trailId: string; report: DownloadReport; dismissed: boolean; note?: string } | null>(null);
  // The planner conversation: what OffGrid last asked, and the recent back-and-forth.
  const [plannerState, setPlannerState] = useState<PlannerState>(IDLE);
  const [chat, setChat] = useState<{ who: 'you' | 'offgrid'; text: string }[]>([]);
  const [season, setSeason] = useState<Season | 'all'>('all');
  const [viewerPhoto, setViewerPhoto] = useState<LandmarkPhoto | null>(null);
  const [severity, setSeverity] = useState<HazardSeverity>('moderate');
  const [query, setQuery] = useState('');
  const [showAddTrail, setShowAddTrail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const pkg = openTrailId ? packages[openTrailId] ?? null : null;
  const [sosOpen, setSosOpen] = useState(false);
  const [friendFor, setFriendFor] = useState<string | null>(null);
  const hiking = useHike((id) => {
    const h = Object.values(packages).flatMap((p) => p.hazards).find((x) => x.id === id);
    return h ? `${HAZARD_TYPES.find((t) => t.type === h.hazardType)?.label ?? 'hazard'} (${h.severity})` : 'a reported hazard';
  });

  const run = useCallback(async (fn: () => Promise<void>) => {
    setError('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? (e.message !== e.code ? e.message : describeFailure(e)) : describeFailure(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const loadTrails = useCallback(
    () => run(async () => setTrails(await api<TrailSummary[]>(offline, 'GET', '/trails/search'))),
    [offline, run],
  );
  useEffect(() => {
    if (accepted && !offline) loadTrails();
  }, [accepted, offline, loadTrails]);

  /** Downloads a trail; `date` (the trip day, default today) picks which day's forecast is saved with it. */
  const fetchPackage = async (trailId: string, date: Date = new Date()) => {
    const p = await api<TripPackage>(offline, 'POST', `/trails/${encodeURIComponent(trailId)}/package`, { date: date.toLocaleDateString('en-CA') });
    setPackages((prev) => ({ ...prev, [trailId]: p }));
    return p;
  };

  /**
   * Saves a trail's reference photos ON THE DEVICE (as data URIs) and
   * fingerprints them, so the gallery and "Where am I?" work with no internet.
   */
  const saveForOffline = async (p: TripPackage) => {
    const photos = p.landmarkPhotos.filter(isWebImage);
    const saved: Record<string, string> = {};
    const embeddings: ReferenceEmbedding[] = [];
    // Four downloads at a time (much faster than one by one, still gentle on Wikimedia).
    let next = 0;
    const worker = async () => {
      while (next < photos.length) {
        const photo = photos[next++];
        try {
          const data = photoData[photo.id] ?? (await toDataUri(assetUrl(photo.thumbnailUrl ?? photo.uri)));
          saved[photo.id] = data;
          if (/^data:image\/jpe?g/i.test(data)) {
            embeddings.push({ placeId: photo.waypointId, photoId: photo.id, embedding: fingerprint(decodeJpeg(data)) });
          }
        } catch {
          // One photo failing (e.g. rate-limited) shouldn't stop the rest.
        }
        setStatus(`Saving photos for offline use… ${Object.keys(saved).length}/${photos.length}`);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, photos.length) }, worker));
    setPhotoData((prev) => ({ ...prev, ...saved }));
    // Keep what the hiker taught (see learnPhotos) when the trail is saved again.
    setRefEmbeddings((prev) => ({ ...prev, [p.trailId]: [...embeddings, ...(prev[p.trailId] ?? []).filter((r) => isLearned(r.photoId))] }));
    const report: DownloadReport = {
      trailName: p.trail.name,
      places: p.trail.waypoints.length,
      sideTrails: p.trail.branches?.length ?? 0,
      photosSaved: Object.keys(saved).length,
      photosTotal: photos.length,
      matchablePlaces: new Set(embeddings.map((e) => e.placeId)).size,
      hazards: p.hazards.length,
      checkedAt: new Date(),
      mapDetail: p.trail.terrain ? 'terrain' : p.trail.elevationProfile.length > 1 ? 'heights' : 'simple',
    };
    setReadiness({ trailId: p.trailId, report, dismissed: false });
    setStatus('');
    return report;
  };
  const photoSrc = (p: LandmarkPhoto): string | null =>
    photoData[p.id] ?? (offline ? null : assetUrl(p.thumbnailUrl ?? p.uri));

  const openTrail = (trailId: string) =>
    run(async () => {
      setPicked(null);
      setPlaceId(null);
      if (!offline) {
        const p = await fetchPackage(trailId); // first download, or refresh while we have signal
        setOpenTrailId(trailId);
        await saveForOffline(p); // shows the "Ready to hike" checklist
      } else {
        setStatus('Opened from this device (no internet needed).');
      }
      setOpenTrailId(trailId);
    });

  /** Adds OffGrid's side of the planner conversation (text only). */
  const say = (text: string) => {
    setChat((c) => [...c.slice(-5), { who: 'offgrid', text }]);
  };

  const resetPlanner = () => {
    setPlannerState(IDLE);
    setChat([]);
    setPlanText('');
  };

  /**
   * Leave the trail page and start planning again, e.g. after looking at a route you
   * don't like. The download stays (✓ in the list) and a hike in progress keeps running.
   */
  const scrollRef = useRef<{ scrollTo: (o: { y: number; animated?: boolean }) => void } | null>(null);
  const backToPlanning = () => {
    setOpenTrailId(null);
    setPicked(null);
    setPlaceId(null);
    setStatus('');
    setError('');
    setFriendFor(null);
    resetPlanner();
    setScrollToTop((n) => n + 1); // scrolled once the planning page has rendered (effect below)
  };
  const [scrollToTop, setScrollToTop] = useState(0);
  useEffect(() => {
    if (!scrollToTop) return;
    scrollRef.current?.scrollTo({ y: 0, animated: false }); // phones
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      // In browsers the ref isn't passed through, so scroll the element itself (testID → data-testid).
      const el = document.querySelector('[data-testid="main-scroll"]');
      if (el) el.scrollTop = 0;
      window.scrollTo(0, 0);
    }
  }, [scrollToTop]);

  /** Downloads the chosen trail and its photos, sets the season, and confirms. */
  const finishPlan = async (trailId: string, rawName: string, when: WhenInfo) => {
    const name = tidyTrailName(rawName);
    setStatus(`Planning ${name}: downloading the trail, photos and forecast…`);
    const p = await fetchPackage(trailId, when.date ?? new Date());
    setPicked(null);
    setPlaceId(null);
    setOpenTrailId(trailId);
    const report = await saveForOffline(p);
    if (when.season) setSeason(when.season);
    setPlannerState(IDLE);
    setChat([]);
    setStatus('');
    // One confirmation: the "Ready to hike" card, with what the planner arranged.
    const note = [when.when ? `Planned for ${when.when}` : 'Planned', when.season && report.photosSaved > 0 ? `showing ${when.season} photos` : '']
      .filter(Boolean)
      .join(' · ');
    setReadiness((r) => (r && r.trailId === trailId ? { ...r, note } : r));
  };

  /** A trail chosen from "hiking places near …": import it near that town, then plan it. */
  const planNearby = async (trail: NearbyTrail, near: string, when: WhenInfo) => {
    setChat((c) => [...c.slice(-5), { who: 'offgrid', text: `Planning ${tidyTrailName(trail.name)}…` }]);
    // Featured trails are already on the server: no OpenStreetMap lookup needed.
    if (trail.trailId) return finishPlan(trail.trailId, trail.name, when);
    try {
      const t = await api<TrailSummary>(offline, 'POST', '/trails/import', { query: trail.name, near });
      setTrails(await api<TrailSummary[]>(offline, 'GET', '/trails/search'));
      await finishPlan(t.id, t.name, when);
    } catch (e) {
      say(`Sorry, I couldn't load ${tidyTrailName(trail.name)}. ${describeFailure(e)}`);
    }
  };

  /** Sort buttons on the nearby results (same as saying "longest", "hardest", …). */
  const resort = (sort: SortKey) => {
    if (plannerState.step !== 'choosing') return;
    const st = plannerState;
    const a = showResults({ type: 'discover', near: st.near, radiusMiles: st.radiusMiles, sort, when: st.when, filter: st.filter }, st.results, { vague: st.vague });
    setPlannerState(a.state);
  };

  /**
   * "Plan by voice" as a short conversation (rules in mobile/src/core/tripPlannerDialog.ts):
   * if the place is unclear or not found, OffGrid asks which trail, then what
   * town and state, then for another name or the park it's in.
   */
  const planTrip = () =>
    run(async () => {
      try {
        await planTripSteps();
      } catch (e) {
        // Any failure is answered in the conversation, never silently elsewhere on the page.
        setPlannerState(IDLE);
        say(`Sorry, that didn't work. ${describeFailure(e)}`);
      }
    });

  const planTripSteps = async () => {
      const text = planText.trim();
      if (!text) return;
      // Stop the mic: anything it delivers late must not refill the box (BUG-029).
      dictation.current.stop();
      recognizer.current?.stop?.();
      setListening(false);
      if (offline) return say("You're offline. Planning needs signal, so go back online first.");
      setChat((c) => [...c.slice(-5), { who: 'you', text }]);
      setPlanText('');
      const list = trails ?? (await api<TrailSummary[]>(offline, 'GET', '/trails/search'));
      let action: PlannerAction = respond(plannerState, text, list);
      for (let step = 0; step < 4; step++) {
        if (action.type === 'ask') {
          setPlannerState(action.state);
          return say(action.question);
        }
        if (action.type === 'give_up') {
          setPlannerState(IDLE);
          return say(action.message);
        }
        if (action.type === 'show') {
          setPlannerState(action.state);
          return say(action.message);
        }
        if (action.type === 'pick') {
          return planNearby(action.trail, action.near, action.when);
        }
        if (action.type === 'discover') {
          const d: Extract<PlannerAction, { type: 'discover' }> = action;
          setStatus(`Looking for trails within ${d.radiusMiles} miles of ${d.near}…`);
          say(`Looking for trails within ${d.radiusMiles} miles of ${d.near}…`);
          try {
            const found = await api<{ results: NearbyTrail[]; notice?: string; vague?: boolean }>(offline, 'POST', '/trails/nearby', { near: d.near, radiusMiles: d.radiusMiles, ...(d.filter ? { filter: d.filter } : {}) });
            setStatus('');
            if (found.notice) say(found.notice);
            action = showResults(d, found.results, { vague: found.vague });
          } catch (e) {
            setStatus('');
            const code = e instanceof ApiError ? e.code : '';
            if (code === 'place_not_found' || code === 'invalid_place') {
              action = {
                type: 'ask',
                question: `I couldn't find "${d.near}". Which town should I search near? For example, "Needham, MA".`,
                state: { step: 'need_area', radiusMiles: d.radiusMiles, sort: d.sort, when: d.when, asked: 2 },
              };
            } else {
              setPlannerState(IDLE);
              return say(describeFailure(e));
            }
          }
          continue;
        }
        if (action.type === 'open') {
          const trailId = action.trailId;
          return finishPlan(trailId, list.find((t) => t.id === trailId)?.name ?? 'your trail', action.when);
        }
        // search: look it up on OpenStreetMap (near a town if the hiker named one)
        const search: Extract<PlannerAction, { type: 'search' }> = action;
        setStatus(`Looking up "${search.name}"${search.near ? ` near ${search.near}` : ''} on OpenStreetMap…`);
        say(`Looking up "${search.name}"${search.near ? ` near ${search.near}` : ''} on OpenStreetMap. This can take up to a minute…`);
        try {
          const t = await api<TrailSummary>(offline, 'POST', '/trails/import', {
            query: search.name,
            ...(search.near ? { near: search.near } : {}),
          });
          setTrails(await api<TrailSummary[]>(offline, 'GET', '/trails/search'));
          return finishPlan(t.id, t.name, search.when);
        } catch (e) {
          const code = e instanceof ApiError ? e.code : '';
          setStatus('');
          if (code === 'trail_not_found_in_openstreetmap') {
            action = afterSearchNotFound(search);
          } else if (code === 'place_not_found' || code === 'invalid_place') {
            action = {
              type: 'ask',
              question: `I couldn't find the town "${search.near}". Which town and state is it in? For example, "Canton, Massachusetts".`,
              state: { step: 'need_town', name: search.name, when: search.when, asked: search.asked + 1 },
            };
          } else if (code === 'invalid_trail_query') {
            action = { type: 'ask', question: 'Could you say just the trail or park name?', state: { step: 'need_trail', when: search.when, asked: search.asked + 1 } };
          } else {
            setPlannerState(IDLE);
            return say(describeFailure(e));
          }
        }
      }
      // Never end without a reply.
      setPlannerState(IDLE);
      say("Sorry, I couldn't work that out. Try a trail or park name and a day, like \"Walden Pond on Saturday\".");
  };

  const listen = () => {
    if (!BrowserSpeechRecognition) return;
    const r = new BrowserSpeechRecognition();
    r.lang = 'en-US';
    r.interimResults = true;
    // Keep listening through natural pauses ("let's find something… in eastern Vermont"):
    // stop after ~3 s of silence, when "■ Done" is pressed, or after a minute.
    r.continuous = true;
    const SILENCE_MS = 3000;
    let silence: ReturnType<typeof setTimeout> | undefined;
    const quietFor = () => {
      clearTimeout(silence);
      silence = setTimeout(() => r.stop(), SILENCE_MS);
    };
    const cap = setTimeout(() => r.stop(), 60_000);
    // Speaking again ADDS to what's already in the box (BUG-023); results after "Plan it" are ignored (BUG-029).
    dictation.current.start(planText);
    recognizer.current = r;
    // Ask for the engine's top guesses and keep the one that names a known trail or place
    // ("western mass" over "waste and mass"), not always the first.
    r.maxAlternatives = 5;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    r.onresult = (e: any) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const segments: any[] = Array.from(e.results);
      const done = segments.length > 0 && segments.every((x) => x.isFinal);
      const guess = (k: number) => segments.map((x) => (x[k] ?? x[0]).transcript).join(' ');
      const most = Math.max(1, ...segments.map((x) => x.length ?? 1));
      const heard = done ? pickBestTranscript(Array.from({ length: most }, (_, k) => guess(k)), trails ?? []) : guess(0);
      const next = dictation.current.result(heard);
      if (next !== null) setPlanText(next);
      quietFor(); // still talking: wait for the next pause
    };
    const finish = () => {
      clearTimeout(silence);
      clearTimeout(cap);
      dictation.current.stop();
      setListening(false);
    };
    r.onend = finish;
    r.onerror = finish;
    setListening(true);
    r.start();
    quietFor();
  };
  /** "■ Done": stop listening now (what was heard stays in the box). */
  const stopListening = () => recognizer.current?.stop?.();

  // In a browser, closing the tab would erase downloads and unsent changes: ask first.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    if (Object.keys(packages).length === 0 && queue.length === 0) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Some browsers only show the prompt when this is a non-empty string.
      e.returnValue = 'Closing OffGrid erases your downloaded trails and unsent changes.';
      return e.returnValue;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [packages, queue]);

  const importTrail = () =>
    run(async () => {
      const t = await api<TrailSummary & { photos?: number }>(offline, 'POST', '/trails/import', { query });
      setQuery('');
      const pics = t.photos ? `, ${t.photos} photo${t.photos === 1 ? '' : 's'}` : ', no photos found nearby';
      const rated = t.difficulty ? `, ${t.difficulty} (+${Math.round(t.elevationGainMeters * 3.28084)} ft)` : '';
      setStatus(`Added "${t.name}" from OpenStreetMap (${(t.distanceMeters / 1609).toFixed(1)} mi${rated}${pics}).`);
      await loadTrails();
    });

  /** Sends a report/vote now, or queues it on the device if offline. */
  const send = (item: QueuedUpload) => {
    if (item.kind === 'report') hiking.count('hazardsReported');
    if (item.kind === 'vote' && item.body.voterId === DEVICE_HIKER_ID) hiking.count('hazardsConfirmed');
    if (item.kind === 'photo') hiking.count('photosShared');
    return sendNow(item);
  };
  const sendNow = (item: QueuedUpload) =>
    run(async () => {
      if (offline) {
        setQueue((q) => [...q, item]);
        setStatus(`Saved on this device: ${item.label}. It will sync when you're back online.`);
        return;
      }
      const ack = await api<{ message?: string }>(offline, 'POST', UPLOAD_PATH[item.kind], item.body);
      setStatus(ack.message ?? `${item.label}: sent.`);
      await fetchPackage(item.trailId);
    });

  const reportAt = (type: HazardType) => {
    if (!pkg || !picked) return;
    const label = `${HAZARD_TYPES.find((t) => t.type === type)?.label} (${severity})`;
    send({
      kind: 'report',
      trailId: pkg.trailId,
      label,
      location: picked,
      body: {
        id: makeId('report'),
        trailId: pkg.trailId,
        hazardType: type,
        severity,
        reportedAt: new Date().toISOString(),
        location: picked, // TODO: also attach the phone's real GPS fix (expo-location)
        gpsWeakOrMissing: false,
        reporterId: DEVICE_HIKER_ID,
      },
    });
    setPicked(null);
  };

  const voteOn = (h: HazardReport, vote: 'still_there' | 'not_there', voterId: string) => {
    if (!pkg) return;
    send({
      kind: 'vote',
      trailId: pkg.trailId,
      label: vote === 'not_there' ? '"Not there"' : 'simulated hiker confirmation',
      body: {
        id: makeId('vote'),
        incidentId: h.id,
        trailId: pkg.trailId,
        vote,
        observedAt: new Date().toISOString(),
        location: hazardPosition(h, pkg),
        gpsWeakOrMissing: false,
        voterId,
      },
    });
  };

  const goOffline = () => {
    net.setOffline(true);
    setOffline(true);
    setStatus('Offline: the app can no longer reach the internet. Everything below runs from this device.');
  };

  /** Photos from "Where am I?" become reference-photo contributions (queued if offline). */
  const sharePhotos = (photos: { base64: string; preview: string }[], waypointId: string, confidence: number) => {
    if (!pkg) return;
    const place = pkg.trail.waypoints.find((w) => w.id === waypointId);
    for (const ph of photos) {
      send({
        kind: 'photo',
        trailId: pkg.trailId,
        label: `photo of ${place?.name ?? 'the trail'} (${CONFIDENCE_LABEL[confidenceLevel(confidence)].toLowerCase()} match)`,
        preview: ph.preview,
        body: {
          id: makeId('photo'),
          trailId: pkg.trailId,
          waypointHintId: waypointId,
          capturedAt: new Date().toISOString(),
          location: place?.location,
          gpsWeakOrMissing: true, // place inferred from the photo match, not GPS
          imageBase64: ph.base64,
          contributorId: DEVICE_HIKER_ID,
        },
      });
    }
  };

  /** Back online: send everything queued, in order; stop at the first failure and keep the rest. */
  const goOnline = () => {
    net.setOffline(false);
    setOffline(false);
    if (queue.length === 0) return;
    run(async () => {
      let sent = 0;
      const touched = new Set<string>();
      for (const item of queue) {
        try {
          await api(false, 'POST', UPLOAD_PATH[item.kind], item.body);
        } catch (e) {
          setQueue(queue.slice(sent));
          throw new Error(`Synced ${sent} of ${queue.length}; the rest will retry. (${e instanceof Error ? e.message : e})`);
        }
        sent++;
        touched.add(item.trailId);
      }
      setQueue([]);
      for (const id of touched) {
        const p = await api<TripPackage>(false, 'POST', `/trails/${encodeURIComponent(id)}/package`, {});
        setPackages((prev) => ({ ...prev, [id]: p }));
      }
      setStatus(`Back online: synced ${sent} saved change${sent === 1 ? '' : 's'}.`);
    });
  };

  const header = (
    <View style={styles.headerBar}>
    <View style={[styles.header, { flexDirection: 'row', alignItems: 'center' }]}>
      <Wordmark height={46} />
      <View style={{ flex: 1 }} />
      {accepted && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={offline ? 'Demo: go back online' : 'Demo: go offline'}
          onPress={() => (offline ? goOnline() : goOffline())}
          style={({ pressed }) => [styles.demoNetBtn, offline && styles.offlineBtnOn, pressed && { opacity: 0.7 }]}
        >
          <Text style={styles.demoNetText}>{offline ? 'Back online' : '🧪 Go offline'}</Text>
          <Text style={styles.demoNetSub}>demo</Text>
        </Pressable>
      )}
      {accepted && (
        <Pressable accessibilityRole="button" accessibilityLabel="Emergency" onPress={() => setSosOpen(true)} style={styles.sosBtn}>
          <Text style={styles.sosBtnText}>🆘 SOS</Text>
        </Pressable>
      )}
    </View>
    </View>
  );

  if (!accepted) {
    // Landing page: what OffGrid is, then the safety note to accept.
    return (
      <SafeAreaView style={styles.landing}>
        <StatusBar style="dark" />
        <ScrollView contentContainerStyle={styles.landingInner}>
          <View style={styles.landingHero}>
            <FullLogo width={340} />
          </View>
          <View style={styles.landingFeatures}>
            {[
              ['🗣️', 'Plan any hike by voice or text', 'Walden Pond to Mount Wachusett, easy to hard'],
              ['📥', 'Download it with signal', 'Trail map, photos, places and the forecast'],
              ['📍', 'Navigate with no bars', 'GPS, the way back if you wander off, and SOS'],
              ['⚠️', 'Hazards from other hikers', 'Downed trees, flooding, confirmed on the trail'],
            ].map(([icon, title, sub]) => (
              <View key={title} style={styles.landingFeature}>
                <Text style={styles.landingIcon}>{icon}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.landingFeatureTitle}>{title}</Text>
                  <Text style={styles.landingFeatureSub}>{sub}</Text>
                </View>
              </View>
            ))}
          </View>
          <View style={styles.landingNote}>
            <Text style={styles.landingNoteTitle}>Before you go</Text>
            <Text style={styles.landingNoteBody}>
              OffGrid is a student project. Trail and hazard information is community-reported and may be wrong or
              out of date. Always use your own judgment, carry a paper map, and follow posted signs and park rules.
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="I understand, let's go"
            onPress={() => setAccepted(true)}
            style={({ pressed }) => [styles.landingButton, pressed && { opacity: 0.85 }]}
          >
            <Text style={styles.landingButtonText}>I understand, let's go</Text>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    );
  }

  const visibleTrails: TrailSummary[] = offline
    ? Object.values(packages).map((p) => p.trail)
    : (trails ?? []).filter((t) => t.id !== 'shadow-creek-loop'); // fictional fixture used by tests, not a real hike
  const queuedHere = queue.filter((q): q is Extract<QueuedUpload, { kind: 'report' }> => q.kind === 'report' && q.trailId === pkg?.trailId);

  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar style="dark" />
      <ScrollView ref={scrollRef as never} testID="main-scroll" contentContainerStyle={{ paddingBottom: 40 }}>
        {header}
        <View style={styles.column}>

        {offline && (
          <View style={[styles.netBar, styles.netBarOffline]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.netTitle}>Offline (demo): no internet</Text>
              <Text style={styles.meta}>
                {`${queue.length} change${queue.length === 1 ? '' : 's'} saved on this device, waiting to sync`}
              </Text>
              <Text style={styles.proof} accessibilityLabel="Blocked internet requests">
                Internet requests blocked: {blocked} · sent: 0
              </Text>
            </View>
          </View>
        )}

        {(offline || Object.keys(packages).length > 0) && (
          <View style={styles.keepOpen} accessibilityRole="alert">
            <Text style={styles.keepOpenText}>
              <Text style={styles.keepOpenTitle}>📌 Keep OffGrid open</Text> until you're back in signal. Switching apps is fine;
              closing it erases your downloads and anything waiting to sync.
            </Text>
          </View>
        )}

        {!!error && <Text style={styles.error}>{error}</Text>}
        {!!status && <Text style={styles.status}>{status}</Text>}


        {!pkg && hiking.hike && !hiking.hike.summary && (
          <View style={styles.hikeOnBanner} accessibilityLabel="Hike in progress">
            <Text style={styles.hikeOnText}>
              🥾 Hike in progress: {tidyTrailName(packages[hiking.hike.trailId]?.trail.name ?? 'your trail')}
            </Text>
            <View style={styles.row}>
              <Button title="Return to hike" onPress={() => setOpenTrailId(hiking.hike!.trailId)} />
              <Button title="Cancel hike" kind="secondary" onPress={hiking.cancel} />
            </View>
          </View>
        )}

        {!pkg && (
          <>
            <View style={[styles.card, styles.heroCard]}>
              <Text style={styles.heroTitle} accessibilityRole="header">Where do you want to hike?</Text>
              <Text style={styles.meta}>
                Say it or type it, the way you'd tell a friend: a trail and a day, or the kind of hike and roughly where.
                {BrowserSpeechRecognition ? '' : " On a phone, tap the box and use your keyboard's microphone to speak."}
              </Text>
              {plannerState.step === 'idle' && chat.length === 0 && (
                <View style={styles.wrap} accessibilityLabel="Example requests">
                  {EXAMPLE_REQUESTS.map((ex) => (
                    <Pressable key={ex} onPress={() => setPlanText(ex)} style={({ pressed }) => [styles.chip, pressed && { opacity: 0.6 }]} disabled={offline}>
                      <Text style={styles.chipText}>{ex}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
              {chat.length > 0 && (
                <View style={styles.chat}>
                  {chat.map((m, i) => (
                    <View key={i} style={[styles.bubble, m.who === 'you' ? styles.bubbleYou : styles.bubbleOffgrid]}>
                      <Text style={[styles.bubbleText, m.who === 'you' && { color: '#fff' }]}>
                        {m.who === 'offgrid' ? 'OffGrid: ' : 'You: '}
                        {m.text}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
              {plannerState.step === 'choosing' && (
                <View style={{ gap: 8 }}>
                  <Text style={styles.label}>
                    {plannerState.results.length} trail{plannerState.results.length === 1 ? "" : "s"} {plannerState.vague ? `in and around ${plannerState.near}` : `within ${plannerState.radiusMiles} mi of ${plannerState.near}`}
                  </Text>
                  <View style={styles.wrap}>
                    {(['closest', 'longest', 'shortest', 'easiest', 'hardest', 'quickest'] as SortKey[]).map((k) => (
                      <Button
                        key={k}
                        title={k[0].toUpperCase() + k.slice(1)}
                        kind={plannerState.step === 'choosing' && plannerState.sort === k ? 'selected' : 'secondary'}
                        onPress={() => resort(k)}
                      />
                    ))}
                  </View>
                  {plannerState.results.map((t, i) => (
                    <View key={t.name} style={styles.resultRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.trailName}>
                          {i + 1}. {tidyTrailName(t.name)}
                        </Text>
                        <Text style={styles.meta}>
                          {t.kind === 'park' ? 'Park: loop mapped and rated when you pick it' : `${miles(t.lengthMeters)} mi · ~${formatMinutes(t.estimatedMinutes)}`} ·{' '}
                          {plannerState.step === 'choosing' && plannerState.vague
                            ? t.town ?? 'town unknown'
                            : `${miles(t.distanceFromCenterMeters)} mi away`}
                        </Text>
                        {t.kind !== 'park' && (
                          <Text style={[styles.diffBadge, styles[`diff_${t.difficulty}`]]}>
                            {t.trailId ? `★ featured · ${t.difficulty}` : `${t.difficulty} (est.)`}
                          </Text>
                        )}
                      </View>
                      <Button
                        title="Plan this"
                        onPress={() => {
                          if (plannerState.step === 'choosing') {
                            const near = plannerState.near;
                            const when = plannerState.when;
                            run(() => planNearby(t, near, when));
                          }
                        }}
                      />
                    </View>
                  ))}
                  <Text style={styles.meta}>
                    Difficulty is estimated from length and OpenStreetMap trail tags (no elevation data yet). Time assumes about 2 mph.
                  </Text>
                </View>
              )}
              <TextInput
                accessibilityLabel="Trip request"
                value={planText}
                onChangeText={setPlanText}
                placeholder={
                  plannerState.step === 'idle'
                    ? 'Where and when? Or "hiking places near Needham"'
                    : plannerState.step === 'choosing'
                      ? 'Say "hardest", "number 2", a name…'
                      : 'Your answer…'
                }
                multiline
                maxLength={300}
                style={[styles.input, { minHeight: 64 }]}
                editable={!offline}
              />
              <View style={styles.row}>
                {BrowserSpeechRecognition && (
                  <Button title={listening ? '■ Done (listening…)' : '🎤 Speak'} kind={listening ? 'selected' : 'secondary'} onPress={listening ? stopListening : listen} disabled={offline} />
                )}
                <Button
                  title={plannerState.step === 'idle' ? 'Plan it' : 'Answer'}
                  onPress={planTrip}
                  disabled={offline || busy || planText.trim().length < 2}
                />
                {chat.length > 0 && <Button title="Start over" kind="secondary" onPress={resetPlanner} />}
              </View>
            </View>

            {!showAddTrail ? (
              <Pressable onPress={() => setShowAddTrail(true)} accessibilityRole="button" style={styles.linkRow}>
                <Text style={styles.link}>Know the trail's name? Add it from OpenStreetMap →</Text>
              </Pressable>
            ) : (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Add a trail</Text>
              <Text style={styles.meta}>Any named trail around Wellesley/MetroWest, from OpenStreetMap.</Text>
              <View style={styles.row}>
                <TextInput
                  accessibilityLabel="Trail name"
                  value={query}
                  onChangeText={setQuery}
                  placeholder="e.g. Rocky Ledges"
                  maxLength={60}
                  style={styles.input}
                  onSubmitEditing={importTrail}
                  editable={!offline}
                />
                <Button title="Add" onPress={importTrail} disabled={offline || busy || query.trim().length < 2} />
              </View>
            </View>
            )}

            <View style={styles.card}>
              <Text style={styles.cardTitle}>{offline ? 'Downloaded trails' : 'Trails'}</Text>
              {!offline && trails === null && !error && <Text style={styles.body}>Loading…</Text>}
              {offline && visibleTrails.length === 0 && (
                <Text style={styles.body}>Nothing downloaded. Go online and open a trail to download it.</Text>
              )}
              {visibleTrails.some((t) => t.featured) && <Text style={styles.label}>Well-known Massachusetts hikes, easy to hard</Text>}
              {visibleTrails
                .filter((t) => t.featured)
                .sort((a, b) => (a.difficultyScore ?? 0) - (b.difficultyScore ?? 0))
                .map((t) => (
                  <Pressable
                    key={t.id}
                    onPress={() => openTrail(t.id)}
                    style={(state) => [styles.trailCard, (state.pressed || (state as { hovered?: boolean }).hovered) && styles.trailCardHover]}
                    accessibilityLabel={`Featured trail ${t.name}`}
                  >
                    {t.coverPhotoUrl && !offline ? (
                      <Image source={{ uri: t.coverPhotoUrl }} style={styles.trailCover} resizeMode="cover" />
                    ) : (
                      <View style={[styles.trailCover, styles.trailCoverEmpty]}>
                        <Text style={{ fontSize: 28 }}>🌲</Text>
                      </View>
                    )}
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text style={styles.trailName} numberOfLines={2}>
                        {t.name}
                      </Text>
                      <Text style={styles.meta}>
                        {t.town} · {(t.distanceMeters / 1609.344).toFixed(1)} mi · +{Math.round(t.elevationGainMeters * 3.28084)} ft · ~{formatMinutes(t.estimatedMinutes ?? 0)}
                      </Text>
                      {t.blurb ? <Text style={styles.meta} numberOfLines={2}>{t.blurb}</Text> : null}
                      <View style={styles.row}>
                        {t.difficulty && <Text style={[styles.diffBadge, styles[`diff_${t.difficulty}`]]}>{t.difficulty}</Text>}
                        {packages[t.id] && <Text style={[styles.diffBadge, styles.savedBadge]}>✓ saved offline</Text>}
                      </View>
                    </View>
                  </Pressable>
                ))}
              {visibleTrails.some((t) => t.featured) && visibleTrails.some((t) => !t.featured) && <Text style={styles.label}>Other trails</Text>}
              {visibleTrails.filter((t) => !t.featured).map((t) => (
                <Pressable key={t.id} onPress={() => openTrail(t.id)} style={styles.trailRow}>
                  <Text style={styles.trailName}>
                    {t.name}
                    {packages[t.id] ? '  ✓ downloaded' : ''}
                  </Text>
                  <Text style={styles.meta}>
                    {(t.distanceMeters / 1609).toFixed(1)} mi
                    {t.elevationGainMeters ? ` · +${Math.round(t.elevationGainMeters * 3.28084)} ft` : ''}
                    {t.estimatedMinutes ? ` · ~${formatMinutes(t.estimatedMinutes)}` : ''} · {t.region}
                    {t.dataSource === 'openstreetmap' ? ' · OpenStreetMap' : ''}
                  </Text>
                  {t.difficulty && <Text style={[styles.diffBadge, styles[`diff_${t.difficulty}`]]}>{t.difficulty}</Text>}
                </Pressable>
              ))}
            </View>
          </>
        )}

        {/* Always at the top of a trail page: don't like this route? plan another. */}
        {pkg && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Plan a different hike"
            onPress={backToPlanning}
            style={({ pressed }) => [styles.backBig, pressed && { opacity: 0.85 }]}
          >
            <Text style={styles.backBigText}>← Plan a different hike</Text>
            <Text style={styles.backBigSub} numberOfLines={1}>
              Now viewing: {tidyTrailName(pkg.trail.name)}
            </Text>
          </Pressable>
        )}

        {pkg && readiness && readiness.trailId === pkg.trailId && !readiness.dismissed && (() => {
          const r = readinessFor(readiness.report);
          return (
            <View style={[styles.readyCard, !r.ready && styles.readyCardWarn]} accessibilityLabel="Ready to hike checklist">
              <Text style={styles.readyTitle}>
                {r.ready ? '✅ ' : '⚠️ '}
                {r.headline}
              </Text>
              {readiness.note ? <Text style={styles.readyNote}>{readiness.note}</Text> : null}
              {(() => {
                // A preview of the trail: up to 4 photos, different places first,
                // this trip's season first. Tap one for full size and credit.
                const seen = new Set<string>();
                const ordered = [...pkg.landmarkPhotos]
                  .filter((p) => photoSrc(p))
                  .sort((a, b) => Number(b.season === season) - Number(a.season === season));
                const firstPerPlace = ordered.filter((p) => !seen.has(p.waypointId) && seen.add(p.waypointId));
                const preview = [...firstPerPlace, ...ordered.filter((p) => !firstPerPlace.includes(p))].slice(0, 4);
                if (preview.length === 0) return null;
                return (
                  <View style={styles.previewRow} accessibilityLabel="Trail photo preview">
                    {preview.map((p) => (
                      <Pressable key={p.id} onPress={() => setViewerPhoto(p)} style={styles.previewCell} accessibilityLabel={p.title ?? 'Trail photo'}>
                        <Image source={{ uri: photoSrc(p)! }} style={styles.previewImg} />
                      </Pressable>
                    ))}
                  </View>
                );
              })()}
              {r.items.map((item, i) => (
                <Text key={i} style={styles.readyItem}>
                  {item.ok ? '✓' : '✗'} {item.text}
                </Text>
              ))}
              <WeatherCard pkg={pkg} />
              <Text style={styles.readyAdvice}>{r.advice}</Text>
              <View style={styles.row}>
                {!r.ready && !offline && (
                  <Button title="Retry missing photos" onPress={() => openTrail(pkg.trailId)} />
                )}
                <Button title="Got it" kind="secondary" onPress={() => setReadiness({ ...readiness, dismissed: true })} />
              </View>
            </View>
          );
        })()}

        {pkg && hiking.hike?.trailId === pkg.trailId && (
          <HikePanel
            pkg={pkg}
            h={hiking.hike}
            onToggleBack={hiking.toggleBack}
            onEnd={hiking.end}
            onClose={hiking.close}
            onCancel={hiking.cancel}
            onDismissHazard={hiking.dismissHazard}
          />
        )}
        {pkg && friendFor === pkg.trailId && <TellAFriend trail={pkg.trail} onClose={() => setFriendFor(null)} />}

        {pkg && (
          <>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{tidyTrailName(pkg.trail.name)}</Text>
              <Text style={styles.meta}>
                {(pkg.trail.distanceMeters / 1609).toFixed(1)} mi · version {pkg.trailVersion} · saved on this device
              </Text>
              {hiking.hike && !hiking.hike.summary && hiking.hike.trailId !== pkg.trailId && (
                <Text style={styles.meta}>
                  You have a hike in progress on {tidyTrailName(packages[hiking.hike.trailId]?.trail.name ?? 'another trail')}. Starting
                  here ends it.
                </Text>
              )}
              {(!hiking.hike || !!hiking.hike.summary || hiking.hike.trailId !== pkg.trailId) && (
                <View style={styles.row}>
                  <Button title="🥾 Start hike" onPress={() => hiking.startGps(pkg)} />
                  <Button title="🧪 Simulate hike" kind="demo" onPress={() => hiking.startSimulated(pkg)} />
                  {friendFor !== pkg.trailId && <Button title="📨 Tell a friend" kind="secondary" onPress={() => setFriendFor(pkg.trailId)} />}
                </View>
              )}
              <View style={styles.row}>
                <Button
                  title="⚠️ Report a hazard"
                  kind="secondary"
                  onPress={() => {
                    // On a hike: right where you are. Otherwise: tap the spot on the trail.
                    const here = hiking.hike?.trailId === pkg.trailId && !hiking.hike.summary ? hiking.latestFix()?.location ?? null : null;
                    setError('');
                    if (here) {
                      setPicked(here);
                      setPlacingHazard(false);
                    } else {
                      setPicked(null);
                      setPlacingHazard(true);
                    }
                  }}
                />
              </View>
              {placingHazard && !picked && (
                <View style={styles.placeHint} accessibilityLabel="Place the hazard">
                  <Text style={styles.placeHintText}>👇 Tap the trail on the map where the hazard is (a downed tree, flooding, ice…).</Text>
                  <Button title="Cancel" kind="secondary" onPress={() => setPlacingHazard(false)} />
                </View>
              )}
              {!readiness || readiness.trailId !== pkg.trailId || readiness.dismissed ? <WeatherCard pkg={pkg} /> : null}
              <RouteMap
                pkg={pkg}
                track={hiking.hike?.trailId === pkg.trailId ? hiking.track() : []}
                guide={hiking.hike?.wayBack?.line ?? hiking.hike?.backToStart?.line ?? []}
                you={hiking.hike?.trailId === pkg.trailId ? hiking.latestFix()?.location ?? null : null}
                picked={picked}
                queued={queuedHere.map((q) => q.location)}
                onPick={(p) => {
                  setPicked(p);
                  setPlacingHazard(false);
                  setError('');
                }}
                onMiss={() => setError('Tap on (or right next to) a trail to place a hazard.')}
                selectedPlaceId={placeId}
                onSelectPlace={(id) => {
                  setPlaceId(id);
                  setPicked(null);
                  setError('');
                }}
              />
              <ElevationProfile pkg={pkg} doneMeters={hiking.hike?.trailId === pkg.trailId ? hiking.hike?.progress?.doneMeters ?? null : null} />
              <Text style={styles.meta}>
                Drag to move, +/− to zoom. Tap a place to see its photos; tap any trail (or "Report a hazard") to report one.
                {pkg.trail.branches?.length ? ` Dashed lines are side trails (${pkg.trail.branches.length}).` : ''}
              </Text>
            </View>

            {picked && (
              <View style={[styles.card, styles.pickCard]}>
                <Text style={styles.cardTitle}>Report a hazard here</Text>
                <Text style={styles.meta}>
                  {picked.lat.toFixed(5)}, {picked.lng.toFixed(5)}
                </Text>
                <Text style={styles.label}>How bad?</Text>
                <View style={styles.wrap}>
                  {SEVERITIES.map((s) => (
                    <Button key={s} title={s} kind={s === severity ? 'selected' : 'secondary'} onPress={() => setSeverity(s)} />
                  ))}
                </View>
                <Text style={styles.label}>What is it?</Text>
                <View style={styles.wrap}>
                  {HAZARD_TYPES.map((t) => (
                    <Button key={t.type} title={t.label} kind="secondary" onPress={() => reportAt(t.type)} />
                  ))}
                </View>
                <Button title="Cancel" kind="secondary" onPress={() => setPicked(null)} />
              </View>
            )}

            <View style={styles.card}>
              <Text style={styles.cardTitle}>Hazards ({pkg.hazards.length})</Text>
              {pkg.hazards.length === 0 && <Text style={styles.body}>None reported.</Text>}
              {queuedHere.length > 0 && (
                <Text style={styles.meta}>+ {queuedHere.length} reported offline, shown dashed on the map until synced</Text>
              )}
              {pkg.hazards.map((h) => (
                <View key={h.id} style={styles.hazard}>
                  <View style={[styles.dot, { backgroundColor: TIER_COLOR[h.confidenceLevel] }]} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.trailName}>
                      {HAZARD_TYPES.find((x) => x.type === h.hazardType)?.label} · {h.severity}
                    </Text>
                    <Text style={styles.meta}>
                      {h.verifiedBy === 'reviewer'
                        ? 'Confirmed by a ranger/reviewer'
                        : `${TIER_LABEL[h.confidenceLevel]} · ${h.confirmations} ${h.confirmations === 1 ? 'report' : 'hikers'}`}
                      {h.denials ? ` · ${h.denials} said not there` : ''}
                    </Text>
                    <View style={styles.row}>
                      <Button title="Not there" kind="secondary" onPress={() => voteOn(h, 'not_there', DEVICE_HIKER_ID)} />
                      <Button title="Demo: simulate another hiker" kind="demo" onPress={() => voteOn(h, 'still_there', makeId('sim-hiker'))} />
                    </View>
                  </View>
                </View>
              ))}
            </View>

            <WhereAmI
              pkg={pkg}
              refs={refEmbeddings[pkg.trailId] ?? []}
              photoSrc={photoSrc}
              onShowPlace={(id) => setPlaceId(id)}
              onShare={sharePhotos}
              onLearn={(photos, placeId) => learnPhotos(pkg.trailId, photos, placeId)}
              learnedPreviews={learnedPreviews}
            />

            <PhotoGallery
              pkg={pkg}
              placeId={placeId}
              onPlace={setPlaceId}
              season={season}
              onSeason={setSeason}
              onOpen={setViewerPhoto}
              photoSrc={photoSrc}
              pending={queue.filter((q): q is Extract<QueuedUpload, { kind: 'photo' }> => q.kind === 'photo' && q.trailId === pkg.trailId).map((q) => q.preview)}
            />

          </>
        )}
        <Text style={styles.footer}>Map data © OpenStreetMap contributors · Photos: Wikimedia Commons (credited per photo) · demo build</Text>
        </View>
      </ScrollView>
      <EmergencyScreen
        visible={sosOpen}
        onClose={() => setSosOpen(false)}
        lastFix={hiking.latestFix()}
        simulated={hiking.hike?.mode === 'sim' && !hiking.hike.summary}
        trail={pkg?.trail ?? Object.values(packages)[0]?.trail ?? null}
      />
      <PhotoViewer
        photo={viewerPhoto}
        pkg={pkg}
        src={viewerPhoto ? photoData[viewerPhoto.id] ?? (offline ? null : assetUrl(viewerPhoto.uri)) : null}
        onClose={() => setViewerPhoto(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f7f2e8' },
  landing: { flex: 1, backgroundColor: BRAND.cream },
  landingInner: { padding: 24, paddingTop: 48, gap: 20, maxWidth: 560, width: '100%', alignSelf: 'center' },
  landingHero: { alignItems: 'center', gap: 6 },
  landingFeatures: { backgroundColor: BRAND.white, borderRadius: 18, padding: 16, gap: 14, borderWidth: 1, borderColor: '#ece2cf' },
  landingFeature: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  landingIcon: { fontSize: 26, width: 36, textAlign: 'center' },
  landingFeatureTitle: { fontSize: 16, fontWeight: '800', color: BRAND.greenDark },
  landingFeatureSub: { fontSize: 13, color: '#5d6b5e' },
  landingNote: { backgroundColor: BRAND.white, borderRadius: 18, padding: 16, gap: 6, borderWidth: 1, borderColor: '#ece2cf' },
  landingNoteTitle: { fontSize: 16, fontWeight: '800', color: BRAND.greenDark },
  landingNoteBody: { fontSize: 14, color: '#2f4a3a', lineHeight: 20 },
  landingButton: { backgroundColor: BRAND.green, borderRadius: 16, paddingVertical: 16, alignItems: 'center' },
  landingButtonText: { fontSize: 18, fontWeight: '900', color: BRAND.white },
  headerBar: { backgroundColor: BRAND.cream, borderBottomWidth: 1, borderBottomColor: '#ece2cf' },
  header: { paddingHorizontal: 16, paddingTop: 18, paddingBottom: 10, width: '100%', maxWidth: 760, alignSelf: 'center' },
  column: { width: '100%', maxWidth: 760, alignSelf: 'center' },
  heroCard: { borderWidth: 0, borderTopWidth: 4, borderTopColor: BRAND.greenLight, paddingTop: 18 },
  heroTitle: { fontSize: 22, fontWeight: '900', color: BRAND.greenDark },
  chip: { borderWidth: 1, borderColor: '#b9d6c3', backgroundColor: '#f2f8f4', borderRadius: 999, paddingVertical: 7, paddingHorizontal: 12 },
  chipText: { fontSize: 13, color: BRAND.greenDark, fontWeight: '600' },
  linkRow: { marginHorizontal: 16, marginTop: 10, paddingVertical: 4 },
  link: { color: BRAND.green, fontWeight: '700', fontSize: 14 },
  trailCard: { flexDirection: 'row', gap: 12, padding: 10, borderRadius: 14, borderWidth: 1, borderColor: '#e3eae5', backgroundColor: '#fbfdfb', alignItems: 'center' },
  trailCardHover: { borderColor: BRAND.greenLight, backgroundColor: '#f2f8f4' },
  trailCover: { width: 96, height: 96, borderRadius: 10, backgroundColor: '#dfe7e1' },
  trailCoverEmpty: { alignItems: 'center', justifyContent: 'center' },
  savedBadge: { backgroundColor: '#e0eefc', color: '#1d4f8a' },
  netBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 8,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#e3ece5',
  },
  netBarOffline: { backgroundColor: '#fdecc8' },
  netTitle: { fontSize: 15, fontWeight: '700', color: '#1b3a2a' },
  proof: { fontSize: 13, fontWeight: '700', color: '#8a4b00', marginTop: 2 },
  readyCard: { marginHorizontal: 16, marginTop: 12, padding: 16, borderRadius: 14, backgroundColor: '#e3f4e8', borderWidth: 2, borderColor: BRAND.green, gap: 6 },
  readyCardWarn: { backgroundColor: '#fdf3dc', borderColor: '#d99a00' },
  readyTitle: { fontSize: 19, fontWeight: '800', color: '#1b3a2a' },
  readyItem: { fontSize: 15, color: '#1b3a2a' },
  readyAdvice: { fontSize: 14, color: '#2b3a31', marginTop: 4, fontWeight: '600' },
  keepOpen: { marginHorizontal: 16, marginTop: 10, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10, backgroundColor: '#fff7e6', borderWidth: 1, borderColor: '#f1d9a6' },
  keepOpenTitle: { fontSize: 13, fontWeight: '800', color: '#7a4a00' },
  keepOpenText: { fontSize: 13, color: '#5e4a26' },
  chat: { gap: 6 },
  resultRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderColor: '#d5ded7' },
  diffBadge: { alignSelf: 'flex-start', fontSize: 12, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, marginTop: 2, overflow: 'hidden' },
  diff_easy: { backgroundColor: '#dcefe1', color: '#1e6b3a' },
  diff_moderate: { backgroundColor: '#fdf0d5', color: '#8a5a00' },
  diff_hard: { backgroundColor: '#fde3e1', color: '#8c1d18' },
  bubble: { padding: 10, borderRadius: 12, maxWidth: '92%' },
  bubbleYou: { alignSelf: 'flex-end', backgroundColor: BRAND.green },
  bubbleOffgrid: { alignSelf: 'flex-start', backgroundColor: '#e3f0e6' },
  bubbleText: { fontSize: 14, color: '#1b3a2a' },
  replyBox: { marginHorizontal: 16, marginTop: 12, padding: 14, borderRadius: 14, backgroundColor: '#e3f0e6', borderWidth: 1, borderColor: '#9cc8a8', gap: 8 },
  offlineBtn: { backgroundColor: '#1b3a2a', paddingVertical: 12, paddingHorizontal: 16, borderRadius: 12 },
  offlineBtnOn: { backgroundColor: BRAND.green },
  offlineBtnText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  thumbMissing: { alignItems: 'center', justifyContent: 'center' },
  thumbPending: { borderWidth: 2, borderColor: '#5d6f64', borderStyle: 'dashed' },
  guess: { gap: 6, padding: 12, borderRadius: 12, backgroundColor: '#eef4ef' },
  guessTitle: { fontSize: 20, fontWeight: '800', color: '#1b3a2a' },
  compareThumb: { width: 96, height: 72, borderRadius: 8, backgroundColor: '#dfe7e1' },
  compareRef: { borderWidth: 2, borderColor: BRAND.green },
  card: {
    backgroundColor: '#fff',
    marginHorizontal: 16,
    marginTop: 14,
    padding: 16,
    borderRadius: 16,
    gap: 10,
    borderWidth: 1,
    borderColor: '#e3eae5',
    shadowColor: '#1b3a2a',
    shadowOpacity: 0.06,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  pickCard: { borderWidth: 2, borderColor: BRAND.greenLight },
  cardTitle: { fontSize: 18, fontWeight: '800', color: '#1b3a2a' },
  body: { fontSize: 15, lineHeight: 21, color: '#2b3a31' },
  meta: { fontSize: 13, color: '#5d6f64' },
  label: { fontSize: 12, fontWeight: '800', color: '#5d6f64', marginTop: 4, textTransform: 'uppercase', letterSpacing: 0.6 },
  input: {
    flex: 1,
    minWidth: 160,
    borderWidth: 1,
    borderColor: '#c9d5cc',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    backgroundColor: '#fff',
  },
  trailRow: { paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderColor: '#d5ded7' },
  trailName: { fontSize: 16, fontWeight: '800', color: '#1b3a2a' },
  mapWrap: { backgroundColor: '#e8efe6', borderRadius: 10, overflow: 'hidden' },
  zoomBar: { position: 'absolute', top: 8, right: 8, gap: 6 },
  zoomBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#c9d5cc',
  },
  zoomText: { fontSize: 20, fontWeight: '700', color: '#1b3a2a' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thumbWrap: { width: '31%', gap: 2 },
  seasonStrip: { flexDirection: 'row', gap: 6 },
  seasonCell: { flex: 1, maxWidth: '25%', borderRadius: 10, overflow: 'hidden', borderWidth: 3, borderColor: 'transparent' },
  seasonImg: { width: '100%', aspectRatio: 3 / 4, backgroundColor: '#dfe7e1' },
  seasonTag: { color: '#fff', fontSize: 12, fontWeight: '800', textAlign: 'center', paddingVertical: 3 },
  previewRow: { flexDirection: 'row', gap: 6, marginVertical: 8 },
  previewCell: { flex: 1, maxWidth: '25%' },
  previewImg: { width: '100%', aspectRatio: 1, borderRadius: 8, backgroundColor: '#dfe7e1' },
  demoNetBtn: { backgroundColor: BRAND.greenDark, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 12, marginRight: 8, alignItems: 'center' },
  demoNetText: { color: '#fff', fontWeight: '800', fontSize: 13 },
  demoNetSub: { color: '#cfe3d6', fontSize: 10, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
  readyNote: { fontSize: 14, fontWeight: '700', color: BRAND.green },
  backBig: { backgroundColor: BRAND.greenDark, marginHorizontal: 16, marginTop: 12, paddingVertical: 14, paddingHorizontal: 18, borderRadius: 14 },
  backBigText: { color: '#ffffff', fontSize: 18, fontWeight: '900' },
  backBigSub: { color: '#cfe3d6', fontSize: 13, fontWeight: '600', marginTop: 2 },
  backBar: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, marginTop: 10, flexShrink: 1 },
  hikeOnBanner: { backgroundColor: '#e3f1e8', borderColor: BRAND.green, borderWidth: 1, borderRadius: 12, marginHorizontal: 16, marginTop: 10, padding: 12, gap: 8 },
  hikeOnText: { fontWeight: '800', color: '#1b3a2a' },
  mapLegend: { position: 'absolute', left: 8, bottom: 4, fontSize: 9, color: '#4f5b52', backgroundColor: 'rgba(255,255,255,0.75)', paddingHorizontal: 4, borderRadius: 4 },
  sosBtn: { backgroundColor: '#c62828', paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12 },
  sosBtnText: { color: '#fff', fontWeight: '900', fontSize: 16 },
  thumb: { width: '100%', aspectRatio: 4 / 3, borderRadius: 8, backgroundColor: '#dfe7e1' },
  thumbCaption: { fontSize: 11, color: '#5d6f64' },
  placeHint: { marginTop: 8, padding: 10, borderRadius: 10, backgroundColor: '#fff4d6', borderWidth: 1, borderColor: '#e0b44c', gap: 8 },
  placeHintText: { color: '#5a4300', fontWeight: '700' },
  taughtNote: { marginTop: 8, padding: 10, borderRadius: 10, backgroundColor: BRAND.mint, color: BRAND.greenDark, fontWeight: "600" },
  viewer: { flex: 1, backgroundColor: 'rgba(10,20,14,0.94)', justifyContent: 'center', padding: 16, gap: 12 },
  viewerImage: { width: '100%', height: '60%' },
  viewerInfo: { gap: 6 },
  viewerMeta: { color: '#d7e3da', fontSize: 13 },
  hazard: { flexDirection: 'row', gap: 10, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderColor: '#d5ded7' },
  dot: { width: 14, height: 14, borderRadius: 7, marginTop: 4 },
  row: { flexDirection: 'row', gap: 8, marginTop: 4, flexWrap: 'wrap', alignItems: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { paddingVertical: 10, paddingHorizontal: 16, borderRadius: 12, alignItems: 'center' },
  primary: { backgroundColor: BRAND.green },
  secondary: { backgroundColor: '#eaf1ec', borderWidth: 1, borderColor: '#d3e1d7' },
  selected: { backgroundColor: BRAND.greenDark },
  demo: { backgroundColor: '#fdf0d5', borderWidth: 1, borderColor: '#f2b134', borderStyle: 'dashed' },
  buttonText: { color: '#fff', fontWeight: '700' },
  status: { marginHorizontal: 16, marginTop: 8, color: BRAND.green },
  error: { marginHorizontal: 16, marginTop: 8, color: '#b3261e' },
  footer: { textAlign: 'center', marginTop: 24, fontSize: 11, color: '#7b8b81' },
});
