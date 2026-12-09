import { NearbyTrail, pinnedTrailFor, resolvePlace, Season } from '@offgrid/shared';
import { KnownTrail, parseTripRequest } from './tripRequest';
import { applyFilter, describeFilter, describeResults, parseChoice, parseDiscovery, parseSort, SortKey, sortTrails, tidyTrailName, TrailFilter } from './trailDiscovery';

/**
 * The "Plan a trip" conversation. When OffGrid can't tell or can't find the
 * place, it asks follow-up questions instead of failing:
 *   no trail named      -> "Which trail or park are you hiking?"
 *   not found nearby    -> "What town and state is it in?"
 *   still not found     -> "Does it have another name, or what park is it in?"
 * After MAX_FOLLOW_UPS it stops and says how to rephrase, so it never loops.
 * Plain rules, no AI; what the hiker said about WHEN is kept across turns.
 */

export const MAX_FOLLOW_UPS = 3;
export const DEFAULT_AREA = 'Wellesley, MA';

export interface WhenInfo {
  date: Date | null;
  when: string | null;
  season: Season | null;
}

export type PlannerState =
  | { step: 'idle' }
  | { step: 'need_trail'; when: WhenInfo; asked: number }
  | { step: 'need_town'; name: string; when: WhenInfo; asked: number }
  | { step: 'need_detail'; name: string; near: string; when: WhenInfo; asked: number }
  /** "Hiking places near …" without a town (e.g. "near me"): ask which town. */
  | { step: 'need_area'; radiusMiles: number; sort: SortKey; when: WhenInfo; asked: number }
  /** Showing nearby results: the hiker can re-sort or pick one. */
  | {
      step: 'choosing';
      near: string;
      radiusMiles: number;
      sort: SortKey;
      results: NearbyTrail[];
      when: WhenInfo;
      filter?: TrailFilter;
      vague?: boolean;
      /** Everything found, before the limits: shown only if the hiker says "show all". */
      unfiltered?: NearbyTrail[];
    };

export type PlannerAction =
  | { type: 'open'; trailId: string; when: WhenInfo }
  /** Look the trail up on OpenStreetMap; then call afterSearchNotFound(...) if it isn't there. */
  | { type: 'search'; name: string; near: string | null; when: WhenInfo; asked: number }
  | { type: 'ask'; question: string; state: PlannerState }
  | { type: 'give_up'; message: string }
  /** Find named trails within `radiusMiles` of `near`; then call showResults(...). */
  | { type: 'discover'; near: string; radiusMiles: number; sort: SortKey; when: WhenInfo; filter?: TrailFilter }
  /** Results re-sorted (or shown for the first time): display `state.results` and say `message`. */
  | { type: 'show'; message: string; state: Extract<PlannerState, { step: 'choosing' }> }
  /** The hiker chose a nearby trail: import it near the town and plan it. */
  | { type: 'pick'; trail: NearbyTrail; near: string; when: WhenInfo };

export const IDLE: PlannerState = { step: 'idle' };

