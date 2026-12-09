# Changelog

Every change to this project goes here, whoever or whatever made it: a
teammate, Claude, Copilot, ChatGPT, Cursor, or anything else. Format is based
on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/) (see "Versioning" in
`CONTRIBUTING.md`).

## How to add an entry

Add a bullet under **[Unreleased]**, in the right group (Added / Changed /

### Added
- "Where am I?" can be taught: when it guesses wrong (e.g. a photo of Thoreau's cabin called "Deep Cove", because Walden had no cabin photo), tap **🧠 Wrong place? Teach it** and pick the right place; the photo becomes an on-device reference for that place immediately, offline, so the next photo there matches (`learnPlace`, newest 6 per place kept). Confirmed/shared photos are learned too, and taught photos survive re-saving the trail. (Team, Claude Code, 2026-12-09)
Fixed / Removed / Security), in this shape:

```
- <What changed and why, in one or two lines>. (<who>, <tool used or "by hand">, <YYYY-MM-DD>)
```

Example:

```
- Lowered the downed-tree share threshold to 1.25 after field testing showed too few confirmations. (Sam, Claude Code, 2026-12-02)
```

Not sure what you changed? Run `npm run changes` to list every file that
differs from the last release.

## [Unreleased]

### Added
- `docs/OffGrid-Demo-Script.docx`: the demo script as a Word file to send to the team (same content as `docs/DEMO.md`; regenerate with pandoc if the script changes). (Team, Claude Code, 2026-12-07)
- Demo script `docs/DEMO.md`: a 6–7 minute walkthrough (what to click, what to say), a 2-minute version, setup checklist, backup plans, likely questions, and an OffGrid vs. Strava vs. AllTrails comparison with sources. Example request chips on the home screen ("I'm hiking Walden Pond this Saturday", …) fill the planner in one tap. (Team, Claude Code, 2026-12-03)
- Photos that actually differ by season: besides searching around the trail's places, OffGrid searches Wikimedia Commons for the trail's name with each season's words ("walden winter snow", "walden autumn foliage") and picks photos round-robin by season, so one heavily photographed season can't crowd out the rest (Walden Pond went from mostly summer to 3 summer, 6 fall, 6 winter). Up to 12 photos per trail. Name-matched photos may be up to 3 km out but must still have a location, since they double as "Where am I?" references. The gallery gains a "Through the seasons" strip, one photo per season side by side and season-coloured, preferring titles that say "snow" or "foliage"; season tabs get icons. (Team, Claude Code, 2026-12-02)
- Optional Flickr photos: set `OFFGRID_FLICKR_KEY` (free key) on the server and trails also get Flickr photos, freely licensed only (CC BY, CC BY-SA, CC0, public domain), from Flickr's image hosts, credited with a link. This fills seasons Commons lacks (e.g. Wachusett: Commons has only spring photos). (Team, Claude Code, 2026-12-02)
- "Eastern Vermont", "southwest Maine", "central Mass", "northern New Hampshire": any direction plus a state or region searches that part of it. (Team, Claude Code, 2026-12-02)
- Something is always better than nothing: every map has a north arrow and a scale bar ("0.5 mi"); a trail without terrain data gets a map-paper grid, with its line coloured by height (green low → brown high) when its elevation profile is known. The "Ready to hike" card says which map you have ("Terrain map: contours, relief and water" / "Simple map, trail coloured by height" / "Simple map with scale and north arrow"), without blocking "ready". A trail with no photos shows a "No photos yet" card (OffGrid looks again on each download; share one from "Where am I?"). (Team, Claude Code, 2026-12-02)
- Missing details fill in later: if photos, the climb rating, the terrain grid or the surroundings weren't available when a trail was added (busy services), they're tried again on its next download with signal (at most every 10 minutes per trail, never delaying the download by more than ~12 s). Shared in `backend/src/services/trailEnrichment.ts`, tested. (Team, Claude Code, 2026-12-02)
- Terrain map: the trail map now shows the land, offline: relief shading (green low → brown high, lit from the north-west) and contour lines (every 5th bolder, spacing chosen per trail, e.g. 100 ft on Wachusett, 20 ft at Walden) from a USGS 10 m elevation grid, plus ponds and lakes, streams, roads and parking from OpenStreetMap; a ⛰ on/off toggle and a legend. Under the map, the hike's elevation profile with its high and low points, and a moving "you are here" marker during a hike. Featured trails carry a 32×32 grid; live-added trails get a 20×20 grid and their surroundings at import. Contour/relief logic in `mobile/src/core/terrain.ts` with tests. (Team, Claude Code, 2026-12-02)
- "← Plan a different hike" at the top of every trail page (and on the "Ready to hike" card): back to the planner, at the top, with a fresh conversation. The downloaded trail stays in the list (✓ downloaded); a hike in progress keeps running, with a "Hike in progress · Return to hike" banner on the planning page. Replaces the "← All trails" button that was buried under the map. (Team, Claude Code, 2026-12-02)
- Casual conversation: the planner understands everyday speech where the only real information is a place or a trail: "what's good around North Conway", "uh, maybe Vermont?", "Acadia this weekend", "thinking Wachusett this weekend", "can we climb Katahdin", "something chill near Concord New Hampshire", "I want a workout, something steep…", "too far, anything closer?", "actually let's look near Stowe instead", and place answers to its own questions ("which trail?" → "somewhere in the Berkshires, nothing too hard"). Ordinary words that are also town names ("Hope you can help", "Union of what?") and small talk ("Good morning") aren't mistaken for places or trails. 67 such sentences are now permanent tests (`mobile/test/integration/casualConversation.test.ts`); add new ones when a phrasing confuses OffGrid. (Team, Claude Code, 2026-12-01)
- "Trails near …" keeps working when every trail-search server is down: it retries once, then lists parks, state forests and reservations in the area from OpenStreetMap's place lookup (e.g. October Mountain, Beartown, Savoy Mountain State Forests for the Berkshires), saying why; picking one maps a loop through it and rates it. Verified live with the trail search forced off. (Team, Claude Code, 2026-12-01)
- Better listening: OffGrid asks the browser's speech recognition for its top 5 guesses and uses the one that names a known trail or place ("western mass" over "waste and mass"); numbers said as words are understood ("less than twelve miles", "within twenty miles", "three and a half miles", "half a mile"). (Team, Claude Code, 2026-12-01)
- Vague regions ("trails in Western New York", "hikes in Vermont", "central mass", "the Finger Lakes", "Downeast Maine"…): 31 regions and the 7 states added to the place list. Results show each trail's nearest real town ("Buffalo, NY") instead of a distance from the region's middle, and list the longest first unless another order is asked for. (Team, Claude Code, 2026-12-01)
- OffGrid knows New England and New York: every town, city and village (3,833, from the US Census Bureau's 2023 Gazetteer) and 41 well-known hiking areas (White Mountains, Franconia Notch, the Berkshires, Cape Cod, Acadia, Baxter/Katahdin, the Adirondack High Peaks, the Catskills, the Gunks…), each with a search radius. Fixes speech misspellings ("Worchester", "Cambrige"), adds the right state (Stowe → VT, North Conway → NH; Massachusetts first when a name is in several states, unless the state is said), understands "hikes in the White Mountains" without "near", and "Rocky Ledges in Wellesley" as that trail near that town. Known places need no outside lookup. Built by `npm run data:places` into `packages/shared/src/places/`. (Team, Claude Code, 2026-12-01)
- Live-added trails are rated from their real climb (USGS 10 m elevation via OpenTopoData) with the same easy/moderate/hard formula as the featured trails, with time estimates; shown in the list and when added (e.g. Mount Monadnock: 4.4 mi, hard, +1,788 ft). (Team, Claude Code, 2026-12-01)
- Photos for a download are fetched four at a time instead of one by one. (Team, Claude Code, 2026-12-01)
- Planner filters: "a medium trail under 5 miles near the Worcester area", "easy hikes over 2 miles", "hard trails at least 4 miles": difficulty (easy / medium / hard) and length limits, separate from the search radius ("within N miles"). If nothing matches, OffGrid says so and shows everything it found. (Team, Claude Code, 2026-12-01)
- Mountains and parks outside the Wellesley area by name, anywhere in the US: "Mount Washington" (8.2 mi from Pinkham Notch via Lion Head), "Mount Monadnock" (4.4 mi from park HQ), "Mount Greylock". Starts from a named trailhead lot at least 1 km below the summit; up one trail and down another where possible. Busy mountain areas are fetched from the map service in tiles. Verified live. (Team, Claude Code, 2026-12-01)
- Live trail imports no longer depend on OpenStreetMap's busy trail-search servers: a park or reservation by name ("Rocky Ledges", "Centennial Reservation", "Hale Reservation") is found with OpenStreetMap's place search and its paths fetched from the main map service, and OffGrid builds a loop through them (with named viewpoints/peaks as places). Starts if the trail search hasn't answered in 3 s; a named path from the search is still preferred if it arrives within 5 s more. Verified live from the Claude session: Rocky Ledges, Centennial Reservation, Elm Bank, Brook Path and Hale Reservation imported in 8–14 s. Routing shared with the featured-trail builder (`backend/src/services/pathNetwork.ts`). (Team, Claude Code, 2026-12-01)
- More trail-search servers: VK Maps' public mirror (`maps.mail.ru`, verified working) and the two machines behind `overpass-api.de` asked directly. `npm run osm:check` checks them all plus the place lookup and main map, and says whether live imports and search will work. (Team, Claude Code, 2026-12-01)
- `npm run osm:check`: checks whether this computer can reach OpenStreetMap's trail search and town lookup, and how fast they answer right now, with a plain verdict (busy vs. blocked network). (Team, Claude Code, 2026-12-01)
- Landing page: OffGrid logo, "Plan online. Hike offline.", what the app does, and the safety note with an "I understand, let's go" button, in green and white. New logo (`app/Logo.tsx`, `app/assets/logo.svg`): a mountain with a dashed trail to a pin, and a "no signal" mark; used in the header, as the app icon, Android icons, splash and browser favicon. App name is now "OffGrid". (Team, Claude Code, 2026-12-01)
- Featured, well-known Massachusetts hikes built into the app, easy to hard: **Walden Pond Loop** (Concord, easy), **Noanet Peak** (Dover, easy), **Blue Hills: Great Blue Hill** (Milton, moderate), **Mount Wachusett Summit Loop** (Princeton, hard) and **Middlesex Fells Skyline Trail** (Medford/Stoneham, hard). Each is a real loop routed along OpenStreetMap paths through named places, with side trails, credited Wikimedia Commons photos and real elevation gain (USGS 10 m terrain via OpenTopoData). Shown first in the trail list with town, distance, climb, time and a difficulty badge. Rebuild with `npm run data:featured` (`backend/scripts/buildFeaturedTrails.ts`). (Team, Claude Code, 2026-11-30)
- Difficulty from real elevation using the published Shenandoah formula (√(gain ft × 2 × miles): under 50 easy, under 100 moderate, else hard) and time from distance + climb (`packages/shared/src/difficulty.ts`). (Team, Claude Code, 2026-11-30)
- "Hiking places near <town>" includes the featured trails (now up to 50 miles; live OpenStreetMap results stay within 15), on the same easy-to-hard scale, so "hardest" / "easiest" rank them together; picking one opens it directly. If OpenStreetMap is down, the featured trails still answer, with a note saying why. (Team, Claude Code, 2026-11-30)

### Changed
- The slogan is now "Go off grid. Never out of reach." everywhere (landing page logo, README, demo script), replacing "Plan online. Hike offline.". (Team, Claude Code, 2026-12-07)
- New OffGrid logos, designed by Lexi. The simple square logo (mountains, pines and trail under a location arc, OFFGRID wordmark) is the app icon you tap to open OffGrid, plus Android icons and the browser favicon. The full logo (with the hiker and "Go off grid. Never out of reach.") is on the landing page, and its wordmark is in the header. The app's colours now come from the logo: forest green, cream, slate and brown (cream header and landing page). Replaces the earlier drawn logo (`app/assets/logo.svg`, removed). Blue Hills' list photo is now a fall view from the summit, and an animal close-up was removed from its photos. (Team, Claude Code, 2026-12-07)
- Cleaner, more polished look for the demo: a green brand header; content in a centred column instead of stretching across a laptop screen; a "Where do you want to hike?" hero card; featured trails as cards with a hand-picked photo (new `coverPhotoUrl` on trail summaries); softer cards with shadows; one green colour for selected buttons (was blue); a calm one-line "Keep OffGrid open" note (was a red alert); "Add a trail" tucked behind a link; the fictional test trail hidden from the list. (Team, Claude Code, 2026-12-03)
- Photo search is faster and more reliable: at most 3 requests to Wikimedia at once, one retry when it says "busy" (HTTP 429), answers remembered for 6 hours (failures for 2 minutes). Thumbnails are 330 px instead of 500 px, a standard Wikimedia size at under half the bytes (45 KB vs 101 KB), so saving offline and loading the gallery are about twice as fast. Featured trails were rebuilt with the new seasonal search. (Team, Claude Code, 2026-12-02)
- One "← Plan a different hike" button, at the top of the trail page, bigger and bolder (with "Now viewing: <trail>"); the duplicates on the Ready card and under the map are gone. (Team, Claude Code, 2026-12-02)
- Listening no longer stops at the first pause: it keeps going through natural pauses and stops about 3 seconds after you finish (or when you press "■ Done"; at most a minute), joining everything said. (Team, Claude Code, 2026-12-02)
- CI: Node 22 (Node 20 is end-of-life) and current GitHub actions; the security audit is now its own job that also checks the app, so a new advisory shows as "Security audit" failing rather than the build; jobs have time limits and a newer push cancels an older run. Leftover backup timers in trail imports no longer keep test workers alive. (Team, Claude Code, 2026-12-01)
- ROADMAP.md: "Going international": which data sources would cover Europe and Asia (OpenStreetMap, Wikimedia and Open-Meteo are already global; GeoNames, EU-DEM/SRTM elevation and official national trail data would replace the US-only parts), what in the code is US-specific, and a costed pilot plan. Not scheduled. (Team, Claude Code, 2026-12-01)
- "Go offline" moved into the header next to SOS, labelled "demo"; the offline banner (with the blocked-requests counter) only shows while offline. (Team, Claude Code, 2026-12-01)
- One confirmation after planning: the "Ready to hike" card (now also saying "Planned for Saturday · showing fall photos"); the separate "Your trip is planned…" box is gone. (Team, Claude Code, 2026-12-01)
- Blue Hills: the main route is now a 3.2-mile loop from the Trailside Museum over Great Blue Hill, Eliot Tower, Wolcott and Hemenway Hills (was a 0.9-mile Skyline piece); places and photos unchanged; trail version 2, so downloaded copies show as out of date. (Team, Claude Code, 2026-11-30)

### Fixed
- "Where am I?" no longer gives confident wrong answers: a best match no closer than photos of different places get (below 0.7 similarity, measured on Walden's real photos) now says "Not sure yet" and offers "Teach it" instead of e.g. "94%, high" for the wrong place; real re-shots stay high (BUG-043). (Team, Claude Code, 2026-12-09)
- Landing page: the phone's clock and battery bar is dark again, so it's readable on the cream background (BUG-042). (Team, Claude Code, 2026-12-07)
- Trail names from OpenStreetMap read cleanly: blaze shorthand like "East Side Trail (blue rctgl.)" shows as "East Side Trail" (display only; the raw name is still used to look the trail up), and "1 trail" is no longer "1 trails". Found in the pre-demo run-through. (Team, Claude Code, 2026-12-07)
- Nothing in the app waits forever: a photo download gives up after 15 s (the rest still save and "Ready to hike" appears), and a server request after 90 s with a clear message (BUG-040). (Team, Claude Code, 2026-12-07)
- Photo checker: trail photos are also judged by what Wikimedia files them under (and Flickr tags), so animals (a zoo otter, a dog), insects, plant and fungus close-ups, indoor shots, people and aerial views are left out; the built-in trails' photos were audited the same way and seven removed (BUG-041). (Team, Claude Code, 2026-12-07)
- Trail photos no longer include indoor shots, a doll, someone eating cereal or species close-ups found near the trail; featured trails cleaned the same way (BUG-039). The "Through the seasons" winter tile no longer picks a photo just because its place is called "Ice Fort Cove". (Team, Claude Code, 2026-12-03)
- BUG-038: limits in a request weren't obeyed ("between 7 and 10 miles" returned 14–20 mile hikes). Ranges are understood; difficulty and length limits are applied in the app and on the server (before its list is trimmed), with only a small buffer (10% or half a mile); parks obey them too; if nothing fits OffGrid says so, and "show all" shows the rest. Regression tests (Ironhide). (Team, Claude Code, 2026-12-02)
- BUG-037: "western Connecticut" became the town of Western, NY, and "hikes in Eastern Vermont" was searched as a trail name; directions + states/regions are now understood. Regression tests (Ironhide). (Team, Claude Code, 2026-12-02)
- BUG-036: "let's find something in Western Massachusetts, medium difficulty, less than 12 miles" was treated as a park name and got "what's it called?"; now it's a nearby search with those filters. Fuzzy place matching needs 6+ letters and isn't used when picking a place out of a sentence. Regression test (Ironhide). (Team, Claude Code, 2026-12-01)
- BUG-035: "trails in Western New York" was centred on the town of Western, NY. Regions are now matched first. Roadside "sidepaths" are no longer listed as trails. Regression test (Ironhide). (Team, Claude Code, 2026-12-01)
- BUG-033: typing a new place while a list was showing ("Mount Washington") picked a listed trail sharing a word ("Mount"); a bare name got "which trail?". BUG-034: "near the Worcester area" looked for a town called "The Worcester Area". Regression tests (Ironhide). (Team, Claude Code, 2026-12-01)
- BUG-032: street sidewalks ("Highland Avenue", "Needham Street") were listed as hiking places; now skipped. Regression test (Ironhide). (Team, Claude Code, 2026-12-01)
- BUG-031: OpenStreetMap trail searches gave up after 15 s per server, shorter than the query's own 25 s limit, so busy servers all "timed out". Now waits 30 s, asks a mirror in parallel if the main server is slow (first answer wins), and remembers answers for 30 minutes. Regression tests (Ironhide). (Team, Claude Code, 2026-12-01)
- BUG-028: vague spoken requests ("go hiking this Saturday") were looked up as trail names with no reply; now OffGrid asks which trail, and "a hike near Boston" searches near Boston. BUG-029: the mic could refill the box after Plan it, so the request looked ignored; progress and failures now always appear in the conversation. BUG-030: error pages were counted as saved photos, so "ready to hike" could be wrong. Regression tests for all three (Ironhide). (Team, Claude Code, 2026-12-01)

### Security
- CI's dependency check started failing on a newly published critical advisory in `cross-spawn` (used only by the Jest test runner, nothing shipped to phones): updated 7.0.6 → 7.1.2. The app's `minimatch` override (inside Expo's build tool) moved 11.0.6 → 11.0.10 for three new advisories, instead of `npm audit fix --force`, which would have changed the Expo version days before the demo. Both audits: 0 vulnerabilities. (Team, Claude Code, 2026-12-01)

## [1.1.0] - 2026-11-30

The demo-ready release: plan any trail by voice or text, download it with
photos and the day's forecast, hike it with live GPS (or a simulated walk),
get guidance back when off route, an SOS screen, "tell a friend", and a hike
summary at the end. Falls back to `1.0.0` (git tag) if needed.

### Added
- Live GPS hiking (`expo-location`, works with no signal; only while OffGrid is on screen in Expo Go): "you are here" and your track on the map, progress bar, distance done/left and an arrival time from your own pace, hazard-ahead prompts. **🧪 Simulate hike** walks the route (with one detour off the trail) for classroom demos. (Team, Claude Code, 2026-11-30)
- Off route: "You're 53 m off the trail. Head north, about 53 m, back the way you came", with the way back drawn dashed on the map. **Back to start** retraces your own track to where you began, with distance and time. (Team, Claude Code, 2026-11-30)
- **🆘 SOS** button on every screen: big coordinates (decimal and degrees-minutes-seconds), accuracy and age of the fix, nearest trailhead and direction, a sentence to read to the dispatcher, Call 911 and Text my location. Works offline. (Team, Claude Code, 2026-11-30)
- **Tell a friend**: before starting, one tap sends the trail, start time, expected return (adjustable ±30 min) and a map link by WhatsApp, SMS or the share menu. (Team, Claude Code, 2026-11-30)
- Weather in the download: the trip day's forecast at the trailhead (Open-Meteo, free, no key) is saved with the trail and readable offline, with a warning if you'd finish after sunset. `POST /trails/:id/package` takes an optional `date`; a weather failure never blocks a download. (Team, Claude Code, 2026-11-30)
- Hike summary at the end: distance walked, time, how much of the trail, pace, hazards reported/answered and photos shared, with a thank-you to encourage contributing. (Team, Claude Code, 2026-11-30)
- Photos for any trail, not just Blue Hills: when a trail is added from OpenStreetMap (typed, planned by voice/text, or picked from "hiking places near…"), the API finds up to 8 free-licensed Wikimedia Commons photos taken within 600 m of its places (at most 3 per place, credited). They show as a 4-photo preview in the "Ready to hike" card (tap for full size and credit), ship in the trip package, and work offline as "Where am I?" reference photos. If Wikimedia is busy the trail is still added, just without photos. New `backend/src/services/trailPhotoService.ts` (shares the Blue Hills script's licence/thumbnail rules) with tests; tests never call real services. (Team, Claude Code, 2026-11-28)
- "Ready to hike" checklist after a trail is downloaded or planned: confirms the map, side trails and places, how many reference photos were saved on the device (e.g. "12 of 12"), which places "Where am I?" can match, and the time hazards were checked, and reminds hikers to keep OffGrid open in the background if they lose signal. If any photo didn't save it says "Almost ready" with a "Retry missing photos" button instead of claiming ready. Rules in `readinessFor` (`mobile/src/core/appSupport.ts`) with tests. (Team, Claude Code, 2026-11-25)
- "Hiking places near <town>" in the planner conversation: lists named trails within 5 miles (or "within N miles", max 15) with length, estimated time, estimated difficulty and distance from town; sort by closest, longest, shortest, easiest, hardest or quickest (buttons or voice); pick by number, "the second one" or name to plan it. "Near me" asks for a town (no GPS yet). New `POST /trails/nearby` (geocode + OpenStreetMap radius search, validated and rate limited). Core rules in `mobile/src/core/trailDiscovery.ts`; tests for both. (Team, Claude Code, 2026-11-25)
- "Plan a trip" asks follow-up questions instead of failing: which trail or park (if none was named), what town and state (if it isn't found near Wellesley), then another name or the park it's in; gives up politely after 3 questions and keeps what was said about "when". Rules in `mobile/src/core/tripPlannerDialog.ts` with tests. (Team, Claude Code, 2026-11-25)
- `POST /trails/import` accepts `near` ("Canton, MA"): the town is looked up with OpenStreetMap's Nominatim geocoder and the trail search runs around it (area capped at 0.6° so a whole state can't be searched). Place text is validated and geocoder results checked; tested with stand-in services. (Team, Claude Code, 2026-11-25)
- "Plan a trip" by voice or text: e.g. "I'm hiking Blue Hills this Saturday, plan a trip for me". The app finds the trail (or fetches it from OpenStreetMap), downloads it with its photos, switches the photo filter to that date's season, and answers out loud (expo-speech). Browser mic via built-in speech recognition; on phones, the keyboard's dictation. Parser in `mobile/src/core/tripRequest.ts` with tests. (Team, Claude Code, 2026-11-24)
- "Keep OffGrid open" warning once a trail is downloaded or you're offline (closing the app erases downloads and unsent changes), and a leave-page prompt in browsers. (Team, Claude Code, 2026-11-24)
- "Go offline" button at the top: every network request the app attempts while offline is blocked and counted, with an on-screen "Internet requests blocked: N · sent: 0" as proof for the demo. (Team, Claude Code, 2026-11-24)
- Reference photos are saved on the device when a trail is downloaded, so the photo gallery and viewer work offline. (Team, Claude Code, 2026-11-24)
- "Where am I?": take or choose a photo and the app compares it with the saved reference photos, fully offline, giving a best-guess place and a confidence; low confidence asks for another photo; several photos are combined. Uses a built-in image fingerprint (colour, layout, edges), a stand-in for a trained model. Leave-one-out on the real Blue Hills photos: 10 of 11 placed correctly. (Team, Claude Code, 2026-11-24)
- Photo sharing loop: high-confidence (or confirmed) "Where am I?" photos can be shared as reference photos, queued offline and uploaded on reconnect; low-confidence photos stay on the phone. Promoted hiker photos are now served by the API (`GET /photos/:id.jpg`) and ship in trip packages as new references. (Team, Claude Code, 2026-11-24)
- Blue Hills (Great Blue Hill & Skyline Trail), a real trail network with 16 side trails and 7 places (Trailside Museum trailhead, summit, Eliot Tower, Little Blue/Wolcott/Hemenway Hills, Breakneck Ledge), built from OpenStreetMap by `npm run data:blue-hills`. (Team, Claude Code, 2026-11-24)
- Seasonal reference photos: 12 free-licensed Wikimedia Commons photos tied to places, with season from the capture date and the photographer/licence/link kept and shown. Only free licences and Wikimedia's own image hosts are accepted. (Team, Claude Code, 2026-11-24)
- Interactive map: zoom (+/−/Fit), drag to pan, tap a place to zoom in and see its photos, side trails drawn dashed and tappable for hazards. Photo gallery filters by season (current season marked) and place; tap a photo for full size with credit. (Team, Claude Code, 2026-11-24)
- Trails can have side trails (`Trail.branches`); places have a `kind`; photos have `season`, `thumbnailUrl`, `title`, `attribution`. The offline navigator counts side trails as on-trail. (Team, Claude Code, 2026-11-24)
- Add trails live from OpenStreetMap: type a trail name in the app ("Add a trail"); the API (`POST /trails/import`) searches the Wellesley/MetroWest area, stitches the trail's pieces into one route and adds trailhead/midway/end waypoints. Search text is restricted and escaped before it reaches OpenStreetMap; OSM data is validated; imports are rate limited and capped at 50. (Team, Claude Code, 2026-11-24)
- Tap the trail map to drop a hazard anywhere on the trail (snaps to the nearest point on the route), with severity and type pickers. (Team, Claude Code, 2026-11-24)
- "Simulate no internet" switch: the app makes no network calls; downloaded trails still open; reports and "Not there" answers are saved on the device (dashed on the map) and sync when you switch back online. (Team, Claude Code, 2026-11-24)
- `npm run demo`: end-to-end walkthrough against the real API (plan, download, hazard tiers climbing with confirmations, photo upload, bad input refused). (Team, Claude Code, 2026-11-24)
- Expo app skeleton in `app/` (SDK 58): disclaimer, trail list, trip download, drawn route with hazards coloured by confidence tier, report hazard, "Not there", and a "Demo: simulate another hiker" button. Runs in Expo Go and in a browser. (Team, Claude Code, 2026-11-24)
- Backend CORS for the browser version of the app: explicit allow-list only (`OFFGRID_CORS_ORIGINS`, default `http://localhost:8081`), never a wildcard. Tested. (Team, Claude Code, 2026-11-24)
- `npm run preview`: serves the API and the web build of the app from one address (http://localhost:8080), so the app can be tried in a browser with no setup; stops after 30 minutes. Build with `npm run build:web` in `app/`. (Team, Claude Code, 2026-11-24)
- `HANDOFF.md`: how to run everything, and the next tasks in priority order. CI now also typechecks the app. (Team, Claude Code, 2026-11-24)

### Changed
- The planner no longer speaks its replies; it's a text conversation (🎤 Speak still works for input). Removed `expo-speech`. (Team, Claude Code, 2026-11-25)
- OpenStreetMap searches try the main Overpass server, then two public mirrors. (Team, Claude Code, 2026-11-25)
- Release tags are named `X.Y.Z` without a "v" (e.g. `1.0.0`), matching the published 1.0.0 release; docs updated. (Team, Claude Code, 2026-11-19)

### Fixed
- BUG-026: the off-route "way back" could lead to a spot still ~35 m off the trail; it now ends on the trail. BUG-027: the sunset warning compared clock times across different days. Both caught in browser testing before release; regression tests added (Ironhide). (Team, Claude Code, 2026-11-30)
- BUG-023: speaking again replaced the earlier part of the sentence; now it adds to it. BUG-024: the offline guard could double-wrap on a live reload; it now installs once and offline only changes via the button. BUG-025: every planner failure read "can't reach OpenStreetMap"; messages now say what actually failed and why. Regression tests for all three (Ironhide). (Team, Claude Code, 2026-11-25)
- BUG-022: `npm run build:web` could stop silently on Windows right after "Starting Metro Bundler". The app's bundler config no longer watches the repo-root `node_modules` or follows npm workspace links; the app has its own `jpeg-js`. Guard test added and CI now builds the web app. `npm run preview` explains what to do if the build produced nothing. (Team, Claude Code, 2026-11-25)
- BUG-021: Blue Hills "thumbnails" were full-size photos (Wikimedia returned 1280px, not the assumed 1024px). Data regenerated with 500px thumbnails; regression test added (Ironhide). (Team, Claude Code, 2026-11-24)
- BUG-020: a hazard's severity could be silently downgraded to "minor" when its reporter later said "not there". Regression test added (Ironhide). (Team, Claude Code, 2026-11-24)
- BUG-018: `npm run changes` no longer lists Expo build caches (`.expo`, `web-build`) as changes. BUG-019: cutting a release no longer leaves `VERSION` reported as changed. Both have regression tests in `scripts/changes.test.mjs`, now part of `npm run check` and CI. (Team, Claude Code, 2026-11-24)

### Security
- App: patched `minimatch` (11.0.6) inside Expo's build tool `@expo/fingerprint` via an npm override, clearing the 3 moderate advisories (a build-time denial-of-service in file-pattern matching). `npm audit fix --force` would have downgraded Expo 58 → 52 instead. (Team, Claude Code, 2026-11-25)

## [1.0.0] - 2026-11-19

The baseline, cut from `main` on 2026-11-19 (including the hazard
confidence tiers). Everything after this is tracked against it
(`releases/v1.0.0.manifest.json`, git tag `1.0.0`).

### Added
- Core loop: plan a trail online, download a self-contained trip package, navigate offline by GPS, confirm position by photo, contribute photos and hazard reports offline, sync on reconnect.
- Crowdsourced photo promotion pipeline (2+ independent contributors, or a human reviewer).
- Trail version / update check.
- Waze-style hazard verification: reports merge into incidents with a confidence score built from "still there" / "not there" votes, weighted by GPS proximity, reporter trust and time decay; shown from the first report with a confidence tier. Offline "Still there?" prompts on mobile. See `docs/HAZARD_VERIFICATION.md`.
- Reviewer endpoints for contributions and hazards (token-protected).
- Image sanitization: every uploaded photo is decoded and re-encoded; metadata/GPS is stripped; decompression bombs, disguised files and animations are refused. See `docs/SECURITY.md`.
- Input validation for all IDs, text, coordinates and timestamps; per-IP rate limiting; security headers.
- CI (typecheck, tests, dependency audit), `npm run check`, change tracking (`npm run changes`), this changelog.
- Team docs: `CONTRIBUTING.md`, `AGENTS.md`, `ROADMAP.md`, the Ironhide protocol.

### Changed
- Hazards are shown from the first report with a confidence tier: very low (<3), low (3–<5), medium (5–<10), high (10+), counting an on-the-spot GPS report as 1 and a no-GPS report as ½, minus "not there" answers, fading over time. (Team, Claude Code, 2026-11-19)
- Reports of the same hazard type within ~200 ft (61m, was 75m) are treated as the same hazard. (Team, Claude Code, 2026-11-19)
- App label shows the tier, e.g. "Very low confidence · 1 report". (Team, Claude Code, 2026-11-19)
- ROADMAP.md: team decisions and a plan to a working demo the week of Dec 2 and the final project on Dec 9. (Team, Claude Code, 2026-11-19)

### Fixed
- BUG-017: hazards could stay shared past their own expiry time because the score was rounded before comparing with the threshold. Regression test added (Ironhide). (Team, Claude Code, 2026-11-19)
- BUG-001 to BUG-016. Details and the regression test guarding each are in `docs/BUGS.md` (Ironhide protocol).

[Unreleased]: #unreleased
[1.1.0]: #110---2026-11-30
[1.0.0]: #100---2026-11-19
