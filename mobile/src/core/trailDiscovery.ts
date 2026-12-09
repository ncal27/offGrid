import { NearbyTrail, resolvePlace, TrailFilter, withinLimits } from '@offgrid/shared';
import { parsePlace } from './tripPlannerDialog';

/**
 * "I'm looking for a hiking place near Needham": find the request, the town,
 * the radius ("within 3 miles", default 5), and how to rank the results
 * (closest, longest, shortest, easiest, hardest, quickest). Then help pick
 * one by number ("number 2", "the second one") or by name.
 */

export type SortKey = 'closest' | 'longest' | 'shortest' | 'easiest' | 'hardest' | 'quickest';
export const DEFAULT_RADIUS_MILES = 5;
/** Featured trails are searched up to 50 miles (live OpenStreetMap results stay within 15). */
export const MAX_RADIUS_MILES = 50;
export const METERS_PER_MILE = 1609.344;

export type { TrailFilter } from '@offgrid/shared';

export interface DiscoveryRequest {
  /** "Needham, MA", or null if no town was given (e.g. "near me"). */
  near: string | null;
  radiusMiles: number;
  sort: SortKey;
  /** Only when the hiker asked for one ("medium", "under 5 miles"). */
  filter?: TrailFilter;
  /** Recognised only because "in/around X" is a known town or area (no "near", "find", …). */
  implicit?: boolean;
}

const NUM = '(\\d+(?:\\.\\d+)?)\\s*(mi|miles?|km|kilometers?)\\b';
const toMiles = (n: string, unit: string) => Math.round((/^k/i.test(unit) ? Number(n) / 1.609344 : Number(n)) * 10) / 10;

/** Difficulty and length limits ("medium", "under 5 miles", "at least 4 miles"); "within N miles" is the radius, not a length. */
export function parseFilter(text: string): TrailFilter | undefined {
  const t = spokenNumbers(text ?? '').toLowerCase();
  const f: TrailFilter = {};
  if (/\b(medium|moderate|intermediate|mid-level|mid level|middle|(not|nothing) too (hard|easy|tough|crazy|intense)|bit of a challenge|in between)\b/.test(t)) f.difficulty = 'moderate';
  else if (/\b(hard|difficult|challenging|strenuous|tough|advanced|steep|workout|grueling|gruelling|serious|big climb|butt[- ]kicker)\b(?!est)/.test(t) && !/\bhardest\b/.test(t)) f.difficulty = 'hard';
  else if (/\b(easy|beginner|gentle|flat|chill|relaxed|relaxing|mellow|leisurely|casual|laid[- ]back|stroll|kid[- ]friendly|with (the |my )?kids|family)\b/.test(t) && !/\beasiest\b/.test(t)) f.difficulty = 'easy';
  // A range: "between 7 and 10 miles", "7 to 10 miles", "7-10 miles".
  const range = new RegExp(`\\b(?:between\\s+|from\\s+)?(\\d+(?:\\.\\d+)?)\\s*(?:and|to|-|–)\\s*${NUM}`).exec(t);
  if (range && Number(range[1]) < Number(range[2])) {
    f.minMiles = toMiles(range[1], range[3]);
    f.maxMiles = toMiles(range[2], range[3]);
    return f;
  }
  const max = new RegExp(`\\b(?:under|less than|fewer than|shorter than|below|no more than|no longer than|up to|at most|max(?:imum)?(?: of)?)\\s+${NUM}`).exec(t);
  if (max) f.maxMiles = toMiles(max[1], max[2]);
  const min = new RegExp(`\\b(?:over|more than|longer than|at least|min(?:imum)?(?: of)?)\\s+${NUM}`).exec(t);
  if (min) f.minMiles = toMiles(min[1], min[2]);
  return Object.keys(f).length ? f : undefined;
}

/** Only trails within the asked-for limits (small buffer: see withinLimits). Parks too, by their size estimate. */
export function applyFilter(list: NearbyTrail[], f?: TrailFilter): NearbyTrail[] {
  if (!f) return list;
  return list.filter((t) => withinLimits(t.lengthMeters, t.difficulty, f));
}

/** "moderate trails under 5 miles" (plural) / "moderate trail under 5 miles" (one). */
export function describeFilter(f: TrailFilter | undefined, count: number): string {
  const parts = [f?.difficulty, count === 1 ? 'trail' : 'trails'].filter(Boolean).join(' ');
  const len = [f?.minMiles !== undefined ? `over ${f.minMiles} miles` : '', f?.maxMiles !== undefined ? `under ${f.maxMiles} miles` : ''].filter(Boolean).join(' and ');
  return len ? `${parts} ${len}` : parts;
}

