#!/usr/bin/env node
/**
 * npm run data:places
 *
 * Builds OffGrid's list of New England + New York towns and well-known hiking
 * areas (packages/shared/src/places/northeast.json), so the planner knows
 * "Worcester", "North Conway" or "the Berkshires" without asking a server.
 *
 *  - Towns, cities and villages: US Census Bureau Gazetteer files (public
 *    domain): county subdivisions (New England's towns, New York's towns) and
 *    places (cities, villages, CDPs like North Conway).
 *  - Hiking areas: a hand-picked list, located once with OpenStreetMap's
 *    place search (Nominatim), politely (1 request per 1.2 s).
 *
 * Set OFFGRID_DATA_CACHE=<dir> to reuse downloads between runs.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'packages', 'shared', 'src', 'places', 'northeast.json');
const STATES = ['MA', 'NH', 'VT', 'ME', 'CT', 'RI', 'NY'];
const UA = 'OffGrid-student-project/1.0 (class demo)';
const CACHE = process.env.OFFGRID_DATA_CACHE;
const CENSUS = 'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2023_Gazetteer/';

/**
 * Hiking areas people name instead of a town. `q` is what to look up;
 * `radius` is how far around it to search for trails (miles).
 */
const AREAS = [
  { name: 'White Mountains', aliases: ['white mountain national forest', 'the whites'], q: 'White Mountain National Forest', radius: 25 },
  { name: 'Presidential Range', aliases: ['the presidentials', 'presidentials'], q: 'Presidential Range, New Hampshire', radius: 10 },
  { name: 'Franconia Notch', aliases: ['franconia ridge'], q: 'Franconia Notch State Park', radius: 8 },
  { name: 'Crawford Notch', aliases: [], q: 'Crawford Notch State Park', radius: 8 },
  { name: 'Pinkham Notch', aliases: [], q: 'Pinkham Notch', radius: 6 },
  { name: 'Kancamagus Highway', aliases: ['the kanc', 'kancamagus'], q: 'Kancamagus Highway', radius: 15 },
  { name: 'Lakes Region', aliases: ['lake winnipesaukee', 'winnipesaukee'], q: 'Lake Winnipesaukee', radius: 20 },
  { name: 'Monadnock Region', aliases: ['mount monadnock area'], q: 'Mount Monadnock', radius: 15 },
  { name: 'Berkshires', aliases: ['the berkshires', 'berkshire county', 'berkshire hills'], q: 'Berkshire County, Massachusetts', radius: 25 },
  { name: 'Pioneer Valley', aliases: ['the pioneer valley', 'five college area'], q: 'Northampton, Massachusetts', radius: 15 },
  { name: 'Mount Holyoke Range', aliases: ['holyoke range'], q: 'Mount Holyoke Range State Park', radius: 8 },
  { name: 'Quabbin', aliases: ['quabbin reservoir', 'the quabbin'], q: 'Quabbin Reservoir', radius: 12 },
  { name: 'Cape Cod', aliases: ['the cape'], q: 'Barnstable County, Massachusetts', radius: 30 },
  { name: 'Cape Cod National Seashore', aliases: ['the national seashore', 'outer cape'], q: 'Cape Cod National Seashore', radius: 15 },
  { name: "Martha's Vineyard", aliases: ['marthas vineyard', 'the vineyard'], q: "Martha's Vineyard", radius: 12 },
  { name: 'Nantucket', aliases: [], q: 'Nantucket Island', radius: 8 },
  { name: 'North Shore', aliases: ['the north shore'], q: 'Beverly, Massachusetts', radius: 15 },
  { name: 'South Shore', aliases: ['the south shore'], q: 'Hanover, Massachusetts', radius: 15 },
  { name: 'MetroWest', aliases: ['metro west'], q: 'Framingham, Massachusetts', radius: 12 },
  { name: 'Greater Boston', aliases: ['boston area'], q: 'Boston, Massachusetts', radius: 15 },
  { name: 'Babson College', aliases: ['babson', 'babson park', 'babson college campus'], q: 'Babson College, Wellesley, Massachusetts', radius: 5 },
  { name: 'Blue Hills', aliases: ['blue hills reservation'], q: 'Blue Hills Reservation', radius: 5 },
  { name: 'Middlesex Fells', aliases: ['the fells', 'middlesex fells reservation'], q: 'Middlesex Fells Reservation', radius: 4 },
  { name: 'Mount Wachusett', aliases: ['wachusett', 'wachusett mountain'], q: 'Wachusett Mountain State Reservation', radius: 8 },
  { name: 'Mount Greylock', aliases: ['greylock'], q: 'Mount Greylock State Reservation', radius: 8 },
  { name: 'Green Mountains', aliases: ['green mountain national forest'], q: 'Green Mountain National Forest', radius: 30 },
  { name: 'Mount Mansfield', aliases: ['mansfield'], q: 'Mount Mansfield', radius: 8 },
  { name: "Camel's Hump", aliases: ['camels hump'], q: "Camel's Hump State Park", radius: 8 },
  { name: 'Northeast Kingdom', aliases: ['the kingdom', 'nek'], q: 'Orleans County, Vermont', radius: 30 },
  { name: 'Acadia', aliases: ['acadia national park', 'mount desert island', 'mdi'], q: 'Acadia National Park', radius: 12 },
  { name: 'Baxter State Park', aliases: ['baxter', 'katahdin', 'mount katahdin'], q: 'Baxter State Park', radius: 15 },
  { name: 'Rangeley Lakes', aliases: ['rangeley lakes region'], q: 'Rangeley Lake', radius: 15 },
  { name: 'Litchfield Hills', aliases: ['litchfield county'], q: 'Litchfield County, Connecticut', radius: 20 },
  { name: 'Sleeping Giant', aliases: ['sleeping giant state park'], q: 'Sleeping Giant State Park', radius: 4 },
  { name: 'Block Island', aliases: [], q: 'Block Island', radius: 5 },
  { name: 'Adirondacks', aliases: ['the adirondacks', 'adirondack park', 'adirondack mountains', 'the dacks'], q: 'Adirondack Park', radius: 40 },
  { name: 'High Peaks', aliases: ['adirondack high peaks', 'high peaks wilderness'], q: 'Mount Marcy', radius: 12 },
  { name: 'Catskills', aliases: ['the catskills', 'catskill park', 'catskill mountains'], q: 'Catskill Park', radius: 25 },
  { name: 'Hudson Valley', aliases: ['the hudson valley'], q: 'Poughkeepsie, New York', radius: 25 },
  { name: 'Hudson Highlands', aliases: ['breakneck ridge', 'cold spring'], q: 'Hudson Highlands State Park Preserve', radius: 8 },
  { name: 'Harriman State Park', aliases: ['harriman', 'bear mountain'], q: 'Harriman State Park, New York', radius: 10 },
  { name: 'Shawangunks', aliases: ['the gunks', 'gunks', 'minnewaska', 'mohonk'], q: 'Minnewaska State Park Preserve', radius: 10 },
  // Regions people name ("trails in Western New York"): big and vague, so results show each trail's town.
  { name: 'Western New York', aliases: ['wny', 'western ny'], q: 'Buffalo, New York', radius: 40 },
  { name: 'Central New York', aliases: ['cny', 'central ny'], q: 'Syracuse, New York', radius: 40 },
  { name: 'Finger Lakes', aliases: ['the finger lakes', 'finger lakes region'], q: 'Seneca Lake, New York', radius: 35 },
  { name: 'Capital Region', aliases: ['capital district', 'albany area'], q: 'Albany, New York', radius: 30 },
  { name: 'North Country', aliases: ['north country ny'], q: 'Potsdam, New York', radius: 40 },
  { name: 'Southern Tier', aliases: [], q: 'Binghamton, New York', radius: 40 },
  { name: 'Long Island', aliases: [], q: 'Long Island, New York', radius: 40 },
  { name: 'Upstate New York', aliases: ['upstate', 'upstate ny'], q: 'Utica, New York', radius: 50 },
  { name: 'Western Massachusetts', aliases: ['western mass', 'western ma', 'west mass'], q: 'Chesterfield, Massachusetts', radius: 40 },
  { name: 'Central Massachusetts', aliases: ['central mass', 'central ma'], q: 'Worcester, Massachusetts', radius: 25 },
  { name: 'Eastern Massachusetts', aliases: ['eastern mass', 'eastern ma'], q: 'Boston, Massachusetts', radius: 30 },
  { name: 'Southern Vermont', aliases: ['southern vt'], q: 'Londonderry, Vermont', radius: 35 },
  { name: 'Central Vermont', aliases: ['central vt'], q: 'Montpelier, Vermont', radius: 30 },
  { name: 'Northern Vermont', aliases: ['northern vt'], q: 'Stowe, Vermont', radius: 35 },
  { name: 'Seacoast', aliases: ['the seacoast', 'nh seacoast', 'seacoast region'], q: 'Portsmouth, New Hampshire', radius: 20 },
  { name: 'Southern New Hampshire', aliases: ['southern nh'], q: 'Manchester, New Hampshire', radius: 30 },
  { name: 'Great North Woods', aliases: ['north woods'], q: 'Pittsburg, New Hampshire', radius: 30 },
  { name: 'Downeast Maine', aliases: ['downeast', 'down east', 'down east maine'], q: 'Machias, Maine', radius: 40 },
  { name: 'Midcoast Maine', aliases: ['midcoast', 'mid coast', 'mid coast maine'], q: 'Camden, Maine', radius: 30 },
  { name: 'Southern Maine', aliases: ['southern me'], q: 'Biddeford, Maine', radius: 30 },
  { name: 'Western Maine', aliases: ['western maine mountains'], q: 'Bethel, Maine', radius: 35 },
  { name: 'Northern Maine', aliases: ['the north maine woods', 'north maine woods'], q: 'Millinocket, Maine', radius: 50 },
  { name: 'Quiet Corner', aliases: ['the quiet corner'], q: 'Pomfret, Connecticut', radius: 20 },
  { name: 'Connecticut Shoreline', aliases: ['the shoreline', 'ct shoreline'], q: 'Guilford, Connecticut', radius: 25 },
  // Whole states ("trails in Vermont"): as vague as it gets; the search reaches 50 miles from the middle.
  { name: 'Massachusetts', aliases: ['mass'], q: 'Massachusetts', radius: 50 },
  { name: 'New Hampshire', aliases: [], q: 'New Hampshire', radius: 50 },
  { name: 'Vermont', aliases: [], q: 'Vermont', radius: 50 },
  { name: 'Maine', aliases: [], q: 'Maine', radius: 50 },
  { name: 'Connecticut', aliases: [], q: 'Connecticut', radius: 50 },
  { name: 'Rhode Island', aliases: [], q: 'Rhode Island', radius: 30 },
  { name: 'New York State', aliases: ['new york state'], q: 'New York State', radius: 50 },
];

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function download(url, key, binary = false) {
  const file = CACHE ? join(CACHE, key) : null;
  if (file && existsSync(file)) return binary ? readFileSync(file) : JSON.parse(readFileSync(file, 'utf8'));
  await pause(1200);
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  const body = binary ? Buffer.from(await res.arrayBuffer()) : await res.json();
  if (file) {
    mkdirSync(CACHE, { recursive: true });
    writeFileSync(file, binary ? body : JSON.stringify(body));
  }
  return body;
}

