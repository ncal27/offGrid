import { IDLE, PlannerAction, PlannerState, respond, showResults } from '../../src/core';

/**
 * Use case: people talk to the planner casually, out loud. Often the only
 * real information is a town, an area or a trail name; everything else is
 * filler ("uh, maybe Vermont?", "thinking Wachusett this weekend", "too far,
 * anything closer?"). These are real-sounding sentences, including ones that
 * must NOT be mistaken for places ("Hope you can help…", "Good morning").
 * Add new ones here whenever someone finds a phrasing that confuses OffGrid.
 */
const TRAILS = [
  { id: 'walden-pond', name: 'Walden Pond Loop' },
  { id: 'noanet-peak', name: 'Noanet Woodlands: Noanet Peak' },
  { id: 'blue-hills-great-blue-hill', name: 'Blue Hills: Great Blue Hill & Skyline Trail' },
  { id: 'middlesex-fells-skyline', name: 'Middlesex Fells Skyline Trail' },
  { id: 'wachusett-summit', name: 'Mount Wachusett Summit Loop' },
];
const NOW = new Date(2026, 11, 1, 12);

type Want =
  | { type: 'discover'; near: string; difficulty?: string; maxMiles?: number; minMiles?: number }
  | { type: 'open'; trailId: string }
  | { type: 'search'; name: string }
  | { type: 'ask' };

function check(said: string, a: PlannerAction, want: Want) {
  const got: Record<string, unknown> = { said, type: a.type };
  if (a.type === 'discover') Object.assign(got, { near: a.near, ...(a.filter ?? {}) });
  if (a.type === 'open') got.trailId = a.trailId;
  if (a.type === 'search') got.name = a.name;
  expect(got).toMatchObject({ said, ...want });
}

const D = (near: string, f: { difficulty?: string; maxMiles?: number; minMiles?: number } = {}): Want => ({ type: 'discover', near, ...f });
const O = (trailId: string): Want => ({ type: 'open', trailId });
const S = (name: string): Want => ({ type: 'search', name });
const ASK: Want = { type: 'ask' };

const SINGLE: [string, Want][] = [
  // A place, said casually
  ["what's good around North Conway", D('North Conway, NH')],
  ['anything worth doing near Stowe this weekend', D('Stowe, VT')],
  ["we're heading up to the White Mountains Saturday, what do you got", D('White Mountains, NH')],
  ['got any ideas for the Berkshires', D('Berkshires, MA')],
  ["I'll be in Bar Harbor next week", D('Bar Harbor, ME')],
  ["staying in Lake Placid, what's nearby", D('Lake Placid, NY')],
  ['where should I go near Worcester', D('Worcester, MA')],
  ['take me somewhere in Western Mass', D('Western Massachusetts, MA')],
  ['Western Mass, something under 5 miles', D('Western Massachusetts, MA', { maxMiles: 5 })],
  ['North Conway', D('North Conway, NH')],
  ['Acadia this weekend', D('Acadia, ME')],
  ['uh I dunno, maybe Vermont?', D('Vermont, VT')],
  ['how about the Gunks', D('Shawangunks, NY')],
  ["I'm in Boston for the weekend, any good walks", D('Boston, MA')],
  ["let's get outside this weekend, somewhere with a view near Worcester", D('Worcester, MA')],
  ['Honestly I just want to get out of the city, maybe somewhere around Lincoln', D('Lincoln, MA')],
  ["My friend's visiting from out of town and we're near Portsmouth", D('Portsmouth, NH')],
  ['Is there anything decent by Northampton', D('Northampton, MA')],
  ['Can you find me a nice walk in Concord', D('Concord, MA')],
  ["I'm down for a long one in the Adirondacks", D('Adirondacks, NY')],
  ['Burlington Vermont, something with a view', D('Burlington, VT')],
  ["We'll be up in the Lakes Region this weekend", D('Lakes Region, NH')],
  ['somewhere in maine', D('Maine, ME')],
  ["I'm heading to new hampshire", D('New Hampshire, NH')],
  ['Franconia Notch tomorrow?', D('Franconia Notch, NH')],
  ['a hike in Hope Maine', D('Hope, ME')], // a real town that's also a word: fine when it's clearly the place
  ['near Union New Hampshire', D('Union, NH')],
  // A direction + a state or region: that part of it (Ironhide: BUG-037: "western Connecticut" was "Western, NY")
  ["let's find something in eastern Vermont", D('Eastern Vermont, VT')],
  ['hikes in Eastern Vermont', D('Eastern Vermont, VT')],
  ['trails in northern Massachusetts', D('Northern Massachusetts, MA')],
  ['anything in western Connecticut under 5 miles', D('Western Connecticut, CT', { maxMiles: 5 })],
  ['something in central Maine', D('Central Maine, ME')],
  ['hikes in east Vermont', D('East Vermont, VT')],
  ['eastern Vermont', D('Eastern Vermont, VT')],
  ['somewhere in southwest New Hampshire', D('Southwest New Hampshire, NH')],
  // With how hard / how long, in everyday words
  ['something chill near Concord New Hampshire', D('Concord, NH', { difficulty: 'easy' })],
  ['need a tough one in the Catskills', D('Catskills, NY', { difficulty: 'hard' })],
  ['my kids and I want something easy around Wellesley', D('Wellesley, MA', { difficulty: 'easy' })],
  ['any easy loops near Needham under 3 miles?', D('Needham, MA', { difficulty: 'easy', maxMiles: 3 })],
  ['I want a workout, something steep near North Conway', D('North Conway, NH', { difficulty: 'hard' })],
  ['Kinda want something short near Natick', D('Natick, MA')],
  ['Something easy in Cape Cod', D('Cape Cod, MA', { difficulty: 'easy' })],
  ['anything over 6 miles near Stowe', D('Stowe, VT', { minMiles: 6 })],
  ["let's find something in Western Massachusetts, medium difficulty that's less than twelve miles", D('Western Massachusetts, MA', { difficulty: 'moderate', maxMiles: 12 })],
  // A trail or mountain
  ['Walden on Sunday', O('walden-pond')],
  ["let's do the Fells loop tomorrow", O('middlesex-fells-skyline')],
  ['thinking Wachusett this weekend', O('wachusett-summit')],
  ['Blue Hills sounds good', O('blue-hills-great-blue-hill')],
  ['Noanet', O('noanet-peak')],
  ['Is Walden open on Sundays', O('walden-pond')],
  ["We loved Blue Hills last time, let's go back", O('blue-hills-great-blue-hill')],
  ['can we climb Mount Washington', S('Mount Washington')],
  ['Monadnock', S('Monadnock')],
  ['hike up Mt Greylock saturday', S('Mt Greylock')],
  ['I wanna do Rocky Ledges', S('Rocky Ledges')],
  ["Let's hit Monadnock on Saturday", S('Monadnock')],
  ['take me up Mount Mansfield', S('Mount Mansfield')],
  ['I wanna climb Katahdin', S('Katahdin')],
  // Not enough to go on: OffGrid asks (never searches for "Good morning")
  ['plan me a hike', ASK],
  ["I'm bored", ASK],
  ['hi', ASK],
  ['what can you do', ASK],
  ['Hope you can help me plan something', ASK],
  ['Union of what?', ASK],
  ['I have no idea where to go', ASK],
  ['thanks!', ASK],
  ['Good morning', ASK],
];

