import { afterSearchNotFound, cleanName, IDLE, MAX_FOLLOW_UPS, parseDiscovery, parsePlace, pickBestTranscript, PlannerAction, PlannerState, respond } from '../../src/core';

/**
 * Use case: the hiker asks OffGrid to plan a trip, but the place is unclear or
 * not found. Instead of failing, OffGrid asks follow-up questions (which
 * trail? what town and state? another name?) and keeps what was already said.
 */
const TRAILS = [{ id: 'blue-hills-great-blue-hill', name: 'Blue Hills: Great Blue Hill & Skyline Trail' }];
const NOW = new Date(2026, 10, 25, 12); // Wednesday

function expectAsk(a: PlannerAction): { question: string; state: PlannerState } {
  if (a.type !== 'ask') throw new Error(`expected a question, got ${a.type}`);
  return a;
}
function expectSearch(a: PlannerAction) {
  if (a.type !== 'search') throw new Error(`expected a search, got ${a.type}`);
  return a;
}

describe('Use case: OffGrid asks follow-up questions when it doesn\'t know the place', () => {
  it('opens a known trail straight away, no questions', () => {
    expect(respond(IDLE, 'plan Blue Hills for Saturday', TRAILS, NOW)).toMatchObject({ type: 'open', trailId: 'blue-hills-great-blue-hill' });
  });

  it('asks which trail when none was named, and remembers "Saturday" for later', () => {
    const q = expectAsk(respond(IDLE, 'plan something nice for Saturday', TRAILS, NOW));
    expect(q.question).toMatch(/Which trail or park/);
    const next = respond(q.state, 'Blue Hills', TRAILS, NOW);
    expect(next).toMatchObject({ type: 'open', trailId: 'blue-hills-great-blue-hill' });
    expect(next.type === 'open' && next.when.when).toBe('Saturday');
  });

  it('takes a bare name as the answer to "which trail?"', () => {
    const q = expectAsk(respond(IDLE, 'plan a trip for me', TRAILS, NOW));
    expect(expectSearch(respond(q.state, 'Ponkapoag Pond Trail', TRAILS, NOW)).name).toBe('Ponkapoag Pond Trail');
  });

  it('when not found nearby, asks for the town and state, then searches there', () => {
    const search = expectSearch(respond(IDLE, 'plan a hike at Ponkapoag Pond on Sunday', TRAILS, NOW));
    expect(search.near).toBeNull();
    const q = expectAsk(afterSearchNotFound(search));
    expect(q.question).toMatch(/couldn't find "Ponkapoag Pond" near Wellesley, MA\. What town and state is it in\?/);
    const again = expectSearch(respond(q.state, "It's in Canton, Massachusetts", TRAILS, NOW));
    expect(again).toMatchObject({ name: 'Ponkapoag Pond', near: 'Canton, MA' });
    expect(again.when.when).toBe('Sunday');
  });

  it('then asks for another name or the park, and searches that in the same town', () => {
    const s1 = expectSearch(respond(IDLE, 'hike at Ponky Pond', TRAILS, NOW));
    const s2 = expectSearch(respond(expectAsk(afterSearchNotFound(s1)).state, 'Canton MA', TRAILS, NOW));
    const q = expectAsk(afterSearchNotFound(s2));
    expect(q.question).toMatch(/another name, or what park or reservation/);
    expect(expectSearch(respond(q.state, "it's called Ponkapoag Pond", TRAILS, NOW))).toMatchObject({ name: 'Ponkapoag Pond', near: 'Canton, MA' });
  });

  it(`gives up politely after ${MAX_FOLLOW_UPS} questions instead of looping`, () => {
    let state: PlannerState = IDLE;
    let last: PlannerAction = respond(state, 'plan something', TRAILS, NOW);
    let questions = 0;
    while (last.type === 'ask') {
      questions++;
      state = last.state;
      last = respond(state, '???', TRAILS, NOW);
    }
    expect(questions).toBeLessThanOrEqual(MAX_FOLLOW_UPS);
    expect(last.type).toBe('give_up');
  });

  it('re-asks for the town if the answer isn\'t a place', () => {
    const s = expectSearch(respond(IDLE, 'hike at Ponky Pond', TRAILS, NOW));
    const q = expectAsk(afterSearchNotFound(s));
    expect(expectAsk(respond(q.state, '12345', TRAILS, NOW)).question).toMatch(/Which town and state/);
  });

  it('understands the ways people say a town and state', () => {
    expect(parsePlace('Canton, Massachusetts')).toBe('Canton, MA');
    expect(parsePlace("it's in canton ma")).toBe('Canton, MA');
    expect(parsePlace('near North Conway, New Hampshire.')).toBe('North Conway, NH');
    expect(parsePlace('Milton')).toBe('Milton, MA'); // Massachusetts assumed
    expect(parsePlace('<script>')).toBe('Script, MA'); // only letters survive
    expect(parsePlace('42')).toBeNull();
    expect(cleanName("it's called Ponkapoag Pond.")).toBe('Ponkapoag Pond');
    expect(cleanName('!!')).toBeNull();
  });
});

describe('Use case: vague spoken requests get a follow-up, not a silent lookup (Ironhide: BUG-028)', () => {
  it('asks which trail for "go hiking" style requests, instead of searching OpenStreetMap for a trail called "go hiking"', () => {
    for (const said of [
      "I'd like to go hiking this Saturday",
      'I want to go hiking. Can you help me plan a trip?',
      'Can we go out for a hike somewhere tomorrow',
      "Let's go for a walk outside this weekend",
    ]) {
      const a = respond(IDLE, said, TRAILS, NOW);
      expect({ said, type: a.type }).toEqual({ said, type: 'ask' });
    }
    expect(expectAsk(respond(IDLE, "I'd like to go hiking this Saturday", TRAILS, NOW)).state).toMatchObject({ when: { when: 'Saturday' } });
  });

  it('treats "a hike near <town>" as a request for places near that town', () => {
    expect(respond(IDLE, 'I want to go on a hike near Boston this weekend', TRAILS, NOW)).toMatchObject({ type: 'discover', near: 'Boston, MA' });
  });

  it('still finds real names after "go hiking at …", and known trails "near" a town still open', () => {
    expect(expectSearch(respond(IDLE, "Let's go hiking at Rocky Ledges on Sunday", TRAILS, NOW)).name).toBe('Rocky Ledges');
    expect(respond(IDLE, 'hike Blue Hills near Milton on Saturday', TRAILS, NOW)).toMatchObject({ type: 'open' });
  });
});

describe('Use case: naming a new place, even while a list is showing (Ironhide: BUG-033)', () => {
  const near = (name: string) => ({ name, lengthMeters: 5000, distanceFromCenterMeters: 9000, difficulty: 'hard' as const, difficultyScore: 2, estimatedMinutes: 160, center: { lat: 42.4, lng: -71.8 } });
  const LIST = [near('Mount Wachusett Summit Loop'), near('Walden Pond Loop'), near('Blue Hills: Great Blue Hill & Skyline Trail')];
  const choosing: PlannerState = { step: 'choosing', near: 'Wellesley, MA', radiusMiles: 40, sort: 'closest', results: LIST, when: { date: null, when: null, season: null } };

  it('"Mount Washington" is looked up, not swapped for a listed trail that shares "Mount"', () => {
    expect(expectSearch(respond(choosing, 'Mount Washington', TRAILS, NOW)).name).toBe('Mount Washington');
    expect(expectSearch(respond(choosing, 'Washington Loop Trail', TRAILS, NOW)).name).toBe('Washington Loop Trail');
  });

  it('a bare name typed into an empty planner is looked up too, not met with "which trail?"', () => {
    expect(expectSearch(respond(IDLE, 'Mount Washington', TRAILS, NOW)).name).toBe('Mount Washington');
    expect(expectSearch(respond(IDLE, 'Rocky Ledges', TRAILS, NOW)).name).toBe('Rocky Ledges');
  });

  it('still picks from the list by its distinctive name, number or "the second one"', () => {
    expect(respond(choosing, 'Wachusett', TRAILS, NOW)).toMatchObject({ type: 'pick', trail: { name: 'Mount Wachusett Summit Loop' } });
    expect(respond(choosing, 'the Walden one', TRAILS, NOW)).toMatchObject({ type: 'pick', trail: { name: 'Walden Pond Loop' } });
    expect(respond(choosing, 'number 3', TRAILS, NOW)).toMatchObject({ type: 'pick', trail: { name: 'Blue Hills: Great Blue Hill & Skyline Trail' } });
  });
});

describe('Use case: a trail name and a known town in one sentence', () => {
  it('searches for that trail near that town', () => {
    expect(respond(IDLE, 'hike Rocky Ledges in Wellesley on Saturday', TRAILS, NOW)).toMatchObject({ type: 'search', name: 'Rocky Ledges', near: 'Wellesley, MA' });
  });
  it('and "hikes in the White Mountains" is a request for trails there', () => {
    expect(respond(IDLE, 'hikes in the White Mountains this weekend', TRAILS, NOW)).toMatchObject({ type: 'discover', near: 'White Mountains, NH', radiusMiles: 25 });
  });
});

describe('Use case: "let\'s find something in Western Massachusetts, medium, less than 12 miles" (Ironhide: BUG-036)', () => {
  it('is a nearby search with filters, even without the word "hike" or "trail"', () => {
    for (const said of [
      "let's find something in Western Massachusetts, medium difficulty that's less than 12 miles",
      "Let's find something in western mass medium difficulty that's less than 12 miles",
      "let's find something in Western Massachusetts medium difficulty that's less than 12 mi",
    ]) {
      expect({ said, ...respond(IDLE, said, TRAILS, NOW) }).toMatchObject({
        said,
        type: 'discover',
        near: 'Western Massachusetts, MA',
        filter: { difficulty: 'moderate', maxMiles: 12 },
      });
    }
    expect(respond(IDLE, "let's find something in the Berkshires", TRAILS, NOW)).toMatchObject({ type: 'discover', near: 'Berkshires, MA' });
    expect(respond(IDLE, 'anything good near Stowe under five miles', TRAILS, NOW)).toMatchObject({ type: 'discover', near: 'Stowe, VT', filter: { maxMiles: 5 } });
  });

  it('still treats a named trail as that trail', () => {
    expect(respond(IDLE, 'plan Blue Hills for Saturday', TRAILS, NOW)).toMatchObject({ type: 'open' });
    expect(expectSearch(respond(IDLE, "Let's go hiking at Rocky Ledges on Sunday", TRAILS, NOW)).name).toBe('Rocky Ledges');
  });
});

describe('Use case: speech-to-text alternatives and spoken numbers', () => {
  it('understands numbers said as words', () => {
    expect(respond(IDLE, 'medium trails near Worcester less than twelve miles', TRAILS, NOW)).toMatchObject({ filter: { difficulty: 'moderate', maxMiles: 12 } });
    expect(respond(IDLE, 'hikes within twenty miles of Worcester', TRAILS, NOW)).toMatchObject({ near: 'Worcester, MA', radiusMiles: 20 });
    expect(respond(IDLE, 'easy hikes near Concord under three and a half miles', TRAILS, NOW)).toMatchObject({ filter: { maxMiles: 3.5 } });
  });

  it("picks the speech engine's guess that makes sense (a real place or trail), not just the first", () => {
    expect(pickBestTranscript(["let's find something in waste and mass", "let's find something in western mass"], TRAILS)).toBe("let's find something in western mass");
    expect(pickBestTranscript(['plan blew hills for saturday', 'plan Blue Hills for Saturday'], TRAILS)).toBe('plan Blue Hills for Saturday');
    expect(pickBestTranscript(['hello there'], TRAILS)).toBe('hello there');
  });
});

describe('Use case: "I want to hike Hemlock Gorge near Babson College this Saturday" (Ironhide: BUG-045)', () => {
  it('plans that trail, searched near that place, not "trails near Hemlock, NY" (Ironhide: BUG-045)', () => {
    const a = respond(IDLE, 'I want to hike Hemlock Gorge near Babson College this Saturday', TRAILS, NOW);
    expect(a).toMatchObject({ type: 'search', name: 'Hemlock Gorge' });
    expect((a as { near?: string }).near).toMatch(/Babson College/);
  });
  it('an unknown "near" place is not swapped for a town named elsewhere in the sentence (Ironhide: BUG-045)', () => {
    expect(parseDiscovery('I want to hike Hemlock Gorge near Babson College')?.near ?? '').toMatch(/^Babson College/);
  });
  it('"…near Babson College in April": the month is the when, not part of the place (Ironhide: BUG-045)', () => {
    const a = respond(IDLE, 'I want to hike Hemlock Gorge near Babson College in April', TRAILS, NOW) as { type: string; name?: string; near?: string; when?: { season?: string } };
    expect(a).toMatchObject({ type: 'search', name: 'Hemlock Gorge' });
    expect(a.near).toMatch(/^Babson College/);
    expect(a.near).not.toMatch(/April/i);
    expect(a.when?.season).toBe('spring');
  });
  it('still treats plain requests near a place as a search for trails there', () => {
    expect(respond(IDLE, 'Hiking places near Babson College', TRAILS, NOW)).toMatchObject({ type: 'discover' });
    expect(respond(IDLE, 'Something easy near Wellesley', TRAILS, NOW)).toMatchObject({ type: 'discover', near: 'Wellesley, MA' });
    expect(respond(IDLE, 'A medium hike under 5 miles near Worcester', TRAILS, NOW)).toMatchObject({ type: 'discover', near: 'Worcester, MA' });
    expect(respond(IDLE, 'Find me a hike near Boston', TRAILS, NOW)).toMatchObject({ type: 'discover' });
  });
});
