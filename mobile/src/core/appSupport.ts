/**
 * Small, testable pieces of app behaviour (kept here, not in app/App.tsx,
 * so they have tests): dictation, the "Go offline" network guard, and
 * honest failure messages.
 */

/**
 * Adds a new dictation to what's already in the box (BUG-023: speaking again
 * used to replace the earlier half-sentence). Some speech engines repeat
 * the earlier words at the start of a new session; those aren't doubled.
 */
export function joinDictation(existing: string, spoken: string): string {
  const base = existing.trim();
  const add = spoken.trim().replace(/\s+/g, ' ');
  if (!add) return base;
  if (!base) return add;
  if (add.toLowerCase().startsWith(base.toLowerCase())) return add;
  return `${base} ${add}`;
}

/**
 * One dictation session for the planner box. Browsers keep delivering the
 * final transcript for a moment after you stop talking; once the request has
 * been sent (stop()), late results are ignored, so the box doesn't refill
 * with what was just sent and look like it was ignored (BUG-029).
 */
export class Dictation {
  private live = false;
  private before = '';

  /** Starts listening; what's already in the box is kept (BUG-023). */
  start(before: string): void {
    this.live = true;
    this.before = before;
  }

  /** The box's new text for a transcript, or null if this session already ended. */
  result(transcript: string): string | null {
    return this.live ? joinDictation(this.before, transcript) : null;
  }

  stop(): void {
    this.live = false;
  }

  get active(): boolean {
    return this.live;
  }
}

/**
 * Downloads a photo for saving on the device, and only succeeds for a real
 * image. A rate-limit page (HTTP 429), a blocked request or an HTML error page
 * used to be saved and counted as a "photo saved on this device" (BUG-030),
 * so "You're ready to hike" could be shown without the photos.
 */
export async function fetchImage(url: string, fetchImpl: typeof fetch = fetch, timeoutMs = 15_000): Promise<Blob> {
  // A photo that never arrives used to hang "save for offline" forever (BUG-040).
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  return withTimeout(
    (async () => {
      const res = await fetchImpl(url, controller ? { signal: controller.signal } : undefined);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      return checkedImage(res, blob);
    })(),
    timeoutMs,
    'Photo took too long to download',
    () => controller?.abort(),
  );
}

function checkedImage(res: Response, blob: Blob): Blob {
  const type = (res.headers.get('content-type') ?? blob.type ?? '').toLowerCase();
  if (!type.startsWith('image/')) throw new Error(`not an image (${type || 'unknown type'})`);
  if (blob.size === 0) throw new Error('empty image');
  return blob.type ? blob : new Blob([blob], { type });
}

/** Rejects with `message` if `work` hasn't finished within `ms` (and calls `onTimeout`, e.g. to cancel it). */
export function withTimeout<T>(work: Promise<T>, ms: number, message: string, onTimeout?: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout?.();
      reject(new TimeoutError(message));
    }, ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/** Something took longer than OffGrid is willing to wait. */
export class TimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimeoutError';
  }
}

export class OfflineError extends Error {
  constructor() {
    super('Offline (the Go offline button is on)');
    this.name = 'OfflineError';
  }
}

export interface NetworkGuard {
  readonly offline: boolean;
  readonly blocked: number;
  setOffline(offline: boolean): void;
  subscribe(listener: () => void): () => void;
}

const GUARD = Symbol.for('offgrid.networkGuard');

/**
 * The "Go offline" button: wraps `target.fetch` so that, while offline, every
 * request is blocked (and counted) instead of sent. Offline changes ONLY via
 * setOffline(), i.e. the button.
 *
 * Installs exactly once per `target` (BUG-024): on a live reload the app's
 * code runs again, and wrapping the already-wrapped fetch left an old layer
 * (with its own, possibly still "offline", state) underneath.
 */
