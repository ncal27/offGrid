#!/usr/bin/env node
/**
 * npm run osm:check
 *
 * Checks whether this computer can reach OpenStreetMap's services, and how
 * fast they answer right now: the three trail-search (Overpass) servers
 * OffGrid uses, and the town lookup (Nominatim). Each gets one tiny request.
 * Use it before the demo, or when the app says "OpenStreetMap didn't answer".
 */
const UA = 'OffGrid-student-project/1.0 (osm check)';
const TIMEOUT_MS = 30_000;
const TINY = '[out:json][timeout:20];way["highway"="path"]["name"](42.29,-71.31,42.30,-71.29);out tags 1;';
const CHECKS = [
  ['Trail search: overpass-api.de (main)', 'https://overpass-api.de/api/interpreter'],
  ['Trail search: overpass.kumi.systems', 'https://overpass.kumi.systems/api/interpreter'],
  ['Trail search: overpass.private.coffee', 'https://overpass.private.coffee/api/interpreter'],
];

async function timed(fn) {
  const t = Date.now();
  try {
    const detail = await fn();
    return { ok: true, ms: Date.now() - t, detail };
  } catch (e) {
    const why = e?.name === 'TimeoutError' ? `no answer in ${TIMEOUT_MS / 1000}s` : e?.cause?.code ?? e?.message ?? 'failed';
    return { ok: false, ms: Date.now() - t, detail: why };
  }
}

const overpass = (url) =>
  timed(async () => {
    const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: TINY }), headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}${res.status === 429 ? ' (busy: too many requests)' : res.status >= 500 ? ' (server overloaded)' : ''}`);
    const body = await res.json();
    return `answered (${(body.elements ?? []).length} result)`;
  });
const nominatim = () =>
  timed(async () => {
    const res = await fetch('https://nominatim.openstreetmap.org/search?q=Wellesley,+MA&format=jsonv2&limit=1', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const [first] = await res.json();
    return first ? `found Wellesley (${Number(first.lat).toFixed(3)}, ${Number(first.lon).toFixed(3)})` : 'answered, but found nothing';
  });

console.log('Checking OpenStreetMap services from this computer (up to 30 seconds)…\n');
const results = await Promise.all([...CHECKS.map(([, url]) => overpass(url)), nominatim()]);
const names = [...CHECKS.map(([name]) => name), 'Town lookup: nominatim.openstreetmap.org'];
results.forEach((r, i) => console.log(`${r.ok ? '✓' : '✗'} ${names[i].padEnd(42)} ${(r.ms / 1000).toFixed(1).padStart(5)}s  ${r.detail}`));

const search = results.slice(0, 3);
console.log('');
if (search.some((r) => r.ok)) {
  const fastest = Math.min(...search.filter((r) => r.ok).map((r) => r.ms));
  console.log(`Trail search works from here (fastest answer ${(fastest / 1000).toFixed(1)}s).${fastest > 10_000 ? ' The servers are slow right now; searches will take a while.' : ''}`);
} else if (search.every((r) => /ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|certificate/i.test(r.detail)) || !results[3].ok) {
  console.log("Can't reach OpenStreetMap at all: this network may be blocking it (common on campus/guest Wi-Fi). Try a phone hotspot.");
} else {
  console.log(
    "The trail-search servers didn't answer. Either they're busy right now, or this network blocks them (common on campus/guest Wi-Fi).\n" +
      'Try again in a few minutes, or on a phone hotspot. OffGrid\'s featured trails work without them.',
  );
}
