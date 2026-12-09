/**
 * On-the-trail screens: live GPS (or a simulated walk for demos), progress
 * and ETA, the way back when off route, back to start, the emergency
 * read-out, "tell a friend", the saved forecast, and the end-of-hike summary.
 * The rules all live in mobile/src/core/hikeTracker.ts (tested); this file
 * is only the phone/browser side.
 */
import * as Location from 'expo-location';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Modal, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import type { GpsFix, Trail, TripPackage } from '@offgrid/shared';
import {
  BackToStart,
  describeWeather,
  emergencyInfo,
  expectedReturnTime,
  formatClock,
  formatDistance,
  friendMessage,
  HikeProgress,
  HikeStats,
  hikeSummary,
  HikeSummary,
  HikeTracker,
  simulateHike,
  WayBack,
} from '../mobile/src/core/hikeTracker';
import { OfflineNavigator } from '../mobile/src/core/OfflineNavigator';

/** Simulated walk: one fix every 15 s of "trail time", played back 4 fixes a second. */
const SIM_INTERVAL_MS = 250;

function Btn({ title, onPress, kind = 'primary', label }: { title: string; onPress: () => void; kind?: 'primary' | 'secondary' | 'danger'; label?: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label ?? title} onPress={onPress} style={({ pressed }) => [s.btn, s[kind], pressed && { opacity: 0.6 }]}>
      <Text style={[s.btnText, kind === 'secondary' && { color: '#1b3a2a' }]}>{title}</Text>
    </Pressable>
  );
}

const toFix = (p: Location.LocationObject): GpsFix => ({
  location: { lat: p.coords.latitude, lng: p.coords.longitude },
  accuracyMeters: p.coords.accuracy ?? 50,
  timestamp: new Date(p.timestamp).toISOString(),
});

// ---- hike state -------------------------------------------------------------------

export interface HikeState {
  trailId: string;
  mode: 'gps' | 'sim';
  progress: HikeProgress | null;
  wayBack: WayBack | null;
  backToStart: BackToStart | null;
  showBack: boolean;
  hazardAhead: string | null;
  gpsMessage: string | null;
  summary: HikeSummary | null;
}

/**
 * Runs a hike: feeds GPS fixes (real or simulated) to HikeTracker and
 * OfflineNavigator and keeps the screen's numbers up to date.
 */