describe('Use case: casual, spoken requests', () => {
  it.each(SINGLE)('"%s"', (said, want) => check(said, respond(IDLE, said, TRAILS, NOW), want));
});

describe('Use case: talking back and forth', () => {
  const near = (name: string, difficulty: 'easy' | 'moderate' | 'hard', score: number) => ({
    name, lengthMeters: 4000, distanceFromCenterMeters: 3000, difficulty, difficultyScore: score, estimatedMinutes: 90, center: { lat: 42.3, lng: -71.3 },
  });
  const list = [near('Noanet Peak Trail', 'moderate', 1.2), near('Rosemary Lake Path', 'easy', 0.3), near('Town Forest Loop', 'easy', 0.6)];
  const choosing = showResults({ type: 'discover', near: 'Needham, MA', radiusMiles: 5, sort: 'closest', when: { date: null, when: null, season: null } }, list).state as PlannerState;

  it('answers a follow-up question with a place ("which trail?" → "somewhere in the Berkshires, nothing too hard")', () => {
    const first = respond(IDLE, 'plan a hike for Saturday', TRAILS, NOW);
    expect(first.type).toBe('ask');
    const next = respond((first as { state: PlannerState }).state, 'somewhere in the Berkshires, nothing too hard', TRAILS, NOW);
    expect(next).toMatchObject({ type: 'discover', near: 'Berkshires, MA', filter: { difficulty: 'moderate' }, when: { when: 'Saturday' } });
    const q = respond(IDLE, 'I want to go hiking', TRAILS, NOW) as { state: PlannerState };
    expect(respond(q.state, 'maybe Vermont', TRAILS, NOW)).toMatchObject({ type: 'discover', near: 'Vermont, VT' });
  });

  it.each([
    ['the second one', { type: 'pick', trail: { name: 'Rosemary Lake Path' } }],
    ['number 3', { type: 'pick', trail: { name: 'Town Forest Loop' } }],
    ['the Noanet one sounds good', { type: 'pick', trail: { name: 'Noanet Peak Trail' } }],
    ['which is the hardest', { type: 'show', state: { sort: 'hardest' } }],
    ['something shorter', { type: 'show', state: { sort: 'shortest' } }],
    ['too far, anything closer?', { type: 'show', state: { sort: 'closest' } }],
    ["actually let's look near Stowe instead", { type: 'discover', near: 'Stowe, VT' }],
  ])('with a list showing: "%s"', (said, want) => {
    expect(respond(choosing, said as string, TRAILS, NOW)).toMatchObject(want as object);
  });
});
