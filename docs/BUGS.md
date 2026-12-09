# OffGrid Bug Log

A running record of bugs found and how they were fixed, kept separate from
`docs/roadmap.md` (which tracks *unbuilt* features, not defects in what
exists). Add an entry here any time a bug is found, whether by running the
test suite or by code review. BUG-001 to BUG-003 were found by hand-review
before the suite had ever run; from BUG-004 on, every bug was reproduced by
an actual failing request or test before it was fixed.

## Ironhide protocol

Every bug here has a regression test that fails if the bug comes back.
Find a bug's test with `grep -rn "BUG-NNN" backend/test mobile/test`. Adding
a bug? Add its test, tag it `(Ironhide: BUG-NNN)`, and add a row below.

| Bug | Guarding test |
| --- | --- |
| BUG-001 | `mobile/test/integration/planAndNavigateOffline.test.ts` (reached_waypoint fires once) |
| BUG-002 | `backend/test/integration/inputValidation.test.ts` (8MB image gets a 400, not 413) |
| BUG-003 | All photo-upload tests use real images from `backend/test/helpers/images.ts`; fake "magic bytes + junk" is asserted rejected in `securityHardening.test.ts` |
| BUG-004 | `securityHardening.test.ts` (large payload doesn't 500), `inputValidation.test.ts` |
| BUG-005 – BUG-010, BUG-014, BUG-015 | `backend/test/integration/securityHardening.test.ts` |
| BUG-011 – BUG-013 | `mobile/test/integration/untrustedInput.test.ts` |
| BUG-016 | `securityHardening.test.ts` ("internal failures are reported honestly"), shown to fail with the bug reintroduced |
| BUG-017 | `hazardReporting.test.ts` ("ships an expiresAt that matches when it actually stops being shared"), shown to fail with the bug reintroduced |
| BUG-018 | `scripts/changes.test.mjs` ("ignores build caches like app/.expo"), shown to fail with the bug reintroduced |
| BUG-019 | `scripts/changes.test.mjs` ("reports nothing changed right after a release snapshot"), shown to fail with the bug reintroduced |
| BUG-020 | `hazardReporting.test.ts` ("keeps the reported severity when the reporter later says not there"), shown to fail with the bug reintroduced |
| BUG-021 | `blueHills.test.ts` ("ships real thumbnails, smaller than the full photo"), shown to fail on the buggy data |
| BUG-022 | `scripts/appBuildConfig.test.mjs` (bundler config stays narrow), shown to fail on the old config; plus CI now builds the web app |
| BUG-023 | `mobile/test/integration/appSupport.test.ts` ("adds a second dictation to the first"), shown to fail with the bug reintroduced |
| BUG-024 | `mobile/test/integration/appSupport.test.ts` ("installs only once"), shown to fail with the bug reintroduced |
| BUG-025 | `appSupport.test.ts` ("failures say what actually went wrong") and `nearbyTrails.test.ts` ("when OpenStreetMap is busy"), both shown to fail with the bug reintroduced |
| BUG-026 | `mobile/test/integration/hikeTracking.test.ts` ("…ending ON the trail"), shown to fail before the fix (target was 36 m from the trail) |
| BUG-027 | `mobile/test/integration/hikeTracking.test.ts` ("check the saved forecast", different-day case), shown to fail before the fix |
| BUG-028 | `mobile/test/integration/tripPlannerDialog.test.ts` ("vague spoken requests get a follow-up"), shown to fail before the fix |
| BUG-029 | `mobile/test/integration/appSupport.test.ts` ("pressing Plan it while the mic is still finishing"), plus a browser check with a late-result microphone stand-in |
| BUG-030 | `mobile/test/integration/appSupport.test.ts` ("only real photos count as saved"), plus a browser check with rate-limited photo downloads |
| BUG-031 | `backend/test/integration/overpassTimeouts.test.ts` ("waits longer than the query's own server-side time limit"), shown to fail with the old 15 s limit; plus hedging and cache tests |
| BUG-032 | `backend/test/integration/nearbyTrails.test.ts` ("doesn't list street sidewalks"), shown to fail before the fix |
| BUG-033 | `mobile/test/integration/tripPlannerDialog.test.ts` ("naming a new place, even while a list is showing"), shown to fail before the fix |
| BUG-034 | `mobile/test/integration/trailDiscovery.test.ts` ("understands the place even with 'the … area'"), shown to fail before the fix |
| BUG-035 | `mobile/test/integration/trailDiscovery.test.ts` ("understands regions and whole states"), shown to fail before the fix (got "Western, NY") |
| BUG-036 | `mobile/test/integration/tripPlannerDialog.test.ts` ("let's find something in Western Massachusetts…"), shown to fail before the fix |
| BUG-037 | `mobile/test/integration/casualConversation.test.ts` ("a direction + a state or region" cases), shown to fail before the fix (got "Western, NY", and trail searches for "Eastern Vermont") |
| BUG-038 | `mobile/test/integration/trailDiscovery.test.ts` ("limits in the request are obeyed") and `backend/test/integration/nearbyTrails.test.ts` ("applies the limits before trimming the list"), shown to fail before the fix |
| BUG-039 | `backend/test/integration/seasonalPhotos.test.ts` ("leaves out photos that are not of the trail…"), shown to fail before the fix |
| BUG-040 | `mobile/test/integration/appSupport.test.ts` ("a stalled photo never stops save for offline", "a slow search ends with a clear message"), shown to fail before the fix |
| BUG-041 | `backend/test/integration/seasonalPhotos.test.ts` ("checks what a photo shows, not just its name…"), shown to fail before the fix |
| BUG-042 | `mobile/test/integration/appStatusBar.test.ts` ("uses a dark status bar everywhere…"), shown to fail before the fix |
| BUG-043 | `mobile/test/integration/whereAmI.test.ts` ("is not confident about a weak match"), shown to fail before the fix |
| BUG-044 | Manual check (no automated test: the hike screen lives in `app/`, which has no test runner): Playwright run of start → cancel, cancel from the planning banner, and start a second trail while one runs, 2026-12-09 |
| BUG-045 | `mobile/test/integration/tripPlannerDialog.test.ts` ("Hemlock Gorge near Babson College" cases), shown to fail before the fix |
| BUG-046 | `backend/test/integration/trailImport.test.ts` ("search near a small place like a college campus"), shown to fail before the fix |
| BUG-047 | `backend/test/integration/featuredTrails.test.ts` ("finds Hemlock Gorge near Babson College even with the place lookup and trail search down"), shown to fail before the fix (502) |
| BUG-048 | `mobile/test/integration/babsonDemo.test.ts` (16 Babson prompts + limits case) and `backend/test/integration/featuredTrails.test.ts` ("always returns Hemlock Gorge first near Babson College"), shown to fail before the fix |

## Review log

| Date | Scope | Outcome |
| --- | --- | --- |
| 2026-11-16 | V1: shared types, backend (trail search/package/contributions), mobile core (navigator, matcher, sync queue) + their integration tests | Found and fixed BUG-001 |
| 2026-11-18 | V2: landmarkPhotoService + trailService refactor to mutable stores, contribution promotion pipeline, trail version/update-check flow, hazard reporting MVP, OfflineUploadQueue extraction, and all new integration tests | No new bugs found; traced type-narrowing, Express route ordering, module-isolation-per-test-file assumptions, and the promotion/corroboration math by hand |
| 2026-11-18 (later) | Input validation/sanitization layer: shared validators, backend image validation, request validation wired into contribution/hazard routes, volume caps, JSON error handling, mobile pre-validation | Found and fixed BUG-002 and BUG-003 while writing tests for the new validation, before ever running them |
| 2026-11-18 (first real run) | First ever `npm install` / `npm test` / `tsc`, then a security review of every trust boundary (backend routes, image handling, mobile queue/client/storage) | Install and typecheck clean; 54/55 tests passed. The failure was BUG-004. Review found BUG-005 to BUG-016, each reproduced with a request or test against the original code before fixing. Real image sanitization (decode + re-encode with sharp) added; see `docs/SECURITY.md` |

## Open

_None currently._

## Fixed

### BUG-048 — some "near Babson College" prompts didn't offer Hemlock Gorge first

- **Found:** 2026-12-09, demo day. The demo needs any Babson prompt to offer Hemlock Gorge.
- **Cause:** limits dropped it ("hard hike", "under 2 miles": Hemlock is an easy 3-mile loop), sorts other than nearest-first moved it down, and Noanet Peak can rank above it as the other built-in trail.
- **Fix:** `pinnedTrailFor()` in `packages/shared/src/places/index.ts` pins `hemlock-gorge` to Babson College. `/trails/nearby` always returns it first for that place, and the planner's `showResults` lists it first. When it breaks the asked-for limits, the reply says so ("doesn't fit those limits, but it's OffGrid's pick near Babson College") and the rest are still filtered.
- **Guarded by:** `babsonDemo.test.ts`, `featuredTrails.test.ts` (BUG-048 cases).

### BUG-047 — "hiking near Babson College" errored when the place lookup was rate-limited

- **Found:** 2026-12-09, demo day. The prompt gave an error instead of results.
- **Cause:** Babson College wasn't a known place, so every search first asked Nominatim where it is. Nominatim was rate-limiting (HTTP 429/629), and `/trails/nearby` returns 502 when the lookup fails, before it ever reaches the built-in trails.
- **Fix:** Babson College (aliases "Babson", "Babson Park") is now a known area in `packages/shared/src/places/northeast.json` (and in `scripts/buildPlaces.mjs`, so a rebuild keeps it). No lookup is needed, and Hemlock Gorge comes back even if the trail search is down too.
- **Guarded by:** `featuredTrails.test.ts` (BUG-047 case).

### BUG-046 — "near Babson College" searched too small an area to find Hemlock Gorge

- **Severity:** High for the demo (found while preparing it).
- **Where:** `areaFromGeocode` in `backend/src/services/osmImportService.ts`.
- **What happened:** a "near" search covered the place's outline plus ~3 km.
  A town is big enough; a college campus (about 1 km across) left Hemlock
  Gorge, 3.4 km from Babson, outside the area, so the import said "not found"
  (while "near Wellesley" found it).
- **Fix:** at least ~5 miles around any place (`MIN_HALF_SPAN`), still capped.
- **Guarded by:** `trailImport.test.ts` (BUG-046 case).

### BUG-045 — "Hemlock Gorge near Babson College" searched trails near Hemlock, NY

- **Severity:** High for the demo (found while preparing it).
- **Where:** `parseDiscovery` (`trailDiscovery.ts`) and `respond` (`tripPlannerDialog.ts`).
- **What happened:** Babson College isn't in OffGrid's list of known places, so
  the parser looked for a known town anywhere in the sentence and found
  "Hemlock" (Hemlock, NY), then listed trails there. Even with the place
  right, "trail name near place" was treated as "list everything near place".
  "…in April" was also read as part of the place ("Babson College In April").
- **Fix:** a place named after "near" is never swapped for a town found
  elsewhere; a trail name + "near" + place plans that trail near that place;
  "in <month/season>" ends a place name.
- **Guarded by:** `tripPlannerDialog.test.ts` (BUG-045 cases).

### BUG-044 — a started hike couldn't be cancelled, and blocked starting any other trail

- **Severity:** Medium (found while preparing the demo).
- **Where:** `app/App.tsx` (trail page, planning banner), `app/hike.tsx` (HikePanel).
- **What happened:** once a hike (real or simulated) started, the only way out
  was "End hike", which shows a summary; the planning screen's "Hike in
  progress" banner only offered "Return to hike". Worse, the Start buttons
  were hidden on *every* trail while a hike existed, so after "Plan a
  different hike" the new trail couldn't be started at all.
- **Fix:** "Cancel hike" on the hike panel (second tap confirms; no summary,
  the download stays) and on the planning banner; another trail's page shows
  its Start buttons with "Starting here ends it."
- **Guarded by:** manual check only. The logic is UI wiring in `app/`, which
  has no test runner (the hike maths in `HikeTracker` is tested in mobile
  core). Re-check by hand: Simulate hike → Cancel hike twice; Simulate →
  Plan a different hike → Cancel hike on the banner; Simulate on one trail,
  open another, Start.

### BUG-043 — "Where am I?" confidently wrong (a cabin photo called "94%, high")

- **Severity:** High for trust (found while preparing the photo demo at Walden).
- **Where:** `rankPlaces` in `mobile/src/core/imageFingerprint.ts`.
- **What happened:** confidence only measured how far the best place was ahead
  of the others; a match counted as soon as it beat 0.5 similarity. Measured on
  Walden's real reference photos, photos of *different* places score up to
  0.66 with this fingerprint, so an unrelated photo (Thoreau's cabin, which has
  no reference photo) scored 0.59 against the Visitor Center beach and was
  shown as "94% confidence (high)".
- **Fix:** the "can't tell" baseline is 0.7, just above what unrelated photos
  reach. Weak matches now say "Not sure yet" (and offer "Teach it"). Checked
  against Walden: 13/13 cropped, brightened re-shots of the reference photos
  are still right and high.
- **Guarded by:** `whereAmI.test.ts` (BUG-043 cases).

### BUG-042 — unreadable phone status bar on the landing page

- **Severity:** Low (native phones only; the web demo ignores it).
- **Where:** `app/App.tsx`, landing page.
- **What happened:** the landing page kept `StatusBar style="light"` from the
  old dark-green design, so after the switch to Lexi's cream background the
  phone's clock and battery icons were white on cream.
- **Fix:** dark status bar, like every other screen.
- **Guarded by:** `appStatusBar.test.ts` (reads `App.tsx`; the app has no test
  runner of its own).

### BUG-041 — an otter in a zoo (and a dog, lichen, an aerial view) shown as trail photos

- **Severity:** Medium for the demo (found in the pre-demo check).
- **Where:** `backend/src/services/trailPhotoService.ts`; featured data.
- **What happened:** photos were judged by their titles only, and many titles
  say nothing ("2010-10-23 Blue Hills 34" is an otter at the Trailside Museum
  zoo; "Sheepfold 4" is a dog).
- **Fix:** photo searches also fetch each photo's Wikimedia categories
  (Flickr: tags), and `notATrailView` drops animals, insects, dogs, plant and
  fungus close-ups (species names), indoor shots, people and aerial views.
  The built-in photos were checked with the same rule and seven excluded.
- **Limit:** a photo with no useful categories or title is still judged by its
  title; there's no image recognition.
- **Guarded by:** `seasonalPhotos.test.ts` ("checks what a photo shows…").

### BUG-040 — a stalled photo or server request could hang the app

- **Severity:** High for the demo (found in the pre-demo check, by reading the code).
- **Where:** `fetchImage` (mobile core) and `api()` in `app/App.tsx`.
- **What happened:** nothing had a time limit. One photo download that never
  finished kept "save for offline" waiting forever, so the "Ready to hike"
  card never appeared; a hung server request left the planner waiting.
- **Fix:** photos give up after 15 s (the others still save, and the card says
  how many were saved); server requests after 90 s, with "That took too long…
  pick one of the well-known trails below".
- **Guarded by:** `appSupport.test.ts` (BUG-040 cases).

### BUG-039 — trail photos included a house interior, a doll, a spider and someone eating cereal

- **Severity:** Medium (found while preparing the class demo: Noanet's list photo was a bedroom).
- **Where:** `NOT_A_LANDSCAPE` in `backend/src/services/trailPhotoService.ts`; featured data.
- **What happened:** photo search keeps any freely licensed Commons photo
  taken near the trail, so indoor shots of a nearby historic house, a doll,
  a family photo and iNaturalist-style species close-ups ("Zygoballus nervosus
  26414126") showed up as "photos of the trail".
- **Fix:** the title filter also drops interiors, dolls, people eating and
  "Genus species 12345678" close-ups; featured trails are cleaned with the
  same filter when loaded (plus two hand-excluded photos), and each gets a
  hand-picked list photo.
- **Guarded by:** `seasonalPhotos.test.ts` ("leaves out photos that are not of the trail…").

### BUG-038 — "between 7 and 10 miles" returned 14–20 mile hikes

- **Severity:** High (reported by the project lead: "we should abide by the limits set within the search").
- **Where:** `parseFilter` / `applyFilter` / `showResults` (mobile core) and `findNearbyTrails` (backend).
- **What happened:** ranges weren't understood, so no length limit applied;
  when nothing matched a limit, everything was listed anyway; park results
  skipped limits; and the server cut its list to the 25 longest trails
  before any limit, so trails that fitted could be crowded out.
- **Fix:** ranges ("between 7 and 10", "7 to 10", "7-10", spoken numbers);
  one shared check `withinLimits` with a small buffer (10% or half a mile,
  whichever is more) used by the app and server; limits applied on the
  server before trimming; parks obey limits by their size estimate; when
  nothing fits, OffGrid says so and lists nothing unless asked "show all".

### BUG-037 — "western Connecticut" became the town of Western, NY; "eastern Vermont" wasn't understood

- **Severity:** Medium (reported by the project lead: "not understanding things like Eastern Vermont").
- **Where:** `resolvePlace` in `packages/shared/src/places/index.ts`.
- **What happened:** only named regions ("Western New York") were known.
  "western Connecticut" fell through to the town of Western, NY; "hikes in
  Eastern Vermont" was searched as a trail name; "eastern Vermont" became
  all of Vermont.
- **Fix:** any direction (north/south/east/west, the in-betweens, central)
  plus a state or region is that part of it: centred half its radius in
  that direction, with a smaller radius, and treated as a vague region.
  Checked before the state is split off, so a same-named town can't win.

### BUG-036 — "let's find something in Western Massachusetts, medium, less than 12 miles" asked "what's the park called?"

- **Severity:** High for the demo (reported by the project lead).
- **Where:** `parseDiscovery` in `mobile/src/core/trailDiscovery.ts`.
- **What happened:** a nearby search needed a hiking word ("hike",
  "trail"); "something" didn't count, so the sentence became a search for a
  park called "Western Massachusetts". And in "western mass medium
  difficulty that's less…" the words after the place were glued onto it.
- **Fix:** a known place plus a request word ("find", "something",
  "anything") or a filter is enough; the place is the longest run of words
  that is a known town or area (exact names only, so "waste" isn't Waite, ME).
  Also: numbers said as words ("twelve miles"), and the speech engine's
  other guesses are used when its first one names nothing OffGrid knows.

### BUG-035 — "trails in Western New York" measured distances from the town of Western, NY

- **Severity:** Medium (reported by the project lead: distances "from Western New York, which is a town").
- **Where:** `resolvePlace` in `packages/shared/src/places/index.ts`.
- **What happened:** the state was split off first ("Western" + "New York"),
  and there is a real town called Western (Oneida County), so the search was
  centred on it and distances were from there.
- **Fix:** whole phrases are matched against regions first. Regions and whole
  states are now known areas, marked vague: results show each trail's town
  instead of a distance, and sort longest-first unless asked otherwise.

### BUG-034 — "near the Worcester area" searched for a town called "The Worcester Area"

- **Severity:** Medium (reported by the project lead: "couldn't find where Worcester, Massachusetts is").
- **Where:** `parsePlace` / `parseDiscovery` in `mobile/src/core/`.
- **What happened:** "the" and "area" stayed in the place name, and words
  after it ("Concord under 3 miles") became part of the town.
- **Fix:** strip "the … area/region", end the place at length/limit words;
  "the … area" also widens the radius to 10 miles.

### BUG-033 — typing "Mount Washington" opened a different trail

- **Severity:** Medium (reported by the project lead: it "pulled up Walden Pond").
- **Where:** `parseChoice` in `mobile/src/core/trailDiscovery.ts`; the planner's idle step.
- **What happened:** with a results list showing, any shared word ("Mount",
  "Loop") picked a listed trail; a bare name typed on its own got "Which trail?".
- **Fix:** picking by name needs every distinctive word said to be in the
  trail's name; a short bare name is looked up. Places outside the Wellesley
  area are now found too (see CHANGELOG: mountains anywhere in the US).

### BUG-032 — street sidewalks were listed as "hiking places"

- **Severity:** Low (embarrassing in a live demo).
- **Where:** `trailsFromOverpass` (nearby search) and `trailFromOverpass` (import).
- **What happened:** the first real live nearby search (Needham) listed
  "Highland Avenue" and "Needham Street": sidewalks mapped as named footpaths.
- **Fix:** `isSidewalk` skips footway=sidewalk and footpaths/cycleways named
  like streets; the queries also exclude sidewalks. Trails called "… Road"
  (fire roads, tracks) are kept.

### BUG-031 — every OpenStreetMap trail search "timed out" on busy days

- **Severity:** High for the demo (reported by the project lead: all three
  servers "timed out" in the terminal).
- **Where:** `makeOverpassFetcher` in `backend/src/services/osmImportService.ts`.
- **What happened:** OffGrid waited 15 s per server, but its own query allows
  the server 25 s ([timeout:25]); busy public servers often take 15–30 s, so
  OffGrid gave up on each just before it answered, one after another (~45 s
  of waiting for nothing).
- **Fix:** wait 30 s; if a server hasn't answered in 4 s also ask the next
  mirror and use the first answer (a failure hands over immediately);
  remember answers for 30 minutes. `npm run osm:check` shows whether this
  network can reach the servers and how fast they are right now.

### BUG-030 — error pages were counted as "photos saved on this device"

- **Severity:** Medium (the "ready to hike" check could be wrong).
- **Where:** `toDataUri` in `app/App.tsx`.
- **What happened:** photo downloads weren't checked, so a Wikimedia "too many
  requests" page (HTTP 429) or a blocked request was saved as a photo. The
  checklist said "16 of 16 reference photos saved" while the previews were blank.
- **Fix:** `fetchImage` (`mobile/src/core/appSupport.ts`) only accepts a
  successful, non-empty image; failures now show "Almost ready" with Retry.
- **How it was caught:** browser screenshot during the BUG-028/029 work.

### BUG-029 — the mic could refill the box after "Plan it", so the request looked ignored

- **Severity:** Medium (reported by the project lead: "it took what I spoke and didn't act on it").
- **Where:** `listen()` in `app/App.tsx`.
- **What happened:** browsers deliver the final transcript a moment after you
  stop talking. Pressing **Plan it** in that moment sent the request and
  cleared the box, then the late result put the words back, and with the
  reply landing elsewhere on the page it looked like nothing happened.
- **Fix:** a `Dictation` session (`appSupport.ts`) that ignores results after
  the request is sent; the mic is stopped on submit; progress ("Looking up…")
  and any failure are now answered in the conversation, and it always replies.

### BUG-028 — vague spoken requests were looked up as trail names ("go hiking")

- **Severity:** Medium (reported by the project lead).
- **Where:** `extractName` in `mobile/src/core/tripRequest.ts`; `parseDiscovery` in `trailDiscovery.ts`.
- **What happened:** "I'd like to go hiking this Saturday" became an
  OpenStreetMap search for a trail called "go hiking", and "a hike near
  Boston" a search for "go": slow, usually not found, and no follow-up question.
- **Fix:** names made only of activity words are ignored (so OffGrid asks
  which trail), and "near <town>" starts a nearby search.

### BUG-027 — sunset warning fired for a hike on a different day than the forecast

- **Severity:** Low (a false warning, mostly in demos).
- **Where:** `describeWeather()` in `mobile/src/core/hikeTracker.ts` (new, unreleased).
- **What happened:** it compared only clock times, so a simulated walk at
  10 PM on Monday was warned about Saturday's 4:12 PM sunset.
- **Fix:** warn only when the expected finish is on the forecast's own date.
- **How it was caught:** browser test with the real Open-Meteo forecast, before commit.

### BUG-026 — "the way back" led to a spot still off the trail

- **Severity:** Medium (the off-route guidance is a safety feature).
- **Where:** `HikeTracker.wayBack()` in `mobile/src/core/hikeTracker.ts` (new, unreleased).
- **What happened:** the way back ended at the last track point counted as
  "on the trail", but that only means within 50 m of it. In the browser test
  the app said "You're 53 m off the trail. Head north, about 18 m…", which
  would have left the hiker ~35 m from the trail.
- **Fix:** retrace the track to where you were last near the trail, then add
  the step onto the nearest point of the trail itself.
- **How it was caught:** browser test of the simulated hike, before commit.
- **Guarded by:** `hikeTracking.test.ts`, which now checks the target is
  within 2 m of the trail. Shown failing (36 m) before the fix.

### BUG-025 — every planner failure said "I can't reach OpenStreetMap", which looked like being stuck offline

- **Severity:** Medium (confusing during the demo; hid the real cause).
- **Where:** the planner's error handling in `app/App.tsx`; the single
  Overpass server in `backend/src/services/osmImportService.ts`.
- **What happened:** OpenStreetMap's free server being busy (HTTP 429/504),
  the OffGrid server not running, and OffGrid's own rate limit all showed
  the same message with no reason, which the project lead reasonably read as
  "it's in offline mode". There was also only one Overpass server, so one
  busy server meant failure.
- **Fix:** Try the main Overpass server then two mirrors; return and log
  which failed and why; the app gives distinct messages (OpenStreetMap busy
  with the reason, server not running, too many requests, offline button on).
- **How it was caught:** The project lead using the planner.

### BUG-024 — the offline guard could wrap itself twice on a live reload

- **Severity:** Low (development only: live reload on phones, not `npm run preview`).
- **Where:** the fetch guard in `app/App.tsx` (now `installNetworkGuard` in
  `mobile/src/core/appSupport.ts`).
- **What happened:** On a live reload the app's code runs again and wrapped
  the already-wrapped `fetch`; the old layer kept its own offline flag, so
  the app could stay "offline" with the button showing online.
- **Fix:** The guard installs once per page and offline only changes via the button.
- **How it was caught:** Reviewing the offline toggle after BUG-025's report.

### BUG-023 — speaking again replaced what you'd already said

- **Severity:** Low/Medium.
- **Where:** 🎤 Speak in `app/App.tsx`.
- **What happened:** Each dictation session overwrote the text box, so
  pausing mid-sentence and speaking again lost the first half.
- **Fix:** New dictation is appended (`joinDictation`), without doubling
  words some speech engines repeat.
- **How it was caught:** Reported by the project lead.

### BUG-022 — `npm run build:web` stopped silently on Windows ("Starting Metro Bundler", then nothing)

- **Severity:** High for the demo (no web build, so `npm run preview` couldn't run).
- **Where:** `app/metro.config.js`.
- **What happened:** To let the app use shared code from `mobile/`, the
  bundler config watched the whole repo-root `node_modules` and relied on
  npm's workspace links (junctions on Windows) to reach `@offgrid/shared`
  and `jpeg-js`. On the project lead's Windows machine, `expo export` exited
  with no output right after "Starting Metro Bundler". A fresh clone built
  fine on Linux, so this is Windows-specific.
- **Fix:** Watch only `mobile/src` and `packages/shared`; map
  `@offgrid/shared` straight to its folder; resolve every package from
  `app/node_modules` only (the app now has its own `jpeg-js`). Verified the
  app builds and works with the repo-root `node_modules` removed entirely.
- **Not yet confirmed on Windows:** the exact Windows error was never shown
  (Expo hid it). If it still fails, run it with `EXPO_DEBUG=1` (see
  `HANDOFF.md`) and log what it prints here.
- **How it was caught:** The project lead's first build after pulling.

### BUG-021 — Blue Hills "thumbnails" were full-size photos

- **Severity:** Low/Medium (slow offline downloads and photo matching on phones).
- **Where:** `thumbnailFor()` in `backend/scripts/buildBlueHills.ts`.
- **What happened:** The builder assumed Wikimedia returns 1024px images and
  swapped "1024px" for a smaller size. Wikimedia actually returned 1280px (or
  the original file when small), so nothing was swapped and every thumbnail
  was the full image.
- **Fix:** Swap whatever size is in the URL for a standard 500px size, and
  build the thumbnail URL for small originals. Data regenerated.
- **How it was caught:** Preparing the offline photo-matching test: the test
  photo turned out to be byte-identical to the saved "thumbnail".

### BUG-020 — a hazard's severity was silently downgraded to "minor"

- **Severity:** Medium (a "severe" washout shown to hikers as "minor").
- **Where:** `incidentSeverity()` in `backend/src/services/hazardService.ts`.
- **What happened:** Severity was tallied from each hiker's *current* vote.
  Each hiker has one vote per hazard, so when the original reporter later
  tapped "Not there", their report (the only one carrying a severity) was
  replaced, the tally was empty, and the fallback picked the first option in
  the list: "minor".
- **Fix:** Each reporter's severity claim is stored separately and survives a
  later "not there" (which means "it's gone now", not "it was never severe").
- **How it was caught:** A browser run-through of the new tap-to-report and
  offline features showed a "severe" washout coming back as "minor" after sync.

### BUG-019 — right after cutting a release, `npm run changes` reported VERSION as changed

- **Severity:** Low (misleading change report after every release from 1.1.0 on).
- **Where:** `snapshot` in `scripts/changes.mjs`.
- **What happened:** The snapshot fingerprinted every file and *then* wrote
  the new version number into `VERSION`, so the snapshot held the old number.
  Invisible at 1.0.0 only because `VERSION` already said 1.0.0.
- **Fix:** Write `VERSION` first, then fingerprint.
- **How it was caught:** The new test for BUG-018 ran the tracker in an
  empty folder and saw `VERSION` reported as added.

### BUG-018 — the change tracker reported the app's build cache as project changes

- **Severity:** Low (noise that hides real unlogged changes).
- **Where:** `IGNORE_DIRS` in `scripts/changes.mjs`.
- **What happened:** Expo writes build caches to `app/.expo/` (and
  `web-build/`). Git ignores them, but the tracker didn't, so every app build
  showed up as unlogged changes.
- **Fix:** Ignore `.expo` and `web-build`, like git does.
- **How it was caught:** Running `npm run changes` after the first app build.

### BUG-017 — hazards stayed shared after their own expiry time (rounding before comparing)

- **Severity:** Low/Medium (stale hazard warnings shown past `expiresAt`).
- **Where:** `assess()` in `backend/src/services/hazardService.ts`.
- **What happened:** The confidence score was rounded to 3 decimals *before*
  being compared with the sharing threshold. A hazard whose real score had
  decayed to 0.2499 was rounded to 0.25, passed the 0.25 threshold, and
  stayed in trip packages after the `expiresAt` it shipped with. The bug was
  latent under the earlier thresholds and surfaced when the threshold was
  lowered to 0.25 for the confidence-tier model.
- **Fix:** Sharing, expiry and resolution use the exact score; only the
  reported value (and the displayed tier) is rounded.
- **How it was caught:** The existing "expiresAt matches when it stops being
  shared" test failed after the threshold change (Ironhide: it now guards
  this bug, and was shown to fail with the bug reintroduced).

### BUG-004 — any large photo upload crashed the endpoint with a 500 (regex stack overflow)

- **Severity:** High (legitimate users affected; easy denial of service).
- **Where:** base64 check in `backend/src/validation/imageValidation.ts` and `packages/shared/src/validation.ts`.
- **What happened:** The base64 regex `^(?:[A-Za-z0-9+/]{4})*...$` makes V8's regex engine recurse once per 4 characters. Around ~9M characters (a normal ~7MB phone photo) it throws `RangeError: Maximum call stack size exceeded`, so the route crashed and returned 500. This was the one failing test on the first real `npm test` run ("rejects a decoded image larger than the 8MB cap" got 500, not 400). On a phone running React Native the shared copy of the regex would have done the same.
- **Fix:** Replaced the regex with `isStrictBase64()`, a linear loop with constant stack, used by both backend and mobile.
- **How it was caught:** Running the test suite for the first time.

### BUG-005 — contributions/hazards for non-existent trails were accepted and stored

- **Severity:** Medium (unbounded memory growth).
- **Where:** `backend/src/routes/contributions.ts`, `backend/src/routes/hazards.ts`.
- **What happened:** Any well-formed `trailId` was accepted, even one that doesn't exist. The per-trail cap (500 pending) is per trail, so making up a new trailId for each request bypassed it completely, and the pending maps (holding up to 8MB images each) grew without limit.
- **Fix:** Routes return `404 trail_not_found` for unknown trails. Added a global byte budget on pending images (`503 contribution_storage_full`) and a per-IP rate limit, because contributor IDs are self-asserted and per-contributor caps alone are easy to dodge.

### BUG-006 — fake or contradictory `waypointHintId`s were trusted and could be auto-promoted

- **Severity:** Medium (bad data ships to every hiker).
- **Where:** `resolveWaypointId()` in both services (now `backend/src/services/waypointResolution.ts`); manual promote override.
- **What happened:** Two contributors sending `waypointHintId: "fake-wp"` got a photo **promoted** and shipped in every trip package, attached to a waypoint that doesn't exist. A hint was also trusted even when the GPS location sent with it was kilometres away. The reviewer's `waypointId` override wasn't checked against the trail either.
- **Fix:** Routes reject hints that aren't waypoints on that trail (400). Resolution ignores a hint that the upload's own location contradicts (beyond 50m). Manual promote rejects waypoints on other trails. One duplicated helper was consolidated into a shared module.

### BUG-007 — a client could overwrite someone else's submission, and retries created duplicates

- **Severity:** Medium.
- **Where:** `submitContribution()` / `submitHazardReport()`.
- **What happened:** Client-supplied `id`s went straight into `Map.set(id, ...)`. (a) Anyone who knew or guessed an id could replace another hiker's pending contribution with their own (different contributor, different image). (b) The mobile offline queue resends an item whenever a response is lost, and a resent `impassable` hazard was verified **again**, so duplicate hazards shipped in every package.
- **Fix:** Every accepted id is remembered with its owner. Same id + same owner is an idempotent retry (`200` with the original ack, nothing stored). Same id + different owner returns `409 submission_id_conflict`.

### BUG-008 — any RIFF file (WAV, AVI) passed as a WebP image

- **Severity:** Low/Medium.
- **Where:** `backend/src/validation/imageValidation.ts`.
- **What happened:** The WebP signature check only looked for `RIFF` at offset 0, which every WAV/AVI file also has. More generally, a magic-byte check only proves the first few bytes look right.
- **Fix:** WebP now also requires `WEBP` at offset 8. More importantly, every image is now fully decoded and re-encoded (see `docs/SECURITY.md`), so files that merely *start* like an image are rejected.

### BUG-009 — the review endpoints (promote/reject) had no authentication

- **Severity:** High.
- **Where:** `POST /contributions/:id/promote`, `/:id/reject`.
- **What happened:** Anyone could promote any pending photo straight into the official dataset (which ships to every hiker) or delete other people's contributions. The code comment said "not safe to expose publicly", but nothing stopped it.
- **Fix:** `backend/src/middleware/requireReviewer.ts` requires `Authorization: Bearer $OFFGRID_REVIEWER_TOKEN`, compared in constant time. If the token is unset or under 32 characters, the endpoints are **disabled** (503); they fail closed. This is a stopgap until real user accounts and roles exist (roadmap).

### BUG-010 — every route accepted 15MB request bodies

- **Severity:** Low (resource exhaustion).
- **Where:** `backend/src/app.ts`.
- **What happened:** BUG-002's fix raised the global JSON limit to 15MB, so `/hazards/reports` and every other route would parse 15MB bodies too.
- **Fix:** 15MB only for `/contributions/photos`; 100kb for everything else.

### BUG-011 — one rejected upload blocked a phone's entire offline queue, forever

- **Severity:** High (silent data loss for hikers; safety reports never sent).
- **Where:** `mobile/src/core/OfflineUploadQueue.ts`.
- **What happened:** `flush()` didn't catch errors. If the backend rejected one queued item (e.g. a 400 from the stricter validation above), flush threw, and because items are flushed in the same order every time, every hazard report and photo queued after it was never sent again. Reproduced: three flushes, the good report never sent.
- **Fix:** Permanent rejections (4xx other than 408/429) move to a separate "rejected" list the UI can show, and flushing continues. Transient failures (dropped connection, 5xx, 429) keep the item queued for the next flush. Added `HttpError` to the `NetworkAdapter` contract so real adapters can signal which is which.

### BUG-012 — unvalidated IDs in mobile URLs and storage paths

- **Severity:** Medium.
- **Where:** `mobile/src/core/TripPlannerClient.ts`, `PackageStore.ts`, `OfflineUploadQueue.ts`.
- **What happened:** `getTrail("../contributions/x/promote")` requested `/trails/../contributions/x/promote`, a different endpoint. `PackageStore.save()` with trailId `../../secrets/evil` wrote the key `trip-packages/../../secrets/evil.json`, which is path traversal once a real filesystem adapter is plugged in.
- **Fix:** IDs are validated with `isSafeId` and URL-encoded. `fetchTripPackage` also checks that the server returned the trail it asked for.

### BUG-013 — NaN embeddings produced `NaN` match confidence

- **Severity:** Low.
- **Where:** `mobile/src/core/LandmarkMatcher.ts`.
- **What happened:** A NaN or Infinity in a model output or a corrupted package made every similarity `NaN`, which breaks sorting and threshold logic and shows up as `confidence: null` in JSON.
- **Fix:** Non-finite values score 0 (no match).

### BUG-014 — hazard reports with no location "corroborated" each other

- **Severity:** Medium (false hazards verified and shipped).
- **Where:** `findCorroborators()` in `backend/src/services/hazardService.ts`.
- **What happened:** When neither report had a location or a hint, both resolved to waypoint `undefined`, and `undefined === undefined`. So any two reports of the same type anywhere on the trail were treated as confirming each other and got **verified**.
- **Fix:** Corroboration requires both reports to resolve to the same known waypoint.

### BUG-015 — free text allowed invisible and direction-changing characters, and blank descriptions

- **Severity:** Low/Medium.
- **Where:** `isSafeText()` in `packages/shared/src/validation.ts`.
- **What happened:** A description like `"safe \u202Eelbassapmi"` displays as "safe impassable" (the "Trojan Source" bidi trick), so a reviewer could see something different from what's stored. Zero-width characters were also allowed, and so was a description of only spaces.
- **Fix:** Rejects C1 controls, zero-width characters, bidi overrides/isolates, Unicode line separators, BOM, and whitespace-only text. Normal accented text, emoji and newlines still work (tested).

### BUG-016 — error handler mislabelled internal errors; async route errors would have been lost

- **Severity:** Low.
- **Where:** `backend/src/app.ts`, `backend/src/routes/contributions.ts`.
- **What happened:** `err instanceof SyntaxError` matched SyntaxErrors from our own code and told the client their JSON was invalid. Separately, once the photo route became async (for image decoding), Express 4 would not have caught its errors at all.
- **Fix:** Classifies only by body-parser's `err.type`, logs unexpected errors server-side, and wraps the async route so its errors reach the handler. Unknown routes now return JSON 404s.

### BUG-003 — new image-signature validation would have rejected every existing contribution test's placeholder photo

- **Found:** 2026-11-18, while adding real image validation (magic-byte
  signature checks) to `backend/src/validation/imageValidation.ts`.
- **Where:** `backend/test/integration/contributionSync.test.ts` and
  `backend/test/integration/promotionPipeline.test.ts`.
- **What happened:** Both files used the same placeholder
  `imageBase64: 'ZmFrZS1pbWFnZS1ieXRlcw=='` (base64 for the plain text
  `"fake-image-bytes"`), written before any image validation existed. Once
  `validateContributedPhotoUploadBody()` started requiring a recognized
  jpeg/png/webp magic-byte signature, every test that POSTs to
  `/contributions/photos` with that placeholder would have started
  returning `400 invalid_request` instead of the `202`/`pending_review`/
  `promoted` responses those tests actually assert — not a bug in the new
  validator (it was correctly rejecting non-image data), but a real
  regression in previously-passing tests that a confident "found no bugs"
  review could easily have missed by only looking at the new code.
- **Fix:** Replaced the placeholder in both files with a real (tiny,
  synthetic) JPEG-signed payload: `Buffer.concat([Buffer.from([0xff, 0xd8,
  0xff]), Buffer.alloc(16, 1)]).toString('base64')`. Mobile tests using the
  same old placeholder string (`reconnectSync.test.ts`,
  `queueValidation.test.ts`) were deliberately left unchanged — they only
  exercise the mobile-side charset-only pre-check, which that string always
  passed and was always meant to test.
- **How it was caught:** Grepping for every usage of the placeholder string
  across the repo before trusting the new validator was "done," specifically
  because adding a stricter validator is exactly the kind of change that
  silently breaks existing callers.

### BUG-002 — request body size limit was smaller than the validator's own image-size cap

- **Found:** 2026-11-18, while writing a test for "decoded image exceeds the
  8MB cap."
- **Where:** `backend/src/app.ts` (`express.json({ limit: '10mb' })`) vs.
  `backend/src/validation/imageValidation.ts`'s `MAX_DECODED_IMAGE_BYTES`
  (8MB).
- **What happened:** Base64 encoding inflates binary size by about a third.
  An image right at the intended 8MB cap needs roughly 10.7MB of base64
  text alone, before accounting for the rest of the JSON body — which is
  larger than the global 10MB request body limit. A legitimately-sized photo
  near the cap would have been rejected by Express's blunt `413` *before*
  ever reaching the new, more informative `400` validation response, making
  the carefully-worded validator error effectively unreachable for exactly
  the size range it was meant to describe.
- **Fix:** Raised the global body limit to `15mb` in `createApp()`, with a
  comment explaining the base64-inflation math so it doesn't get "optimized"
  back down without accounting for it again.
- **How it was caught:** Trying to actually construct a test case for the
  8MB boundary and noticing the numbers didn't fit — a good example of why
  writing the test is itself a form of review, not just a formality after
  the code is "done."

### BUG-001 — `reached_waypoint` test asserted the event fires twice at an unchanged position

- **Found:** 2026-11-16, during V1 build.
- **Where:** `mobile/test/integration/planAndNavigateOffline.test.ts`.
- **What happened:** The test called `OfflineNavigator.processFix()` twice in
  a row with the exact same GPS fix sitting right on top of a waypoint, and
  asserted `reached_waypoint` would appear in the event list both times.
  `OfflineNavigator` tracks `reachedWaypoints` in a `Set` specifically so the
  event only fires once per waypoint per navigator instance (so a UI
  wouldn't re-announce "you reached the creek crossing!" on every GPS tick
  while standing still) — so the second assertion would have failed.
- **Fix:** Rewrote the test to assert `on_route` + `reached_waypoint` both
  fire on the *first* fix at that location, and that a second identical fix
  does *not* re-fire `reached_waypoint`. This also turned it into a better
  test, since it now actually exercises the "fires once" guarantee instead
  of accidentally contradicting it.
- **How it was caught:** Manual hand-trace of the test against
  `OfflineNavigator`'s logic — the sandbox's shell was unavailable all of
  V1, so `npm test` itself has still never actually been run against this
  repo. Running it for real is the single highest-value next step and may
  surface bugs this kind of review can't catch (e.g. TypeScript compile
  errors, workspace dependency resolution issues).
