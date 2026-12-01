#!/usr/bin/env node
/**
 * npm run osm:check
 *
 * Checks whether this computer can reach OpenStreetMap's services, and how
 * fast they answer right now: the trail-search (Overpass) servers OffGrid
 * uses, the place/town lookup (Nominatim) and the main map service (the
 * two that let OffGrid add parks by name when the trail search is busy). Each gets one tiny request.
 * Use it before the demo, or when the app says "OpenStreetMap didn't answer".
 */
const UA = 'OffGrid-student-project/1.0 (osm check)';
const TIMEOUT_MS = 30_000;
const TINY = '[out:json][timeout:20];way["highway"="path"]["name"](42.29,-71.31,42.30,-71.29);out tags 1;';
// Same servers, same order as backend/src/services/osmImportService.ts (OVERPASS_URLS).
const CHECKS = [
  ['Trail search: overpass-api.de (main)', 'https://overpass-api.de/api/interpreter'],
  ['Trail search: maps.mail.ru (VK Maps)', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'],
  ['Trail search: lz4.overpass-api.de', 'https://lz4.overpass-api.de/api/interpreter'],
  ['Trail search: z.overpass-api.de', 'https://z.overpass-api.de/api/interpreter'],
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

const mainMap = () =>
  timed(async () => {
    const res = await fetch('https://api.openstreetmap.org/api/0.6/map.json?bbox=-71.302,42.312,-71.298,42.315', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    return `answered (${(body.elements ?? []).length} map items)`;
  });

console.log('Checking OpenStreetMap services from this computer (up to 30 seconds)…\n');
const results = await Promise.all([...CHECKS.map(([, url]) => overpass(url)), nominatim(), mainMap()]);
const names = [...CHECKS.map(([name]) => name), 'Place/town lookup: nominatim.openstreetmap.org', 'Main map: api.openstreetmap.org'];
results.forEach((r, i) => console.log(`${r.ok ? '✓' : '✗'} ${names[i].padEnd(46)} ${(r.ms / 1000).toFixed(1).padStart(5)}s  ${r.detail}`));

const search = results.slice(0, CHECKS.length);
const [places, map] = results.slice(CHECKS.length);
console.log('');
if (places.ok && map.ok) {
  console.log(
    '✓ Live trail imports will work: parks and reservations by name ("Rocky Ledges") go through the place lookup + main map, which answered.',
  );
}
if (search.some((r) => r.ok)) {
  const fastest = Math.min(...search.filter((r) => r.ok).map((r) => r.ms));
  console.log(`✓ Trail search works from here too (fastest answer ${(fastest / 1000).toFixed(1)}s).${fastest > 10_000 ? ' The servers are slow right now; searches will take a while.' : ''}`);
} else if (!places.ok && !map.ok) {
  console.log("Can't reach OpenStreetMap at all: this network may be blocking it (common on campus/guest Wi-Fi). Try a phone hotspot.");
} else {
  console.log(
    "✗ The trail-search servers didn't answer (busy, or blocked on this network). \"Hiking places near <town>\" will show only the featured trails;\n" +
      '  adding parks by name still works if the two lines above are ✓. Try again in a few minutes, or on a phone hotspot.',
  );
}