const DISCOVERY = /\b(looking for|look for|find|search|suggest|recommend|show me|any|anything|something|somewhere|anywhere|what are|what about|how about|where can i|options?|ideas?|good)\b/i;
const OUTDOORS = /\b(hik\w*|trails?|walks?|spots?|places?|parks?|nature)\b/i;
const NEAR = /\b(?:near|around|close to|nearby|by|in|outside(?: of)?|(?:mi|miles?|km|kilometers?) of)\s+([A-Za-z][A-Za-z .,'-]{1,60})/i;
const PLACE_END = /\b(in (?:january|february|march|april|may|june|july|august|september|october|november|december|spring|summer|fall|autumn|winter|the (?:spring|summer|fall|autumn|winter))|within|for|this|next|on|tomorrow|today|that|which|with|please|sorted|by distance|ranked|instead|then|too|maybe|under|over|less|more|shorter|longer|at least|at most|no more|up to|and|or)\b|\d|[.?!]/i;

export function parseSort(text: string): SortKey | null {
  const t = text.toLowerCase();
  if (/\b(longest|longer|long ones?|long hikes?)\b/.test(t)) return 'longest';
  if (/\b(shortest|shorter|short ones?|short hikes?)\b/.test(t)) return 'shortest';
  if (/\b(hardest|harder|difficult|challenging|tough|toughest|hard ones?)\b/.test(t)) return 'hardest';
  if (/\b(easiest|easier|easy|beginner|kid|family|gentle)\b/.test(t)) return 'easiest';
  if (/\b(quickest|quick|fastest|least time|short on time)\b/.test(t)) return 'quickest';
  if (/\b(closest|nearest|close by|closer|nearer|too far|not so far|less far)\b/.test(t)) return 'closest';
  return null;
}

const SMALL: Record<string, number> = {
  zero: 0, one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60 };
/**
 * Numbers said as words, as speech-to-text often writes them: "twelve miles" → "12 miles",
 * "twenty five" → "25", "three and a half" → "3.5", "half a mile" → "0.5 mile".
 */
export function spokenNumbers(text: string): string {
  return (text ?? '')
    .replace(/\bhalf an? (mile|kilometer|km)\b/gi, '0.5 $1')
    .replace(new RegExp(`\\b(${Object.keys(TENS).join('|')})(?:[ -](${Object.keys(SMALL).filter((w) => !['zero', 'a', 'an'].includes(w)).join('|')}))?\\b`, 'gi'),
      (_m, t: string, u?: string) => String(TENS[t.toLowerCase()] + (u ? SMALL[u.toLowerCase()] : 0)))
    .replace(new RegExp(`\\b(${Object.keys(SMALL).filter((w) => !['a', 'an'].includes(w)).join('|')})\\b(?=\\s+(?:and a half\\s+)?(?:mi|miles?|km|kilometers?)\\b)`, 'gi'),
      (w: string) => String(SMALL[w.toLowerCase()]))
    // the first number of a spoken range: "seven to 10 miles" → "7 to 10 miles"
    .replace(new RegExp(`\\b(${Object.keys(SMALL).filter((w) => !['a', 'an', 'zero'].includes(w)).join('|')})\\b(?=\\s+(?:and|to|-)\\s+\\d+(?:\\.\\d+)?\\s*(?:mi|miles?|km|kilometers?)\\b)`, 'gi'),
      (w: string) => String(SMALL[w.toLowerCase()]))
    .replace(/\b(an?)\s+(mile|kilometer)\b/gi, '1 $2')
    .replace(/\b(\d+) and a half\b/gi, (_m, n: string) => `${n}.5`);
}

/**
 * The place in "…in Western Massachusetts medium difficulty that's less…": the longest
 * run of words from the start that OffGrid knows as a town or area (BUG-036: the
 * words after the place used to be glued on, so it wasn't recognised).
 */
function knownPlaceAtStart(text: string) {
  const words = text.replace(/[,.;!?]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 6);
  for (let n = words.length; n >= 1; n--) {
    const hit = resolvePlace(words.slice(0, n).join(' '), { fuzzy: false }); // exact names only when picking words out of a sentence
    if (hit) return hit;
  }
  return null;
}

const PLACE_PREP = /^(in|near|around|to|at|by|for|from|visiting|towards?|outside|about|up|maybe|try|of)$/i;
const NOT_PLACE_WORDS = new Set(['hope', 'union', 'liberty', 'day', 'victory', 'unity', 'friendship', 'center', 'view', 'good', 'fair', 'plain', 'harmony', 'industry', 'freedom', 'paradise', 'hiking', 'trail', 'park', 'lake', 'mount', 'west', 'east', 'north', 'south', 'summit', 'gorge', 'forest', 'beach', 'harbor', 'falls', 'island']);

/**
 * A town or hiking area OffGrid knows, anywhere in a casual sentence ("we're
 * heading up to the White Mountains Saturday", "uh, maybe Vermont?", "North
 * Conway"): the longest run of words that is one. Exact names only. A single
 * word counts only when it's capitalised mid-sentence or follows "in / near /
 * to / for…", so ordinary words that are also town names ("Hope", "Union")
 * aren't mistaken for places.
 */
export function findPlaceIn(text: string): { place: NonNullable<ReturnType<typeof resolvePlace>>; words: string; before: string } | null {
  const tokens = (text ?? '').slice(0, 300).split(/\s+/).map((w) => w.replace(/^[^A-Za-z']+|[^A-Za-z']+$/g, ''));
  let best: { place: NonNullable<ReturnType<typeof resolvePlace>>; words: string; before: string; n: number } | null = null;
  for (let i = 0; i < tokens.length; i++) {
    for (let n = Math.min(5, tokens.length - i); n >= 1; n--) {
      const window = tokens.slice(i, i + n);
      if (window.some((w) => !w)) continue;
      const before = (tokens[i - 1] ?? '').toLowerCase();
      if (n === 1) {
        const w = window[0];
        const capitalisedMidSentence = /^[A-Z]/.test(w) && i > 0 && !/[.!?]$/.test((text.split(/\s+/)[i - 1] ?? ''));
        // At the start of a sentence a capital means nothing, except for hiking areas ("Acadia this weekend").
        const startsWithArea = i === 0 && resolvePlace(w, { fuzzy: false })?.kind === 'area';
        if (NOT_PLACE_WORDS.has(w.toLowerCase()) || !(capitalisedMidSentence || startsWithArea || PLACE_PREP.test(before))) continue;
      } else if (window.every((w) => /^(the|a|of|and|in|to)$/i.test(w))) continue;
      const place = resolvePlace(window.join(' '), { fuzzy: false });
      if (place && (!best || n > best.n)) best = { place, words: window.join(' '), before, n };
      if (place) break;
    }
  }
  return best ? { place: best.place, words: best.words, before: best.before } : null;
}

/** A mountain named as the goal ("climb Mount Washington"): a hike to that peak, not a search near the town. */
export const isPeakGoal = (found: { words: string; before: string }) =>
  /^(climb|summit|bag|hit|conquer|up|tackle)$/i.test(found.before) || // "climb Katahdin", "hit Monadnock"
  (/^(mount|mt)\b/i.test(found.words) && !/^(near|around|by|outside|from|in)$/i.test(found.before));

/** null if the text isn't a "find hiking places near …" request. */
export function parseDiscovery(text: string): DiscoveryRequest | null {
  const t = spokenNumbers((text ?? '').slice(0, 300));
  const radius = /\bwithin\s+(\d+(?:\.\d+)?)\s*(mi|miles?|km|kilometers?)\b/i.exec(t);
  const nearHit = NEAR.exec(t);
  // "a hike near Boston" counts too: an explicit "near"/"close to" a place (not just "in"),
  // because a named trail is matched before this is ever asked (BUG-028).
  const explicitNear = /\b(near|close to|nearby)\b/i.test(t);
  const placeText = nearHit && !/^me\b/i.test(nearHit[1]) ? nearHit[1].split(PLACE_END)[0] : '';
  let known = placeText ? resolvePlace(placeText) ?? (nearHit ? knownPlaceAtStart(nearHit[1]) : null) : null;
  // Casual speech: a known town or area anywhere in the sentence, with no keyword at all.
  // Only when no place was named after "near": "Hemlock Gorge near Babson College" must
  // not become "near Hemlock, NY" just because Babson College isn't a known town (BUG-045).
  const spotted = known || (placeText && explicitNear) ? null : findPlaceIn(t);
  if (spotted && !isPeakGoal(spotted)) known = spotted.place;
  const wanted = parseFilter(t.replace(/\bwithin\s+\d+(?:\.\d+)?\s*\w+/gi, ''));
  // About hiking (a hiking word), or "find something / anything …" or a filter in a known place (BUG-036).
  const aboutHiking = OUTDOORS.test(t) || (!!known && (DISCOVERY.test(t) || !!wanted));
  const asked = aboutHiking && (DISCOVERY.test(t) || !!radius || explicitNear || !!wanted) && (!!nearHit || !!radius || /\bnear me\b/i.test(t));
  // "hikes in the White Mountains": "in/around" + a town or hiking area OffGrid knows.
  // A known town or area is enough on its own ("I'll be in Bar Harbor next week").
  const implicit = !asked && !!known;
  if (!asked && !implicit) return null;

  // "the Worcester area": a little wider than a town's default 5 miles.
  const wideArea = !!nearHit && /\b(area|region|vicinity|surroundings)\b/i.test(placeText);
  // A hiking area has its own size ("the White Mountains": 25 miles).
  let radiusMiles = known?.radiusMiles ?? (wideArea ? 10 : DEFAULT_RADIUS_MILES);
  if (radius) {
    const n = Number(radius[1]);
    radiusMiles = /^k/i.test(radius[2]) ? n / 1.609344 : n;
  }
  radiusMiles = Math.min(MAX_RADIUS_MILES, Math.max(1, Math.round(radiusMiles * 10) / 10));

  let near: string | null = null;
  if (known) near = known.label;
  else if (nearHit && !/^me\b/i.test(nearHit[1])) near = parsePlace(nearHit[1].split(PLACE_END)[0]);
  const filter = parseFilter(t.replace(/\bwithin\s+\d+(?:\.\d+)?\s*\w+/gi, ''));
  // In a big region "closest to the middle" means nothing: show real hikes (longest) first unless asked otherwise.
  const sort = parseSort(t) ?? (known?.vague ? 'longest' : 'closest');
  return { near, radiusMiles, sort, ...(filter ? { filter } : {}), ...(implicit ? { implicit } : {}) };
}

const DIFF_RANK = { easy: 0, moderate: 1, hard: 2 } as const;

export function sortTrails(list: NearbyTrail[], sort: SortKey): NearbyTrail[] {
  const by: Record<SortKey, (a: NearbyTrail, b: NearbyTrail) => number> = {
    closest: (a, b) => a.distanceFromCenterMeters - b.distanceFromCenterMeters,
    longest: (a, b) => b.lengthMeters - a.lengthMeters,
    shortest: (a, b) => a.lengthMeters - b.lengthMeters,
    easiest: (a, b) => a.difficultyScore - b.difficultyScore || a.lengthMeters - b.lengthMeters,
    hardest: (a, b) => b.difficultyScore - a.difficultyScore || b.lengthMeters - a.lengthMeters,
    quickest: (a, b) => a.estimatedMinutes - b.estimatedMinutes,
  };
  const sorted = [...list].sort(by[sort]);
  // Nearest-first (the default) lists OffGrid's built-in trails first: they open instantly,
  // with checked photos. An explicit "longest"/"hardest"/… keeps strict order.
  return sort === 'closest' ? [...sorted.filter((t) => t.trailId), ...sorted.filter((t) => !t.trailId)] : sorted;
}

const ORDINALS: Record<string, number> = {
  first: 1, '1st': 1, top: 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, fifth: 5, '5th': 5,
  sixth: 6, '6th': 6, seventh: 7, '7th': 7, eighth: 8, '8th': 8, ninth: 9, '9th': 9, tenth: 10, '10th': 10,
};

/** Which result the hiker picked (index into `list`), or null. */
export function parseChoice(text: string, list: NearbyTrail[]): number | null {
  const t = (text ?? '').toLowerCase();
  const num = /\b(?:number|no\.?|#|option|trail)\s*(\d{1,2})\b/.exec(t) ?? /^\s*(\d{1,2})\s*$/.exec(t);
  if (num) {
    const i = Number(num[1]) - 1;
    return i >= 0 && i < list.length ? i : null;
  }
  for (const [word, n] of Object.entries(ORDINALS)) {
    if (new RegExp(`\\b${word}\\b`).test(t) && n <= list.length) return n - 1;
  }
  // By name: the result sharing the most distinctive words with what was said.
  const words = new Set(t.replace(/[^a-z0-9' ]/g, ' ').split(/\s+/));
  // Words shared by many place names don't identify one (BUG-033: "Mount Washington" picked "Mount Wachusett").
  const generic = new Set([
    'trail', 'trails', 'path', 'loop', 'the', 'pond', 'park', 'hill', 'hills', 'brook', 'reservation', 'woods', 'mount', 'mt',
    'mountain', 'lake', 'state', 'forest', 'summit', 'peak', 'great', 'little', 'big', 'north', 'south', 'east', 'west',
    'one', 'that', 'this', 'please', 'plan', 'pick', 'want', 'like', 'and', 'skyline', 'woodlands',
    'sounds', 'sound', 'good', 'great', 'nice', 'looks', 'cool', 'perfect', 'let', "let's", 'lets', 'take', 'choose', "i'll",
    'ill', 'with', 'go', 'do', 'try', 'how', 'about', 'what', 'yeah', 'yes', 'sure', 'okay', 'maybe', 'think', 'thinking',
  ]);
  const said = [...words].filter((w) => w.length > 2 && !generic.has(w));
  let best: { i: number; score: number } | null = null;
  list.forEach((trail, i) => {
    const nameWords = new Set(trail.name.toLowerCase().split(/[^a-z0-9']+/));
    const hits = said.filter((w) => nameWords.has(w));
    // Every distinctive word said must be in the name ("Washington Loop" isn't "Walden Pond Loop").
    if (hits.length === 0 || hits.length < said.length) return;
    if (!best || hits.length > best.score) best = { i, score: hits.length };
  });
  return best ? (best as { i: number }).i : null;
}

/**
 * A trail name as people should see it. OpenStreetMap mappers often append
 * blaze notes ("East Side Trail (blue rctgl.)"); that shorthand is dropped for
 * display only. Keep the raw name for lookups (it's the import query).
 */
export function tidyTrailName(name: string): string {
  const BLAZE = /\s*\((?=[^()]*\b(?:blue|red|white|yellow|orange|green|black|purple|pink|brown|gr[ae]y|blazed?|blazes|rctgl|rect(?:angle)?|diamond|dot|disc|marker|markers?)\b)[^()]*\)\s*$/i;
  const tidy = name.replace(BLAZE, '').trim();
  return tidy || name;
}

export const miles = (m: number) => (m / METERS_PER_MILE).toFixed(1);
export function formatMinutes(min: number): string {
  if (min < 60) return `${Math.max(5, Math.round(min / 5) * 5)} min`;
  const h = Math.floor(min / 60);
  const m = Math.round((min % 60) / 5) * 5;
  return m ? `${h} h ${m} min` : `${h} h`;
}

const SORT_WORDS: Record<SortKey, string> = {
  closest: 'closest first',
  longest: 'longest first',
  shortest: 'shortest first',
  easiest: 'easiest first',
  hardest: 'hardest first',
  quickest: 'quickest first',
};

/** What OffGrid says about a result list (the app also shows all of them). */
export function describeResults(list: NearbyTrail[], near: string, radiusMiles: number, sort: SortKey, vague = false): string {
  if (list.length === 0) {
    return `I didn't find any named trails within ${radiusMiles} miles of ${near}. Try a bigger radius, like "within 10 miles", or another town.`;
  }
  const top = list
    .slice(0, 3)
    .map((t, i) =>
      t.kind === 'park'
        ? `${i + 1}, ${tidyTrailName(t.name)}${vague && t.town ? ` (${t.town})` : ''}: a park, I'll map a loop and rate it when you pick it`
        : `${i + 1}, ${tidyTrailName(t.name)}${vague && t.town ? ` (${t.town})` : ''}: ${miles(t.lengthMeters)} miles, about ${formatMinutes(t.estimatedMinutes)}, ${t.difficulty}`,
    )
    .join('; ');
  return (
    `Here ${list.length === 1 ? 'is' : 'are'} ${list.length} ${list.every((t) => t.kind === 'park') ? (list.length === 1 ? 'park' : 'parks') : list.length === 1 ? 'trail' : 'trails'} ${vague ? `in and around ${near}` : `within ${radiusMiles} miles of ${near}`}${vague && sort === 'closest' ? '' : `, ${sort === 'closest' && list[0]?.trailId ? `OffGrid's built-in trails first, then ${SORT_WORDS[sort]}` : SORT_WORDS[sort]}`}. ${top}. ` +
    `Say "longest", "shortest", "easiest", "hardest" or "quickest" to sort, or say a name or number to plan one.`
  );
}