/** The one text file inside a Census .zip (no unzip tool needed). */
function unzipFirst(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const cd = buf.readUInt32LE(eocd + 16);
  const method = buf.readUInt16LE(cd + 10);
  const size = buf.readUInt32LE(cd + 20);
  const local = buf.readUInt32LE(cd + 42);
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
  const data = buf.subarray(start, start + size);
  return (method === 8 ? inflateRawSync(data) : data).toString('latin1');
}

const SUFFIX = / (town|city|village|plantation|CDP|borough|municipality|township|gore|grant|location|purchase|unorganized territory)$/i;
const round = (v) => Math.round(Number(v) * 1e4) / 1e4;

const towns = new Map(); // "name|ST" -> [name, ST, lat, lng]
// [name, state, lat, lng, minor]: minor = 1 for villages and Census-designated places
// (e.g. "North Conway", "University at Buffalo"): found by name, but not used to label
// where a trail is ("near Conway, NH").
for (const [file, nameCol, minor] of [['2023_Gaz_cousubs_national', 3, 0], ['2023_Gaz_place_national', 3, 1]]) {
  const rows = unzipFirst(await download(`${CENSUS}${file}.zip`, `${file}.zip`, true)).split(/\r?\n/).slice(1);
  for (const line of rows) {
    const c = line.split('\t').map((x) => x.trim());
    if (!STATES.includes(c[0])) continue;
    const raw = c[nameCol] ?? '';
    if (!raw || /not defined|unorganized/i.test(raw)) continue;
    const name = raw.replace(SUFFIX, '').trim();
    const lat = round(c[c.length - 2]);
    const lng = round(c[c.length - 1]);
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const key = `${name.toLowerCase()}|${c[0]}`;
    const isCity = / city$/i.test(raw); // places-file cities are real municipalities
    if (!towns.has(key)) towns.set(key, minor && !isCity ? [name, c[0], lat, lng, 1] : [name, c[0], lat, lng]); // towns first
  }
}