export function useHike(describeHazard: (id: string) => string) {
  const [hike, setHike] = useState<HikeState | null>(null);
  const tracker = useRef<HikeTracker | null>(null);
  const navigator = useRef<OfflineNavigator | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const stats = useRef<HikeStats>({ hazardsReported: 0, hazardsConfirmed: 0, photosShared: 0 });
  const trailName = useRef('');
  const describe = useRef(describeHazard);
  describe.current = describeHazard;

  const onFix = useCallback((fix: GpsFix) => {
    const t = tracker.current;
    if (!t) return;
    const progress = t.addFix(fix);
    const events = navigator.current?.processFix(fix) ?? [];
    const hazard = events.find((e) => e.type === 'approaching_hazard');
    setHike((h) =>
      h && {
        ...h,
        progress,
        wayBack: t.wayBack(),
        backToStart: h.showBack ? t.backToStart() : null,
        hazardAhead: hazard?.hazardId ? describe.current(hazard.hazardId) : h.hazardAhead,
        gpsMessage: null,
      },
    );
  }, []);

  const begin = (pkg: TripPackage, mode: 'gps' | 'sim') => {
    stop.current?.();
    tracker.current = new HikeTracker(pkg.trail);
    navigator.current = new OfflineNavigator(pkg.trail, { hazards: pkg.hazards });
    stats.current = { hazardsReported: 0, hazardsConfirmed: 0, photosShared: 0 };
    trailName.current = pkg.trail.name;
    setHike({ trailId: pkg.trailId, mode, progress: null, wayBack: null, backToStart: null, showBack: false, hazardAhead: null, gpsMessage: mode === 'gps' ? 'Waiting for GPS… (go outside, away from buildings)' : null, summary: null });
  };

  const startSimulated = (pkg: TripPackage) => {
    begin(pkg, 'sim');
    const fixes = simulateHike(pkg.trail);
    let i = 0;
    const timer = setInterval(() => {
      if (i >= fixes.length) return clearInterval(timer);
      onFix(fixes[i++]);
    }, SIM_INTERVAL_MS);
    stop.current = () => clearInterval(timer);
  };

  const startGps = async (pkg: TripPackage) => {
    begin(pkg, 'gps');
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        setHike((h) => h && { ...h, gpsMessage: 'Location permission is off. Allow it in Settings to track your hike (it never leaves your phone).' });
        return;
      }
      // GPS works with no signal; this only reads the phone's own GPS chip.
      const sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, distanceInterval: 5, timeInterval: 5000 }, (p) => onFix(toFix(p)));
      stop.current = () => sub.remove();
    } catch (e) {
      setHike((h) => h && { ...h, gpsMessage: `Couldn't start GPS: ${String((e as Error)?.message ?? e).slice(0, 80)}` });
    }
  };

  const toggleBack = () =>
    setHike((h) => h && { ...h, showBack: !h.showBack, backToStart: !h.showBack ? tracker.current?.backToStart() ?? null : null });

  const end = () => {
    stop.current?.();
    stop.current = null;
    const t = tracker.current;
    setHike((h) => h && { ...h, summary: hikeSummary(trailName.current, t?.progress() ?? emptyProgress(), stats.current) });
  };

  const close = () => {
    stop.current?.();
    stop.current = null;
    tracker.current = null;
    setHike(null);
  };

  /** Count contributions made during the hike, for the summary. */
  const count = (what: keyof HikeStats) => {
    if (tracker.current) stats.current = { ...stats.current, [what]: stats.current[what] + 1 };
  };

  useEffect(() => () => stop.current?.(), []);

  return {
    hike,
    startSimulated,
    startGps,
    toggleBack,
    end,
    close,
    /** Stop now and throw the hike away (no summary), e.g. to plan a different one. */
    cancel: close,
    count,
    dismissHazard: () => setHike((h) => h && { ...h, hazardAhead: null }),
    track: () => tracker.current?.line ?? [],
    latestFix: () => tracker.current?.latestFix ?? null,
  };
}

const emptyProgress = (): HikeProgress => ({
  doneMeters: 0, leftMeters: 0, totalMeters: 0, fraction: 0, walkedMeters: 0, elapsedMs: 0, paceMps: 0.9,
  paceIsYours: false, eta: new Date(), offRoute: false, distanceFromRouteMeters: 0,
});

// ---- panels ------------------------------------------------------------------------