export function installNetworkGuard(target: { fetch: typeof fetch }): NetworkGuard {
  const t = target as unknown as Record<symbol, NetworkGuard | undefined>;
  const existing = t[GUARD];
  if (existing) return existing;

  const realFetch = target.fetch.bind(target);
  let offline = false;
  let blocked = 0;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());

  const guard: NetworkGuard = {
    get offline() {
      return offline;
    },
    get blocked() {
      return blocked;
    },
    setOffline(value: boolean) {
      offline = value;
      if (value) blocked = 0;
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  target.fetch = ((...args: Parameters<typeof fetch>) => {
    if (offline) {
      blocked++;
      notify();
      return Promise.reject(new OfflineError());
    }
    return realFetch(...args);
  }) as typeof fetch;
  t[GUARD] = guard;
  return guard;
}

/** An error the OffGrid API returned (it answered, but said no). */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly detail?: string,
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

/**
 * What to tell the hiker when a planner request fails. BUG-025: every failure
 * used to read "I can't reach OpenStreetMap right now", including the OffGrid
 * server not running and OffGrid's own rate limit, which looked like being
 * stuck offline.
 */
export function describeFailure(err: unknown): string {
  if (err instanceof OfflineError) {
    return 'You\'re in offline mode (the Go offline button is on). Press "Back online" to plan.';
  }
  if (err instanceof TimeoutError) {
    return 'That took too long: the map servers are slow right now. Try again in a minute, or pick one of the well-known trails below (they\'re built in).';
  }
  if (err instanceof ApiError) {
    if (err.code === 'openstreetmap_unavailable') {
      return (
        `OpenStreetMap's servers didn't answer${err.detail ? ` (${err.detail})` : ''}. ` +
        "That's on their side, not offline mode. Try again in a minute."
      );
    }
    if (err.code === 'rate_limited' || err.status === 429) {
      return 'Too many requests in a short time. Wait a minute, then try again.';
    }
    return `The OffGrid server said no (${err.code}).`;
  }
  return "I can't reach the OffGrid server. Is it still running (npm run preview or npm run dev:backend)?";
}

export interface DownloadReport {
  trailName: string;
  places: number;
  sideTrails: number;
  photosSaved: number;
  photosTotal: number;
  /** Places with at least one fingerprinted reference photo ("Where am I?" can match these). */
  matchablePlaces: number;
  hazards: number;
  /** When the hazard reports were fetched. */
  checkedAt: Date;
  /** How detailed the offline map is: full terrain, the trail coloured by height, or a simple map. */
  mapDetail?: 'terrain' | 'heights' | 'simple';
}

export interface Readiness {
  ready: boolean;
  headline: string;
  items: { ok: boolean; text: string }[];
  advice: string;
}

/**
 * The "Ready to hike" checklist shown after a download. Only says ready when
 * it's true: if photos failed to save, it says what's missing and to retry
 * while there's still signal.
 */
export function readinessFor(r: DownloadReport): Readiness {
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const time = r.checkedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const photosOk = r.photosSaved === r.photosTotal;
  const items = [
    {
      ok: true,
      text: `Trail map${r.sideTrails ? `, ${plural(r.sideTrails, 'side trail')}` : ''} and ${plural(r.places, 'place')}`,
    },
    {
      ok: photosOk,
      text:
        r.photosTotal === 0
          ? 'No reference photos for this trail yet'
          : `${r.photosSaved} of ${r.photosTotal} reference photos saved on this device`,
    },
    {
      ok: r.matchablePlaces > 0 || r.photosTotal === 0,
      text:
        r.matchablePlaces > 0
          ? `"Where am I?" can match photos from ${plural(r.matchablePlaces, 'place')}`
          : '"Where am I?" needs reference photos, so it won\'t work on this trail',
    },
    ...(r.mapDetail
      ? [
          {
            ok: true, // a simpler map is still a map: never blocks "ready"
            text: {
              terrain: 'Terrain map: contours, relief and water',
              heights: 'Simple map, trail coloured by height (no terrain data for this trail yet)',
              simple: 'Simple map with scale and north arrow (no terrain data for this trail yet)',
            }[r.mapDetail],
          },
        ]
      : []),
    { ok: true, text: `Hazard reports as of ${time} (${r.hazards ? plural(r.hazards, 'reported hazard') : 'none reported'})` },
  ];
  const ready = photosOk;
  return {
    ready,
    headline: ready
      ? `You're ready to hike ${r.trailName}`
      : `Almost ready: ${r.photosTotal - r.photosSaved} photo${r.photosTotal - r.photosSaved === 1 ? '' : 's'} didn't save`,
    items,
    advice: ready
      ? "If you lose signal out there, that's fine. Keep OffGrid open in the background (switching apps is OK), but don't close it, or the download is erased."
      : 'Open the trail again while you still have signal to retry the missing photos. Everything else is saved. Once you lose signal, keep OffGrid open (don\'t close it).',
  };
}
