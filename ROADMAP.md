# OffGrid Roadmap

Where the project is going and what's still undecided. This is the
team-level plan; `docs/roadmap.md` is the detailed engineering backlog under
it. When a decision is made, log it in "Decisions made" with the date and
reason.

**Current version:** 1.1.0 (2026-11-30). See `CHANGELOG.md`.
**Goal:** a class project with a **live demo**: working by the **week of Dec 2**,
field-tested on Wellesley trails, and final on **Dec 9**. Free and
open-source tools only; robust enough to demo, not to sell.

## Where we are

Tested core logic for the whole loop: plan, download, navigate offline,
photo-confirm, contribute, report and verify hazards (confidence tiers),
and sync. A hardened backend (input and image sanitization, rate limits,
reviewer auth). 126 automated tests, Ironhide protocol, change tracking.

**Missing for the demo:** an app on a phone, real Wellesley trail data, a
real photo-matching model, sign-in, a database (state is lost on restart),
and face blurring.

## Demo stack (all free)

| Need | Choice | Why |
| --- | --- | --- |
| App on iPhone + Android | **Expo (React Native)**, run through the free **Expo Go** app | No app store, no $99 Apple account. Scan a QR code and it runs. Our core logic is already TypeScript |
| Maps | `react-native-maps` (included in Expo Go) with OpenStreetMap tiles, cached for offline | Works in Expo Go. Native offline-map libraries would need custom builds |
| Trail data | **OpenStreetMap** via the Overpass API, checked against the town's trail maps | Free; covers Wellesley's trails. Must show "© OpenStreetMap contributors" |
| Sign-in | **Supabase anonymous sign-in**: one tap, no passwords | Easiest option, and it gives each phone a server-issued ID, which makes confidence tiers much harder to inflate than self-chosen IDs |
| Database + photo storage | **Supabase** free tier (Postgres + Storage) | Free hosting would otherwise lose all hazards and photos every time the server sleeps |
| API hosting | **Render** free web service (our existing Express backend) | Free. It sleeps after ~15 min idle, so open it a minute before the demo |
| Photo matching | A ready-made, pretrained model (e.g. MobileNet image embeddings via TensorFlow.js). **No custom training** | Decided. Week 1 spike: confirm it runs inside Expo Go; fallback below |
| Face blurring | Open-source face detection on the server before any photo is stored or shared | See privacy decision below |

**Main technical risk:** running a model on the phone inside Expo Go. If the
week-1 spike shows it doesn't work, the fallback for the demo is matching on
the server when there's signal, with GPS-only confirmation offline. The
demo still works; it's just less impressive offline.

## Plan to Dec 9

| When | Release | Goal |
| --- | --- | --- |
| **Nov 19 – 25** | **1.1.0** Foundation | Push to GitHub. Supabase project (database, storage, anonymous sign-in). Store hazards and photos in the database instead of memory. Import 3–5 Wellesley trails from OpenStreetMap. Expo app skeleton: trail list → map → live GPS on the route. Photo-model spike in Expo Go. |
| **Nov 26 – Dec 1** (Thanksgiving week, lighter) | **1.2.0** Demo-ready | Download a trail for offline use. Camera + photo match. Report a hazard; "Still there?" prompt; hazard markers with confidence labels. **Demo-only "simulate another hiker" button** (off unless demo mode is switched on, clearly labelled, simulated votes tagged so they can be wiped). Face blurring. Disclaimer screen. Deploy the API to Render. |
| **Week of Dec 2** | 1.2.x | **Working demo.** Field-test on the pilot trails, collect reference landmark photos, tune the hazard numbers, fix bugs (Ironhide: every fix gets a test). |
| **Dec 8** | **1.3.0** Final | Feature freeze, final release, rehearse the demo. |
| **Dec 9** | — | Due / live demo. |

**Demo-day checklist:** wake the Render server; pre-download the trail on
every demo phone; show navigation in airplane mode; use **3 phones** to show
a hazard's confidence climbing as more "hikers" confirm it (real phones plus
the simulate-a-hiker button).

## Pilot area: Wellesley, MA

Candidate trails. **Not locked in**: the team will look them up and pick 2–3 for field testing.

- **Brook Path / Fuller Brook Park.** Easy, flat, ADA-accessible, ~2.5–3 mi. Good for a safe first test and demo.
- **Centennial Reservation.** Woodland trails and the Maugus Hill view. A good "real hike" test.
- **Rocky Ledges / Boulder Brook Reservation.** Rockier, with distinctive landmarks, which is good for photo matching.
- **Elm Bank Reservation, Riverside Trail.** ~2.5 mi along the Charles River.
- **Sudbury Aqueduct / Waban Arches.** Very recognizable landmark (the arches).