export function HikePanel({ pkg, h, onToggleBack, onEnd, onClose, onCancel, onDismissHazard }: {
  pkg: TripPackage;
  h: HikeState;
  onToggleBack: () => void;
  onEnd: () => void;
  onClose: () => void;
  /** Throw the hike away with no summary. Asks for a second tap first. */
  onCancel: () => void;
  onDismissHazard: () => void;
}) {
  const [confirmCancel, setConfirmCancel] = useState(false);
  if (h.summary) {
    return (
      <View style={[s.card, s.summary]} accessibilityLabel="Hike summary">
        <Text style={s.title}>🏁 {h.summary.title}</Text>
        {h.summary.lines.map((l) => (
          <Text key={l} style={s.line}>• {l}</Text>
        ))}
        <Text style={s.thanks}>{h.summary.thanks}</Text>
        <View style={s.row}>
          <Btn title="Done" onPress={onClose} />
        </View>
      </View>
    );
  }
  const p = h.progress;
  const weather = pkg.weather && p ? describeWeather(pkg.weather, p.eta) : null;
  const arrived = p && p.fraction > 0.97;
  return (
    <View style={s.card} accessibilityLabel="Hike progress">
      <Text style={s.title}>{h.mode === 'sim' ? '🧪 Simulated hike' : '🥾 Hiking'}: {pkg.trail.name}</Text>
      {h.gpsMessage && <Text style={s.note}>{h.gpsMessage}</Text>}
      {p && (
        <>
          <View style={s.bar}>
            <View style={[s.barFill, { width: `${Math.round(p.fraction * 100)}%` }]} />
          </View>
          <Text style={s.big}>
            {formatDistance(p.doneMeters)} done · {formatDistance(p.leftMeters)} left
          </Text>
          <Text style={s.line}>
            {arrived ? 'You made it to the end of the trail!' : `Arrive about ${formatClock(p.eta)}`}
            {p.paceIsYours ? ` · your pace ${(p.paceMps * 2.23694).toFixed(1)} mph` : ' · typical pace until we know yours'}
          </Text>
          {weather?.warning && <Text style={s.warn}>🌇 {weather.warning}</Text>}
        </>
      )}
      {h.hazardAhead && (
        <View style={s.alert}>
          <Text style={s.alertText}>⚠️ Hazard ahead: {h.hazardAhead}. Is it still there? Answer on the map below ("Not there").</Text>
          <Btn title="OK" kind="secondary" onPress={onDismissHazard} />
        </View>
      )}
      {h.wayBack && (
        <View style={[s.alert, s.alertOff]} accessibilityLabel="Off route">
          <Text style={s.alertTitle}>You're off the trail</Text>
          <Text style={s.alertText}>{h.wayBack.text}</Text>
        </View>
      )}
      {h.backToStart && <Text style={s.back}>↩︎ {h.backToStart.text}</Text>}
      <View style={s.row}>
        <Btn title={h.showBack ? 'Hide way back' : '↩︎ Back to start'} kind="secondary" onPress={onToggleBack} />
        <Btn title={arrived ? 'Finish hike' : 'End hike'} onPress={onEnd} />
        <Btn
          title={confirmCancel ? 'Tap again to cancel' : 'Cancel hike'}
          kind="secondary"
          onPress={() => (confirmCancel ? onCancel() : setConfirmCancel(true))}
        />
      </View>
      {confirmCancel && <Text style={s.note}>Cancelling stops tracking and discards this hike (no summary). Your downloaded trail stays.</Text>}
    </View>
  );
}

export function WeatherCard({ pkg }: { pkg: TripPackage }) {
  if (!pkg.weather) return pkg.weatherNote ? <Text style={s.note}>🌦️ {pkg.weatherNote}</Text> : null;
  const w = describeWeather(pkg.weather);
  return (
    <View style={s.weather} accessibilityLabel="Saved forecast">
      <Text style={s.weatherHead}>🌦️ {w.headline}</Text>
      <Text style={s.line}>{w.details}</Text>
      <Text style={s.note}>{w.asOf} (readable offline)</Text>
    </View>
  );
}

export function TellAFriend({ trail, onClose }: { trail: Trail; onClose: () => void }) {
  const [start] = useState(() => new Date());
  const [back, setBack] = useState(() => expectedReturnTime(trail, start));
  const msg = friendMessage(trail, start, back);
  const shift = (min: number) => setBack((b) => new Date(Math.max(start.getTime() + 30 * 60_000, b.getTime() + min * 60_000)));
  const open = (url: string) => Linking.openURL(url).catch(() => undefined);
  return (
    <View style={s.card} accessibilityLabel="Tell a friend">
      <Text style={s.title}>📨 Tell a friend before you start</Text>
      <Text style={s.line}>Expected back by</Text>
      <View style={s.row}>
        <Btn title="− 30 min" kind="secondary" onPress={() => shift(-30)} />
        <Text style={s.big}>{formatClock(back)}</Text>
        <Btn title="+ 30 min" kind="secondary" onPress={() => shift(30)} />
      </View>
      <Text selectable style={s.message}>{msg.text}</Text>
      <View style={s.row}>
        <Btn title="WhatsApp" onPress={() => open(msg.whatsAppUrl)} />
        <Btn title="Text (SMS)" onPress={() => open(msg.smsUrl)} />
        <Btn title="Share…" kind="secondary" onPress={() => Share.share({ message: msg.text }).catch(() => undefined)} />
        <Btn title="Close" kind="secondary" onPress={onClose} />
      </View>
      <Text style={s.note}>Needs signal to send, so send it before you leave. OffGrid doesn't alert anyone automatically.</Text>
    </View>
  );
}