const areas = [];
for (const a of AREAS) {
  const found = await download(
    `https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q: a.q, format: 'jsonv2', limit: '1', countrycodes: 'us' })}`,
    `area-${a.q.replace(/[^a-z0-9]+/gi, '_')}.json`,
  );
  const hit = found[0];
  if (!hit) {
    console.warn(`  not found: ${a.name} (${a.q})`);
    continue;
  }
  const state = /(?:^|, )(New York|Massachusetts|New Hampshire|Vermont|Maine|Connecticut|Rhode Island)(?:,|$)/.exec(hit.display_name)?.[1];
  const ST = { 'New York': 'NY', Massachusetts: 'MA', 'New Hampshire': 'NH', Vermont: 'VT', Maine: 'ME', Connecticut: 'CT', 'Rhode Island': 'RI' }[state] ?? '';
  // Big areas are "vague": a distance from their middle means nothing, so results show each trail's town.
  areas.push({ name: a.name, aliases: a.aliases, state: ST, lat: round(hit.lat), lng: round(hit.lon), radiusMiles: a.radius, vague: a.radius >= 15 });
}

mkdirSync(dirname(OUT), { recursive: true });
const list = [...towns.values()].sort((x, y) => x[1].localeCompare(y[1]) || x[0].localeCompare(y[0]));
writeFileSync(
  OUT,
  JSON.stringify({
    generatedAt: new Date().toISOString(),
    sources: ['US Census Bureau 2023 Gazetteer files (public domain)', 'Hiking areas located with OpenStreetMap Nominatim (© OpenStreetMap contributors, ODbL)'],
    columns: ['name', 'state', 'lat', 'lng', 'minor (1 = village/CDP)'],
    towns: list,
    areas,
  }) + '\n',
);
const perState = Object.fromEntries(STATES.map((s) => [s, list.filter((t) => t[1] === s).length]));
console.log(`Wrote ${list.length} towns ${JSON.stringify(perState)} and ${areas.length}/${AREAS.length} hiking areas to ${OUT}`);
for (const a of areas) console.log(`  ${a.name.padEnd(28)} ${a.state} ${a.lat}, ${a.lng}  (${a.radiusMiles} mi)`);