Sources: [Town of Wellesley: Favorite Trail Walks](https://www.wellesleyma.gov/1724/Favorite-Trail-Walks), [MassTrails: Wellesley](https://masstrails.com/wellesley.html), [Swellesley Report: Waban Arches and Sudbury Aqueduct](https://theswellesleyreport.com/2020/01/wellesley-hikes-the-waban-arches-and-sudbury-aqueduct/).

## How learning works (team decision 2026-11-24)

**Nothing is trained on the phone, ever, offline or online.** On the trail,
the phone only *compares* your photos with the reference photos it
downloaded. Photos you choose to share wait on the phone until you have
signal again, then upload. All accumulation happens on the server: shared
photos go through review (2 hikers or a reviewer), approved ones become new
reference photos for everyone's next download, and any future model
improvement is done server-side from that pool.

## Going international (Europe, Asia): sources and plan

Not scheduled. Written 2026-12-01 so the option is costed. **Check each
source's licence and terms before building on it.**

### Already global: works abroad as-is

| Need | Source | Notes |
| --- | --- | --- |
| Trails, paths, places | OpenStreetMap (Overpass, Nominatim, main map API) | Same code. Coverage is excellent in Europe (marked hiking routes, `sac_scale` difficulty tags in the Alps) and good in Japan, Korea and Taiwan. It's thinner in parts of Asia. |
| Photos | Wikimedia Commons | Same code. Strong in Europe and Japan. |
| Weather | Open-Meteo | Global. Just switch °F/mph to °C/km/h. |
| Marked long-distance routes (GR, E-paths, Via Alpina…) | OpenStreetMap hiking-route relations (what waymarkedtrails.org draws) | Builds on the route-relation routing the featured Fells trail already uses. |

### Needs a per-region replacement

| Need | US source today | Europe | Asia |
| --- | --- | --- | --- |
| Town / region list (`data:places`) | US Census Gazetteer | **GeoNames** (all populated places + regions, names in many languages; CC BY) | GeoNames, plus OSM `name:en` for Latin-script names |
| Elevation (difficulty rating) | USGS 10 m (`ned10m`) via OpenTopoData | OpenTopoData **EU-DEM 25 m** (`eudem25m`) | OpenTopoData **SRTM 30 m / ASTER 30 m**. Open-Meteo's global 90 m model is a fallback. |
| Hiking areas list | Hand-picked (White Mountains…) | Hand-picked: Alps, Dolomites, Lake District, Scottish Highlands, Snowdonia, Black Forest, Pyrenees… | Hand-picked: Japanese Alps, Mt Fuji, Bukhansan, Taroko… |
| Emergency number | 911 | **112** (all EU, UK also 999) | Japan 110/119, Korea 112/119, Taiwan 110/119, China 110/120 |
| Units | miles, feet, °F | km, m, °C | km, m, °C |

### Official open trail data (optional, better than OSM where available)

These are national datasets released openly; using them needs per-country
work and a licence check:
- **Switzerland:** swisstopo hiking network (geo.admin.ch open data).
- **United Kingdom:** Ordnance Survey OS Data Hub and councils' public rights-of-way data.
- **France:** IGN open data. GR route lines belong to the FFRandonnée, so check before using them.
- **Norway:** Kartverket.
- **Japan:** GSI (Geospatial Information Authority) maps.
- **Korea:** the National Park Service open-data portal.
- **New Zealand:** DOC tracks and huts.

Not usable: AllTrails, Komoot, Outdooractive and Wikiloc have no open
API (partner-only or paid), and their terms forbid scraping.

### What it would take (rough effort)

1. **Make region a setting, not code** (~1 day). Things now hard-coded to
   the US / Massachusetts:
   - Server search defaults: `IMPORT_BBOX` (Wellesley) and region `US-MA` in
     `osmImportService.ts`, plus `countrycodes: 'us'` in its place lookups.
   - The planner's default town (`DEFAULT_AREA`) and its prompts.
   - `STATE_ORDER` in `packages/shared/src/places`.
   - 911 in `app/hike.tsx` and the "tell a friend" text.
   - °F / miles in `weatherService.ts` and `hikeTracker.ts`.
2. **Per-country place lists** (~1 day per country, mostly automatic).
   Extend `npm run data:places` to read GeoNames plus a hand-picked area
   list. Swap the US state logic for country / region (e.g. "Zermatt,
   Switzerland").
3. **Elevation dataset by location** (~½ day): EU-DEM in Europe, SRTM
   elsewhere, USGS in the US. The difficulty formula stays the same. The
   Alps' `sac_scale` tags can push a rating up, as the length-based
   estimate already does.
4. **Language** (~2–4 days for one language). Names in local scripts (日本語,
   한국어), speech recognition in that language (`lang` setting), and
   translated app text. English-only with local place names is a cheaper
   first step: GeoNames and OSM carry English names for most places.
5. **Featured trails per country** (~½ day each): `npm run data:featured`
   already works anywhere OpenStreetMap does. Just add entries.
6. **Privacy:** EU users' locations fall under GDPR. OffGrid keeps GPS on
   the phone, but uploaded hazards/photos carry positions: add a privacy
   notice and data deletion before an EU launch.

**Suggested pilot:** one English-friendly, well-mapped country first:
**Switzerland** (best open trail data, `sac_scale` everywhere, swisstopo) or
the **UK** (English, OS open data, Lake District / Snowdonia). About a week:
steps 1–3 and 5 for that country, English only. Then Japan as the first
Asian country (excellent OSM coverage, GSI data), which also brings in
step 4.

## Decisions made

| Date | Decision | Why |
| --- | --- | --- |
| 2026-11-18 | Every bug fix needs a regression test (Ironhide protocol) | Fixed bugs must not come back |
| 2026-11-19 | Hazards verified Waze-style (confidence from nearby confirmations, decaying over time) | Single reports are unreliable; trails change |
| 2026-11-19 | 1.0.0 baseline; every change logged in `CHANGELOG.md`; `npm run changes` catches unlogged edits | Files get edited by several people and AI tools |
| 2026-11-19 | **Code on GitHub** (project lead's personal account for now) | Move to an Organization only if the project outlives the class |
| 2026-11-19 | **Project lead is release owner.** Classmates send changes; lead and Claude review them together and decide what goes in which release | One person decides, so releases stay coherent |
| 2026-11-19 | **iOS and Android via Expo / Expo Go** | Fastest path to a live demo on both, free |
| 2026-11-19 | **Easiest free sign-in** (Supabase anonymous) | Class project, not a product |
| 2026-11-19 | **Free and open-source only** for hosting and tools | No budget |
| 2026-11-19 | **Pilot: Wellesley, MA trails** | Near Babson; the team can field-test them |
| 2026-11-19 | ~~Hazards need 3 different hikers before anyone sees them~~ (replaced the same day, below) | — |
| 2026-11-19 | **Hazards are shown from the first report, with a confidence tier:** very low (1–2 hikers), low (3–<5), medium (5–<10), high (10+). On-the-spot GPS reports count more than no-GPS ones; "not there" and time lower it. Same type within ~200 ft = same hazard. Implemented | Hikers see possible hazards early, and the label tells them how much to trust it |
| 2026-11-19 | **Phones:** 3 iPhones + 1 Android on the team. **Add a demo-only "simulate another hiker" button** | Test and demo multi-hiker features when not everyone is around |
| 2026-11-19 | **Field-test trails: not locked in yet** | Team will look up the candidates first |
| 2026-11-19 | **No AI-usage disclosure needed** in the app (it's an AI class) | — |
| 2026-11-19 | **Blur all faces, especially children's.** If faces are a large part of the photo, reject it and ask the hiker to retake it without people. Landmark photos never need people in them | Privacy |
| 2026-11-19 | **Ready-made photo model; no custom training** | Time and complexity |
| 2026-11-19 | **A short disclaimer is enough** for liability (class project) | See wording below |
| 2026-11-24 | **No on-device / offline model training.** Phones only compare photos; shared photos sync when signal returns and are accumulated server-side | Keeps phones simple and private; learning happens centrally from reviewed photos |
| 2026-11-30 | **Featured trails: well-known Massachusetts hikes**, built into the app: Walden Pond (easy), Noanet Peak (easy), Blue Hills / Great Blue Hill (moderate), Mount Wachusett (hard), Middlesex Fells Skyline (hard). Difficulty from real elevation with the Shenandoah formula | People recognise them; an easy / moderate / hard spread shows off ranking; built-in data doesn't depend on OpenStreetMap's busy servers during the demo |
| 2026-11-24 | **Warn hikers not to close the app once offline** (downloads live in memory until real storage exists) | Closing it would lose the trip |
| 2026-11-19 | **Shared ownership**: no fixed roles; anyone can work on anything, and the lead reviews | Small team, short timeline |

**Disclaimer wording (draft):** "OffGrid is a student project. Trail and
hazard information is community-reported and may be wrong or out of date.
Always use your own judgment, carry a paper map, and follow posted signs and
park rules."

## Open questions

| # | Question | Recommendation |
| --- | --- | --- |
| Q-C | **GitHub repo name and visibility.** | Private repo named `offgrid`; add classmates as collaborators. |