/**
 * Emergency read-out. Works with no signal: GPS doesn't need it, and 911
 * calls go through any carrier's network if one is in range.
 */
export function EmergencyScreen({ visible, onClose, lastFix, trail, simulated }: {
  visible: boolean;
  onClose: () => void;
  lastFix: GpsFix | null;
  trail: Trail | null;
  /** During a simulated hike, show the simulated position (so the demo matches the map), not the laptop's. */
  simulated: boolean;
}) {
  const [gpsFix, setFix] = useState<GpsFix | null>(lastFix);
  const [message, setMessage] = useState('');
  const [, tick] = useState(0);
  const lastFixRef = useRef(lastFix);
  lastFixRef.current = lastFix;

  useEffect(() => {
    if (!visible || simulated) return;
    const lastFix = lastFixRef.current;
    setFix(lastFix);
    let cancelled = false;
    let sub: Location.LocationSubscription | null = null;
    setMessage(lastFix ? '' : 'Getting your GPS position…');
    (async () => {
      try {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (perm.status !== 'granted') return setMessage('Location permission is off, so OffGrid can\'t read your GPS. Allow it in Settings.');
        sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.Highest, timeInterval: 3000, distanceInterval: 0 }, (p) => {
          if (!cancelled) {
            setFix(toFix(p));
            setMessage('');
          }
        });
      } catch {
        if (!cancelled) setMessage(lastFix ? 'Showing your last known position.' : 'No GPS position yet. Move to open sky and wait a minute.');
      }
    })();
    const timer = setInterval(() => tick((n) => n + 1), 5000); // keep "seconds ago" fresh
    return () => {
      cancelled = true;
      sub?.remove();
      clearInterval(timer);
    };
  }, [visible, simulated]);

  const fix = simulated ? lastFix : gpsFix;
  // Simulated walks run faster than the clock, so "how old" is measured in walk time.
  const info = emergencyInfo(fix, trail, simulated && fix ? new Date(fix.timestamp) : new Date());
  const smsBody = info ? encodeURIComponent(`EMERGENCY. ${info.script} Map: https://www.openstreetmap.org/?mlat=${fix!.location.lat.toFixed(5)}&mlon=${fix!.location.lng.toFixed(5)}`) : '';
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <ScrollView style={s.sos} contentContainerStyle={{ padding: 20, gap: 12 }} accessibilityLabel="Emergency screen">
        <Text style={s.sosTitle}>🆘 Emergency</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Call 911" onPress={() => Linking.openURL('tel:911').catch(() => undefined)} style={s.call}>
          <Text style={s.callText}>📞 Call 911</Text>
        </Pressable>
        {simulated && <Text style={s.sosSmall}>🧪 Demo: showing the simulated hiker's position.</Text>}
        <Text style={s.sosLabel}>Read this to the dispatcher:</Text>
        {info ? (
          <>
            <Text style={s.coord} accessibilityLabel="Latitude">{info.lat}</Text>
            <Text style={s.coord} accessibilityLabel="Longitude">{info.lng}</Text>
            <Text style={s.sosLine}>{info.dms}</Text>
            <Text style={[s.sosLine, info.stale && { color: '#ffd54f' }]}>{info.quality}</Text>
            {info.nearestTrailhead && (
              <Text style={s.sosLine}>
                Nearest trailhead: {info.nearestTrailhead.name}, {info.nearestTrailhead.distance} {info.nearestTrailhead.direction}
              </Text>
            )}
            <Text style={s.script}>“{info.script}”</Text>
            <Btn title="Text my location" kind="secondary" onPress={() => Linking.openURL(`sms:?&body=${smsBody}`).catch(() => undefined)} />
          </>
        ) : (
          <Text style={s.sosLine}>{message || 'No GPS position yet. Move to open sky and wait a minute.'}</Text>
        )}
        {!!message && info && <Text style={s.sosLine}>{message}</Text>}
        <Text style={s.sosSmall}>
          No bars? 911 calls can still go through any carrier in range. If a call won't connect, try a text to 911 (works in many US areas), then move higher and try again.
          This screen works offline: GPS doesn't need signal.
        </Text>
        <Btn title="Close" kind="secondary" onPress={onClose} />
      </ScrollView>
    </Modal>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: '#fff', marginHorizontal: 16, marginTop: 12, padding: 16, borderRadius: 14, gap: 8 },
  summary: { backgroundColor: '#fff8e1', borderWidth: 2, borderColor: '#f9a825' },
  title: { fontSize: 18, fontWeight: '800', color: '#1b3a2a' },
  big: { fontSize: 20, fontWeight: '800', color: '#1b3a2a' },
  line: { fontSize: 14, color: '#2f4a3a' },
  note: { fontSize: 12, color: '#5d6f64' },
  thanks: { fontSize: 15, fontWeight: '700', color: '#7a5200', marginTop: 4 },
  warn: { fontSize: 14, fontWeight: '700', color: '#a15c00' },
  back: { fontSize: 14, color: '#0d47a1', fontWeight: '600' },
  bar: { height: 10, backgroundColor: '#e3ebe5', borderRadius: 5, overflow: 'hidden' },
  barFill: { height: 10, backgroundColor: '#48664c' },
  alert: { backgroundColor: '#fff3e0', borderRadius: 10, padding: 10, gap: 6 },
  alertOff: { backgroundColor: '#fde7e7', borderWidth: 1, borderColor: '#e57373' },
  alertTitle: { fontWeight: '800', color: '#9b1c1c' },
  alertText: { color: '#3b2a1a', fontSize: 14 },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' },
  btn: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 10, alignItems: 'center' },
  primary: { backgroundColor: '#1f4d36' },
  secondary: { backgroundColor: '#e6ece7' },
  danger: { backgroundColor: '#c62828' },
  btnText: { color: '#fff', fontWeight: '700' },
  message: { fontSize: 13, color: '#2f4a3a', backgroundColor: '#f3f6f2', padding: 10, borderRadius: 8 },
  weather: { backgroundColor: '#eef4fb', borderRadius: 10, padding: 10, gap: 2 },
  weatherHead: { fontSize: 15, fontWeight: '700', color: '#0d3a63' },
  sos: { flex: 1, backgroundColor: '#7f0000' },
  sosTitle: { fontSize: 30, fontWeight: '900', color: '#fff' },
  sosLabel: { fontSize: 15, color: '#ffcdd2', fontWeight: '700' },
  coord: { fontSize: 44, fontWeight: '900', color: '#fff', letterSpacing: 1, fontVariant: ['tabular-nums'] },
  sosLine: { fontSize: 16, color: '#fff' },
  script: { fontSize: 16, color: '#fff', fontStyle: 'italic', backgroundColor: 'rgba(0,0,0,0.25)', padding: 10, borderRadius: 8 },
  sosSmall: { fontSize: 13, color: '#ffcdd2' },
  call: { backgroundColor: '#fff', borderRadius: 14, paddingVertical: 18, alignItems: 'center' },
  callText: { fontSize: 26, fontWeight: '900', color: '#b71c1c' },
});