const US_STATES: Record<string, string> = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT',
  delaware: 'DE', florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA',
  kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI',
  minnesota: 'MN', mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV',
  'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC',
  'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI',
  'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT',
  virginia: 'VA', washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY',
};
const ABBRS = new Set(Object.values(US_STATES));
const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** "it's in Canton, Massachusetts" / "Canton MA" / "canton" -> "Canton, MA" (Massachusetts assumed if no state). */
export function parsePlace(text: string): string | null {
  let t = (text ?? '')
    .slice(0, 120)
    .replace(/[^A-Za-z .,'-]/g, ' ')
    .replace(/^\s*(?:(?:it'?s|it is|its|located|somewhere|i think|maybe|the town of|town of|city of|in|near|by|around|the)\s+)+/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.,]+$/, '')
    // "the Worcester area" -> "Worcester" (BUG-034)
    .replace(/\s+(?:area|region|vicinity|surroundings|neighborhood|neighbourhood)$/i, '')
    .trim();
  let state: string | null = null;
  for (const [name, abbr] of Object.entries(US_STATES)) {
    const re = new RegExp(`[ ,]+${name}$`, 'i');
    if (re.test(t)) {
      state = abbr;
      t = t.replace(re, '');
      break;
    }
  }
  if (!state) {
    const m = /[ ,]+([A-Za-z]{2})\.?$/.exec(t);
    if (m && ABBRS.has(m[1].toUpperCase())) {
      state = m[1].toUpperCase();
      t = t.slice(0, m.index);
    }
  }
  const town = t.replace(/[,]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/^[A-Za-z][A-Za-z .'-]{1,39}$/.test(town)) return null;
  // New England / New York towns and hiking areas OffGrid knows: right spelling and state.
  const known = resolvePlace(state ? `${town} ${state}` : town);
  if (known) return known.label;
  return `${titleCase(town)}, ${state ?? 'MA'}`;
}

/** A trail/park name from a short answer like "it's called Ponkapoag Pond Trail". */
/**
 * The speech engine's best guesses for what was said, best first: pick the one
 * that makes the most sense to OffGrid (names a known trail, or a known place to
 * search near), falling back to the engine's first guess.
 */
export function pickBestTranscript(alternatives: string[], trails: KnownTrail[], now: Date = new Date()): string {
  const candidates = alternatives.map((a) => (a ?? '').trim()).filter(Boolean);
  if (candidates.length === 0) return '';
  const score = (text: string) => {
    const req = parseTripRequest(text, trails, now);
    const disc = parseDiscovery(text);
    return (req.trailId ? 4 : 0) + (disc?.near && resolvePlace(disc.near) ? 3 : 0) + (disc?.filter ? 1 : 0) + (req.when ? 1 : 0);
  };
  let best = candidates[0];
  let bestScore = score(best);
  for (const c of candidates.slice(1)) {
    const sc = score(c);
    if (sc > bestScore) [best, bestScore] = [c, sc];
  }
  return best;
}

/** Words that ask for suggestions rather than name a trail ("Something easy", "A hike"). */
const GENERIC_ASK = /^(?:(?:a|an|the|some|something|anything|any|somewhere|find|me|show|hike|hikes|hiking|trail|trails|walk|places?|good|nice|easy|medium|moderate|hard|short|long|quick|i|want|to|go|for)\b\s*)+$/i;

/** "Rocky Ledges" (capitalised as said, or ends like a trail name), not "got any ideas". */
function looksLikeTrailName(name: string, said: string): boolean {
  void said;
  // "near Worcester" is a place, not a trail.
  const bare = name.replace(/^(?:(?:near|around|by|in|at|to|the|outside|of)\s+)+/i, '');
  if (bare !== name && resolvePlace(bare)) return false;
  const asSaid = name;
  return /\b[A-Z][a-z]/.test(asSaid) || /\b(trail|path|loop|ledges|reservation|woods|pond|hill|hills|mountain|brook|falls|notch|peak|park|forest|rock|rocks|ridge|cliffs?)$/i.test(name);
}

const WHEN_WORDS = /\b(?:on|this|next|tomorrow|today|tonight|for|in)\b/i;
const NOT_NAME_WORDS = /\b(i|i'm|im|we|let's|lets|want|wanna|would|could|can|please|help|plan|planning|hike|hiking|trip|find|go|going|somewhere|anything|something|where|what|how|hello|hi|thanks)\b/i;
/** Short text with no request words: probably just a place name ("Mount Washington"). */
const SMALL_TALK = /^\s*(good (morning|afternoon|evening|night)|hey( there)?|hello|hi|howdy|thanks?( you)?|thx|bye|ok(ay)?|yes|yeah|yep|no|nope|sure|cool|great|nice|what'?s up)\b/i;
function looksLikeName(text: string): boolean {
  if (SMALL_TALK.test(text ?? '')) return false; // "Good morning" isn't a trail
  const head = (text ?? '').split(WHEN_WORDS)[0].trim();
  const words = head.split(/\s+/).filter(Boolean);
  return words.length >= 1 && words.length <= 6 && /[a-z]/i.test(head) && !NOT_NAME_WORDS.test(head);
}

export function cleanName(text: string): string | null {
  const t = (text ?? '')
    .slice(0, 120)
    .replace(/^\s*(?:(?:it'?s|it is|its|called|named|the|maybe|try|i think|i mean|it's called)\s+)+/i, '')
    .replace(/[^A-Za-z0-9 .'&-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.]+$/, '');
  return t.length >= 2 && t.length <= 60 ? t : null;
}

const mergeWhen = (before: WhenInfo, now: WhenInfo): WhenInfo => (now.when ? now : before);
const whenOf = (r: { date: Date | null; when: string | null; season: Season | null }): WhenInfo => ({
  date: r.date,
  when: r.when,
  season: r.season,
});

function askOrGiveUp(asked: number, question: string, state: PlannerState): PlannerAction {
  if (asked >= MAX_FOLLOW_UPS) {
    return {
      type: 'give_up',
      message:
        "Sorry, I still can't find it. Try the trail's name exactly as it appears on a map, for example \"Skyline Trail\" or \"Rocky Ledges\", or add it under Add a trail.",
    };
  }
  return { type: 'ask', question, state };
}

/** After a nearby search: show the results (sorted) and describe them. */
export function showResults(
  discover: Extract<PlannerAction, { type: 'discover' }>,
  results: NearbyTrail[],
  opts: { vague?: boolean } = {},
): Extract<PlannerAction, { type: 'show' }> {
  const f = discover.filter;
  const vague = !!opts.vague;
  // A trail pinned to the place (Hemlock Gorge near Babson College) is always listed first.
  const pin = pinnedTrailFor(discover.near);
  const pinned = pin ? results.find((t) => t.trailId === pin) : undefined;
  const others = sortTrails(applyFilter(results, f), discover.sort).filter((t) => t !== pinned);
  if (pinned && f && applyFilter([pinned], f).length === 0) {
    const list = [pinned, ...others];
    return {
      type: 'show',
      message:
        `${tidyTrailName(pinned.name)} doesn't fit those limits, but it's OffGrid's pick near ${discover.near.replace(/, [A-Z]{2}$/, '')}, so it's first. ` +
        describeResults(list, discover.near, discover.radiusMiles, discover.sort, !!opts.vague),
      state: { step: 'choosing', near: discover.near, radiusMiles: discover.radiusMiles, sort: discover.sort, when: discover.when, filter: f, vague: !!opts.vague, results: list },
    };
  }
  const matching = pinned ? [pinned, ...others] : others;
  const base = { step: 'choosing' as const, near: discover.near, radiusMiles: discover.radiusMiles, sort: discover.sort, when: discover.when, filter: f, vague };
  if (f && matching.length === 0 && results.length > 0) {
    // Nothing fits the limits: say so; don't list trails that break them (BUG-038).
    const where = vague ? `in and around ${discover.near}` : `within ${discover.radiusMiles} miles of ${discover.near}`;
    return {
      type: 'show',
      message:
        `I didn't find any ${describeFilter(f, 2)} ${where}. ` +
        `Try a bigger area (like "within ${Math.min(50, discover.radiusMiles * 2)} miles") or different limits, ` +
        `or say "show all" to see the ${results.length} I found anyway.`,
      state: { ...base, results: [], unfiltered: sortTrails(results, discover.sort) },
    };
  }
  const message = describeResults(matching, discover.near, discover.radiusMiles, discover.sort, vague);
  return {
    type: 'show',
    // (parks aren't rated yet, so "moderate" isn't claimed for them)
    message: f && !matching.every((t) => t.kind === 'park') ? message.replace(/^Here (?:is|are) (\d+) trails?/, (_m, n) => `Here ${n === '1' ? 'is' : 'are'} ${n} ${describeFilter(f, Number(n))}`) : message,
    state: { ...base, results: matching },
  };
}

/** What to do with the hiker's latest message, given what OffGrid last asked. */
export function respond(state: PlannerState, text: string, trails: KnownTrail[], now: Date = new Date()): PlannerAction {
  const req = parseTripRequest(text, trails, now);

  if (state.step === 'choosing') {
    const when = mergeWhen(state.when, whenOf(req));
    const again = parseDiscovery(text);
    // "show all": the trails found before the limits, when none fitted.
    if (/\b(show (me )?(them )?all|show (them )?anyway|all of them|show everything)\b/i.test(text) && state.unfiltered?.length) {
      return showResults({ type: 'discover', near: state.near, radiusMiles: state.radiusMiles, sort: state.sort, when }, state.unfiltered, { vague: state.vague });
    }
    const choice = parseChoice(text, state.results);
    // A new place, unless the words just name a trail on the list ("Wachusett" is also an area):
    // picking from the list wins over a place found without "near / in / around".
    if (again?.near && again.near !== state.near && (choice === null || !again.implicit)) {
      return { type: 'discover', near: again.near, radiusMiles: again.radiusMiles, sort: again.sort, when, filter: again.filter };
    }
    if (choice !== null) return { type: 'pick', trail: state.results[choice], near: state.near, when };
    const sort = parseSort(text);
    if (sort) return showResults({ type: 'discover', near: state.near, radiusMiles: state.radiusMiles, sort, when, filter: state.filter }, state.results, { vague: state.vague });
    // Not about the list: treat it as a fresh request.
    return respond(IDLE, text, trails, now);
  }

  if (state.step === 'need_area') {
    const when = mergeWhen(state.when, whenOf(req));
    const near = parsePlace(text);
    if (near) return { type: 'discover', near, radiusMiles: state.radiusMiles, sort: parseSort(text) ?? state.sort, when };
    return askOrGiveUp(state.asked, 'Which town should I search near? For example, "Needham" or "Wellesley, MA".', {
      ...state,
      when,
      asked: state.asked + 1,
    });
  }

  if (state.step === 'idle' && !req.trailId) {
    const disc = parseDiscovery(text);
    // "hike Rocky Ledges in Wellesley": a trail name plus a known town is that trail, searched near that town.
    if (disc?.implicit && disc.near && req.searchName && !resolvePlace(req.searchName) && looksLikeTrailName(req.searchName, text)) {
      return { type: 'search', name: req.searchName, near: disc.near, when: whenOf(req), asked: 0 };
    }
    // "hike Hemlock Gorge near Babson College": a named trail plus "near" a place is that trail,
    // searched near that place, not a list of everything near it (BUG-045).
    const named = req.searchName?.split(/\s+(?:near|close to|nearby|around)\s+/i)[0].trim();
    if (disc && !disc.implicit && disc.near && named && /\b(near|close to|nearby)\b/i.test(text) && !resolvePlace(named) && looksLikeTrailName(named, text) && !GENERIC_ASK.test(named)) {
      return { type: 'search', name: named, near: disc.near, when: whenOf(req), asked: 0 };
    }
    if (disc) {
      const when = whenOf(req);
      if (disc.near) return { type: 'discover', near: disc.near, radiusMiles: disc.radiusMiles, sort: disc.sort, when, filter: disc.filter };
      return {
        type: 'ask',
        question: `Which town should I search near? For example, "Needham" or "Wellesley, MA". (I can't use your location yet.)`,
        state: { step: 'need_area', radiusMiles: disc.radiusMiles, sort: disc.sort, when, asked: 1 },
      };
    }
  }

  if (state.step === 'idle' || state.step === 'need_trail') {
    const when = state.step === 'idle' ? whenOf(req) : mergeWhen(state.when, whenOf(req));
    const asked = state.step === 'idle' ? 0 : state.asked;
    if (req.trailId) return { type: 'open', trailId: req.trailId, when };
    // Answering "which trail or park?" with a place ("somewhere in the Berkshires"): look there.
    if (state.step === 'need_trail') {
      const disc = parseDiscovery(text);
      if (disc?.near && !(req.searchName && looksLikeTrailName(req.searchName, text) && !resolvePlace(req.searchName))) {
        return { type: 'discover', near: disc.near, radiusMiles: disc.radiusMiles, sort: disc.sort, when, filter: disc.filter };
      }
    }
    // A follow-up answer is usually just the name ("Rocky Ledges"), with no "hike at …" around it.
    // A bare name typed on its own ("Mount Washington") is a name too (BUG-033).
    const name = req.searchName ?? (state.step === 'need_trail' || looksLikeName(text) ? cleanName(text.split(WHEN_WORDS)[0]) : null);
    if (name) return { type: 'search', name, near: null, when, asked };
    return askOrGiveUp(
      asked,
      'Which trail or park are you hiking? For example, "Blue Hills" or "Rocky Ledges".',
      { step: 'need_trail', when, asked: asked + 1 },
    );
  }

  if (state.step === 'need_town') {
    const when = mergeWhen(state.when, whenOf(req));
    if (req.trailId) return { type: 'open', trailId: req.trailId, when };
    const near = parsePlace(text);
    if (!near) {
      return askOrGiveUp(state.asked, 'Which town and state is it in? For example, "Canton, Massachusetts".', {
        ...state,
        when,
        asked: state.asked + 1,
      });
    }
    return { type: 'search', name: state.name, near, when, asked: state.asked };
  }

  // need_detail: another name for it, or the park/reservation it's in.
  const when = mergeWhen(state.when, whenOf(req));
  if (req.trailId) return { type: 'open', trailId: req.trailId, when };
  const name = cleanName(text);
  if (!name) {
    return askOrGiveUp(state.asked, 'What else is it called, or what park or reservation is it in?', {
      ...state,
      when,
      asked: state.asked + 1,
    });
  }
  return { type: 'search', name, near: state.near, when, asked: state.asked };
}

/** The search found nothing: ask the next, more specific question. */
export function afterSearchNotFound(search: Extract<PlannerAction, { type: 'search' }>): PlannerAction {
  const asked = search.asked + 1;
  if (!search.near) {
    return askOrGiveUp(
      search.asked,
      `I couldn't find "${search.name}" near ${DEFAULT_AREA}. What town and state is it in?`,
      { step: 'need_town', name: search.name, when: search.when, asked },
    );
  }
  return askOrGiveUp(
    search.asked,
    `I couldn't find "${search.name}" near ${search.near}. Does it have another name, or what park or reservation is it in?`,
    { step: 'need_detail', name: search.name, near: search.near, when: search.when, asked },
  );
}
