/**
 * OffGrid's own knowledge of places in New England and New York: every
 * town, city and village (US Census Bureau) and well-known hiking areas
 * ("the White Mountains", "the Berkshires", "the Catskills"). Built by
 * `npm run data:places` (scripts/buildPlaces.mjs).
 *
 * Lets the planner understand where someone means without a server, fix
 * small misspellings from speech ("Worchester"), and add the right state.
 */
import data from './northeast.json';

export type PlaceKind = 'town' | 'area';
export interface KnownPlace {
  name: string;
  /** Two-letter state, e.g. "MA". */
  state: string;
  lat: number;
  lng: number;
  kind: PlaceKind;
  /** For areas: how far around it to search (miles). */
  radiusMiles?: number;
  /** A big region ("Western New York", "Vermont"): distances from its middle mean nothing. */
  vague?: boolean;
  /** "Worcester, MA" / "White Mountains, NH": how OffGrid says it back. */
  label: string;
}

export const STATE_NAMES: Record<string, string> = {
  massachusetts: 'MA', mass: 'MA', ma: 'MA',
  'new hampshire': 'NH', nh: 'NH',
  vermont: 'VT', vt: 'VT',
  maine: 'ME', me: 'ME',
  connecticut: 'CT', conn: 'CT', ct: 'CT',
  'rhode island': 'RI', ri: 'RI',
  'new york': 'NY', ny: 'NY', 'new york state': 'NY',
};
/** When a town name exists in several states and none was said. */
const STATE_ORDER = ['MA', 'NH', 'VT', 'ME', 'RI', 'CT', 'NY'];
/** Where the better-known one isn't first in STATE_ORDER. */
const PREFERRED: Record<string, string> = { portland: 'ME', manchester: 'NH' };

/** Lower case, no accents or punctuation, "Mt."→"mount", "St."→"saint", "Ft."→"fort", no leading "the". */
export function normalizePlace(s: string): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\bmt\b/g, 'mount')
    .replace(/\bst\b/g, 'saint')
    .replace(/\bft\b/g, 'fort')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^the /, '');
}

type Row = [string, string, number, number, number?];
const towns = new Map<string, KnownPlace[]>();
/** Villages and Census-designated places: found by name, not used to label a trail's town. */
const minor = new Set<KnownPlace>();
for (const [name, state, lat, lng, isMinor] of (data as unknown as { towns: Row[] }).towns) {
  const key = normalizePlace(name);
  const list = towns.get(key) ?? [];
  const place: KnownPlace = { name, state, lat, lng, kind: 'town', label: `${name}, ${state}` };
  if (isMinor) minor.add(place);
  list.push(place);
  towns.set(key, list);
}
const areas = new Map<string, KnownPlace>();
for (const a of (data as { areas: { name: string; aliases: string[]; state: string; lat: number; lng: number; radiusMiles: number; vague?: boolean }[] }).areas) {
  const place: KnownPlace = { name: a.name, state: a.state, lat: a.lat, lng: a.lng, kind: 'area', radiusMiles: a.radiusMiles, vague: !!a.vague, label: `${a.name}, ${a.state}` };
  for (const alias of [a.name, ...a.aliases]) areas.set(normalizePlace(alias), place);
  // "White Mountains area", "Berkshires region" are the same place.
}

/** Splits a trailing state off: "Concord New Hampshire" -> ["concord", "NH"]. */
function splitState(norm: string): [string, string | null] {
  for (const [name, abbr] of Object.entries(STATE_NAMES).sort((a, b) => b[0].length - a[0].length)) {
    if (norm.endsWith(` ${name}`)) return [norm.slice(0, -name.length - 1).trim(), abbr];
  }
  return [norm, null];
}

function pick(list: KnownPlace[], state: string | null, key: string): KnownPlace | null {
  if (state) return list.find((p) => p.state === state) ?? null;
  const preferred = PREFERRED[key];
  return (
    (preferred && list.find((p) => p.state === preferred)) ||
    [...list].sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state))[0] ||
    null
  );
}

const DIRECTIONS: Record<string, [number, number, string]> = {
  north: [1, 0, 'North'], northern: [1, 0, 'Northern'], south: [-1, 0, 'South'], southern: [-1, 0, 'Southern'],
  east: [0, 1, 'East'], eastern: [0, 1, 'Eastern'], west: [0, -1, 'West'], western: [0, -1, 'Western'],
  northeast: [0.7, 0.7, 'Northeast'], northeastern: [0.7, 0.7, 'Northeastern'], northwest: [0.7, -0.7, 'Northwest'], northwestern: [0.7, -0.7, 'Northwestern'],
  southeast: [-0.7, 0.7, 'Southeast'], southeastern: [-0.7, 0.7, 'Southeastern'], southwest: [-0.7, -0.7, 'Southwest'], southwestern: [-0.7, -0.7, 'Southwestern'],
  central: [0, 0, 'Central'], middle: [0, 0, 'Central'], mid: [0, 0, 'Central'],
};
const DIRECTION_WORD = new RegExp(`^(${Object.keys(DIRECTIONS).join('|')})(?: part of| side of)? (.+)$`);

