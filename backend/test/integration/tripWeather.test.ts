import request from 'supertest';
import { createApp } from '../../src/app';
import { _setWeatherFetcherForTests, parseTripDate } from '../../src/services/weatherService';

/**
 * Use case: a hiker downloads a trail for Saturday and, out of signal, can
 * still check that day's forecast. Open-Meteo is replaced with a canned copy
 * of a real answer (Great Blue Hill, 2026-12-06).
 */
const REAL_ANSWER = {
  latitude: 42.210255,
  longitude: -71.12358,
  timezone: 'America/New_York',
  daily: {
    time: ['2026-12-06'],
    weather_code: [51],
    temperature_2m_max: [42.9],
    temperature_2m_min: [40.0],
    precipitation_probability_max: [10],
    precipitation_sum: [0.024],
    wind_speed_10m_max: [6.4],
    sunrise: ['2026-12-06T06:58'],
    sunset: ['2026-12-06T16:12'],
  },
};
const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString('en-CA');
};

describe('Use case: the trip-day forecast is saved in the download', () => {
  const app = createApp({ writeRateLimit: false });
  let calls: Record<string, string>[];
  const download = (body: Record<string, unknown> = {}) => request(app).post('/trails/shadow-creek-loop/package').send(body);

  beforeEach(() => {
    calls = [];
  });
  afterAll(() => _setWeatherFetcherForTests(null));

  it("saves that day's forecast at the trailhead, in plain words", async () => {
    const date = day(3);
    _setWeatherFetcherForTests(async (params) => {
      calls.push(params);
      return { ...REAL_ANSWER, daily: { ...REAL_ANSWER.daily, time: [date] } };
    });
    const res = await download({ date });
    expect(res.status).toBe(200);
    expect(calls[0]).toMatchObject({ start_date: date, end_date: date, temperature_unit: 'fahrenheit', timezone: 'auto' });
    expect(res.body.weather).toMatchObject({
      date,
      code: 51,
      summary: 'Light drizzle',
      highF: 43,
      lowF: 40,
      precipChancePct: 10,
      precipInches: 0.02,
      windMph: 6,
      sunrise: '06:58',
      sunset: '16:12',
      source: 'Open-Meteo',
    });
    expect(res.body.weatherNote).toBeUndefined();
    expect(res.body.trail.id).toBe('shadow-creek-loop'); // the rest of the package is unchanged
  });

  it('says why there is no forecast when the date is too far ahead, without asking the weather service', async () => {
    _setWeatherFetcherForTests(async (p) => (calls.push(p), REAL_ANSWER));
    const res = await download({ date: day(30) });
    expect(res.status).toBe(200);
    expect(res.body.weather).toBeNull();
    expect(res.body.weatherNote).toMatch(/more than 15 days away/);
    expect(calls).toHaveLength(0);
  });

  it("still downloads the trail when the weather service is down or answers nonsense", async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    _setWeatherFetcherForTests(async () => {
      throw new Error('HTTP 503');
    });
    const down = await download({ date: day(1) });
    expect(down.status).toBe(200);
    expect(down.body.weather).toBeNull();
    expect(down.body.weatherNote).toMatch(/didn't answer/);
    warn.mockRestore();

    _setWeatherFetcherForTests(async () => ({ daily: { time: [day(1)], weather_code: ['<script>'], temperature_2m_max: [9999] } }));
    const junk = await download({ date: day(1) });
    expect(junk.body.weather).toBeNull();
    expect(junk.body.weatherNote).toMatch(/didn't look right/);
  });

  it('refuses malformed dates', async () => {
    for (const date of ['2026-13-01', 'Saturday', '2026-02-30', 42, '1999-01-01']) {
      expect((await download({ date })).status).toBe(400);
    }
    expect(parseTripDate(undefined)).toBeNull();
  });
});
