import { buildOverpassQuery, IMPORT_BBOX, makeOverpassFetcher, OVERPASS_TIMEOUT_MS, withCache } from '../../src/services/osmImportService';

/**
 * Use case: OpenStreetMap's free servers are busy and slow to answer. OffGrid
 * must wait long enough for a real answer, not give up on every server just
 * before it replies (BUG-031: all three "timed out" on the project lead's laptop).
 */
const ok = (body: unknown) => new Response(JSON.stringify(body));
const after = <T>(ms: number, fn: () => T) => new Promise<T>((r) => setTimeout(() => r(fn()), ms));

describe('Use case: slow OpenStreetMap servers still get a chance to answer (Ironhide: BUG-031)', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  it("waits longer than the query's own server-side time limit", () => {
    const serverLimit = Number(/\[timeout:(\d+)\]/.exec(buildOverpassQuery('Rocky Ledges', IMPORT_BBOX))![1]) * 1000;
    expect(OVERPASS_TIMEOUT_MS).toBeGreaterThan(serverLimit);
  });

  it('asks a mirror too when the main server is slow, and uses whichever answers first', async () => {
    const asked: string[] = [];
    const fake = (async (url: string) => {
      const host = new URL(url).host;
      asked.push(host);
      return host === 'main.example' ? after(400, () => ok({ elements: ['from main'] })) : after(20, () => ok({ elements: ['from mirror'] }));
    }) as unknown as typeof fetch;
    const started = Date.now();
    const res = await makeOverpassFetcher(['https://main.example/i', 'https://mirror.example/i'], fake, 2000, 50)('q');
    expect(res.elements).toEqual(['from mirror']);
    expect(Date.now() - started).toBeLessThan(350); // didn't wait for the slow main server
    expect(asked).toEqual(['main.example', 'mirror.example']);
  });

  it("still uses the main server's answer when it comes first", async () => {
    const fake = (async (url: string) =>
      new URL(url).host === 'main.example' ? after(10, () => ok({ elements: ['main'] })) : after(10, () => ok({ elements: ['mirror'] }))) as unknown as typeof fetch;
    const res = await makeOverpassFetcher(['https://main.example/i', 'https://mirror.example/i'], fake, 2000, 200)('q');
    expect(res.elements).toEqual(['main']);
  });

  it('a slow server that answers within the time limit is not reported as timed out', async () => {
    const fake = (async () => after(120, () => ok({ elements: ['late but fine'] }))) as unknown as typeof fetch;
    const res = await makeOverpassFetcher(['https://only.example/i'], fake, 1000, 50)('q');
    expect(res.elements).toEqual(['late but fine']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('remembers answers for a while, so repeating a search (e.g. in the demo) is instant', async () => {
    let calls = 0;
    const cached = withCache(async () => (calls++, { elements: [calls] }), 60_000);
    expect(await cached('q')).toEqual({ elements: [1] });
    expect(await cached('q')).toEqual({ elements: [1] });
    expect(calls).toBe(1);
    await cached('other');
    expect(calls).toBe(2);
  });
});
