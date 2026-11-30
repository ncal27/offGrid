import { isValidLatLng, LatLng, Trail, TripWeather } from '@offgrid/shared';

/**
 * The day's forecast for a trail, from Open-Meteo (free, no API key), saved
 * into the trip package so it can be read offline on the trail. A failure
 * never blocks a download: the package just says why there's no forecast.
 */
export const WEATHER_URL = process.env.OFFGRID_WEATHER_URL ?? 'https://api.open-meteo.com/v1/forecast';
/** Open-Meteo forecasts up to 16 days ahead. */
export const MAX_DAYS_AHEAD = 15;
const REQUEST_TIMEOUT_MS = 10_000;

export type WeatherFetcher = (params: Record<string, string>) => Promise<unknown>;
const defaultFetcher: WeatherFetcher = async (params) => {
  const res = await fetch(`${WEATHER_URL}?${new URLSearchParams(params)}`, {
    headers: { 'User-Agent': 'OffGrid-student-project/1.0 (class demo)' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};
let fetcher: WeatherFetcher = defaultFetcher;

/** Test-only: replace the Open-Meteo call with canned responses. */
export function _setWeatherFetcherForTests(f: WeatherFetcher | null): void {
  fetcher = f ?? defaultFetcher;
}

/** WMO weather interpretation codes, as Open-Meteo documents them. */
const WMO: Record<number, string> = {
  0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Freezing fog',
  51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Freezing drizzle',
  61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain',
  71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains', 80: 'Rain showers', 81: 'Rain showers',
  82: 'Violent rain showers', 85: 'Snow showers', 86: 'Heavy snow showers', 95: 'Thunderstorm',
  96: 'Thunderstorm with hail', 99: 'Thunderstorm with hail',
};

/** Checks a requested trip date: YYYY-MM-DD, from yesterday up to 15 days ahead. */
export function parseTripDate(raw: unknown, now: Date = new Date()): string | null | 'invalid' {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return 'invalid';
  const t = Date.parse(`${raw}T12:00:00Z`);
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== raw) return 'invalid';
  const days = (t - now.getTime()) / 86_400_000;
  return days < -2 || days > 400 ? 'invalid' : raw;
}

const trailheadOf = (trail: Trail): LatLng | undefined =>
  (trail.waypoints.find((w) => w.kind === 'trailhead') ?? trail.waypoints[0])?.location ?? trail.routeLine[0];

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const clock = (v: unknown): string | null => (typeof v === 'string' && /T(\d{2}:\d{2})$/.test(v) ? v.slice(-5) : null);

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Validates an Open-Meteo daily response. Untrusted input. */
export function weatherFromOpenMeteo(body: unknown, date: string, fetchedAt: Date): TripWeather | null {
  const d = (body as any)?.daily;
  if (!d || !Array.isArray(d.time)) return null;
  const i = d.time.indexOf(date);
  if (i < 0) return null;
  const code = num(d.weather_code?.[i]);
  const highF = num(d.temperature_2m_max?.[i]);
  const lowF = num(d.temperature_2m_min?.[i]);
  const sunrise = clock(d.sunrise?.[i]);
  const sunset = clock(d.sunset?.[i]);
  if (code === null || highF === null || lowF === null || !sunrise || !sunset) return null;
  if (highF < -80 || highF > 140 || lowF < -80 || lowF > 140) return null;
  const chance = num(d.precipitation_probability_max?.[i]);
  return {
    date,
    code,
    summary: WMO[code] ?? 'Mixed conditions',
    highF: Math.round(highF),
    lowF: Math.round(lowF),
    precipChancePct: chance === null ? null : Math.max(0, Math.min(100, Math.round(chance))),
    precipInches: Math.max(0, Math.round((num(d.precipitation_sum?.[i]) ?? 0) * 100) / 100),
    windMph: Math.max(0, Math.round(num(d.wind_speed_10m_max?.[i]) ?? 0)),
    sunrise,
    sunset,
    fetchedAt: fetchedAt.toISOString(),
    source: 'Open-Meteo',
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** The forecast for `date` (YYYY-MM-DD) at the trailhead, or why there isn't one. Never throws. */
export async function forecastForTrail(
  trail: Trail,
  date: string,
  now: Date = new Date(),
): Promise<{ weather: TripWeather | null; note?: string }> {
  if (fetcher === defaultFetcher && process.env.OFFGRID_WEATHER === 'off') return { weather: null, note: 'Weather is turned off on this server.' };
  const daysAhead = (Date.parse(`${date}T12:00:00Z`) - now.getTime()) / 86_400_000;
  if (daysAhead > MAX_DAYS_AHEAD) return { weather: null, note: `No forecast yet: ${date} is more than ${MAX_DAYS_AHEAD} days away. Download again closer to the day.` };
  const at = trailheadOf(trail);
  if (!at || !isValidLatLng(at)) return { weather: null, note: 'No forecast: this trail has no location.' };
  try {
    const body = await fetcher({
      latitude: at.lat.toFixed(4),
      longitude: at.lng.toFixed(4),
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max,sunrise,sunset',
      temperature_unit: 'fahrenheit',
      wind_speed_unit: 'mph',
      precipitation_unit: 'inch',
      timezone: 'auto',
      start_date: date,
      end_date: date,
    });
    const weather = weatherFromOpenMeteo(body, date, now);
    return weather ? { weather } : { weather: null, note: "No forecast: the weather service's answer didn't look right." };
  } catch (e) {
    console.warn(`[Open-Meteo] forecast failed: ${String((e as Error)?.message ?? e).slice(0, 120)}`);
    return { weather: null, note: "No forecast: the weather service didn't answer. Download again to retry." };
  }
}