/** "eastern vermont" → the eastern part of the Vermont area: shifted half its radius east, a smaller radius. */
function partOf(norm: string): KnownPlace | null {
  const m = DIRECTION_WORD.exec(norm.replace(/^north east/, 'northeast').replace(/^north west/, 'northwest').replace(/^south east/, 'southeast').replace(/^south west/, 'southwest'));
  if (!m) return null;
  const rest = m[2].replace(/^the /, '');
  const base = areas.get(rest) ?? areas.get(normalizePlace(STATE_FULL[STATE_NAMES[rest]] ?? ''));
  if (!base || base.kind !== 'area' || !base.radiusMiles) return null;
  const [dn, de, word] = DIRECTIONS[m[1]];
  const shift = (base.radiusMiles * 0.5) / 69; // degrees of latitude
  const lat = base.lat + dn * shift;
  const lng = base.lng + (de * shift) / Math.cos((base.lat * Math.PI) / 180);
  const name = `${word} ${base.name.replace(/ State$/, '')}`;
  return { name, state: base.state, lat, lng, kind: 'area', radiusMiles: Math.max(20, Math.round(base.radiusMiles * 0.6)), vague: true, label: `${name}, ${base.state}` };
}
const STATE_FULL: Record<string, string> = { MA: 'Massachusetts', NH: 'New Hampshire', VT: 'Vermont', ME: 'Maine', CT: 'Connecticut', RI: 'Rhode Island', NY: 'New York State' };

function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/**
 * The town or hiking area meant by `text` ("Worcester", "concord new
 * hampshire", "the Berkshires area", "Worchester MA"), or null. Exact names
 * first, then hiking areas, then a one-letter slip (two for long names).
 */
export function resolvePlace(text: string, opts: { fuzzy?: boolean } = {}): KnownPlace | null {
  let norm = normalizePlace(text);
  if (!norm || norm.length > 60) return null;
  // Whole phrase first: "Western New York" is a region, not the town of Western, NY.
  const whole = areas.get(norm) ?? areas.get(norm.replace(/ (area|region)$/, '')); // "Lakes Region" is the area's own name
  if (whole) return whole;
  // "eastern Vermont", "southwest Maine", "central Mass": that part of a state or region
  // (BUG-037: "western Connecticut" used to become the town of Western, NY).
  const part = partOf(norm.replace(/ (area|region)$/, ''));
  if (part) return part;
  const [base, state] = splitState(norm);
  norm = base.replace(/ (area|region|vicinity|surroundings)$/, '').trim();
  if (!norm) return null;

  const exact = towns.get(norm);
  const area = areas.get(norm);
  // A hiking area wins over a same-named town only when no state was given ("Acadia" the park).
  if (area && (!state || area.state === state) && (!exact || !state)) return area;
  if (exact) {
    const hit = pick(exact, state, norm);
    if (hit) return hit;
  }
  // Short words are too easily a different town ("waste" vs Waite, ME): fuzzy only from 6 letters.
  if (opts.fuzzy === false || norm.length < 6) return null;
  // Small misspellings (speech-to-text): same first letter, one edit (two for long names).
  const max = norm.length >= 8 ? 2 : 1;
  let best: { list: KnownPlace[]; key: string; d: number } | null = null;
  let tie = false;
  for (const [key, list] of towns) {
    if (key[0] !== norm[0]) continue;
    const d = editDistance(norm, key, max);
    if (d > max) continue;
    if (!best || d < best.d) [best, tie] = [{ list, key, d }, false];
    else if (d === best.d && key !== best.key) tie = true;
  }
  if (best && !tie) return pick(best.list, state, best.key);
  for (const [key, place] of areas) {
    if (key[0] === norm[0] && editDistance(norm, key, max) <= max && (!state || place.state === state)) return place;
  }
  return null;
}

/** The nearest town or village to a point ("Niagara Falls, NY"), if one is within ~25 km. */
export function nearestTown(lat: number, lng: number): KnownPlace | null {
  const k = Math.cos((lat * Math.PI) / 180);
  let best: KnownPlace | null = null;
  let bestD = Infinity;
  for (const list of towns.values()) {
    for (const t of list) {
      if (minor.has(t)) continue;
      const d = (t.lat - lat) ** 2 + ((t.lng - lng) * k) ** 2;
      if (d < bestD) [best, bestD] = [t, d];
    }
  }
  return best && Math.sqrt(bestD) * 111 < 25 ? best : null;
}

export const KNOWN_PLACE_COUNTS = { towns: towns.size, areas: new Set(areas.values()).size };

/**
 * A built-in trail that always comes back, first, for a search near a place,
 * whatever the limits or sort: "hiking near Babson College" always offers
 * Hemlock Gorge (~2.5 miles away), the class demo's trail.
 */
const PINNED_TRAILS: Record<string, string> = { 'Babson College, MA': 'hemlock-gorge' };

/** The trail pinned to the place in `near` (a label or anything resolvePlace knows), or null. */
export function pinnedTrailFor(near: string): string | null {
  const label = resolvePlace(near)?.label ?? near;
  return PINNED_TRAILS[label] ?? null;
}
