# OffGrid demo script

*Go off grid. Never out of reach.*

**The one-line pitch:** *Strava records your hike, AllTrails finds it. OffGrid gets you
through it when there's no signal.*

A 6–7 minute live demo, plus a 2-minute version and backup plans. Every
click below exists in the app today. **Bold** = what you click, *italics* =
what you say.

---

## Before class (10 minutes, with Wi-Fi)

1. On the laptop: `npm install` (once), then
   ```bash
   npm run preview -- --minutes 90
   ```
   Open <http://localhost:8080> in **Chrome** (voice input needs Chrome or Edge).
2. Warm up the live map servers so the "near Worcester" search is instant
   (OpenStreetMap answers are cached for 30 minutes):
   ```bash
   npm run osm:check
   ```
   Then in the app, tap **A medium hike under 5 miles near Worcester** →
   **Plan it** once, and reload the page.
3. Allow the microphone when Chrome asks. Test **🎤 Speak** once in the room.
4. For "Where am I?": open Walden Pond's gallery, tap a photo, **View on
   Wikimedia Commons**, save it to the desktop. Better still, take a phone
   photo of the laptop screen showing it (a *different* picture of the same
   place is the honest test).
5. Zoom the browser to 110–125% so the back row can read it. Close other tabs.
6. Reload the page right before you start (downloads live only in the open
   page, which is part of the story).

---

## The demo (6–7 minutes)

### 1. The problem (30 s): landing page

*"Raise your hand if you've lost signal on a hike. Most trail apps, Strava
included, are built to record your activity and share it. The moment the bars
disappear, the things you actually need — where am I, what's ahead, how do I
get back — get shaky. OffGrid is built for that moment."*

Point at the four promises on the landing page. **I understand, let's go**.

### 2. Plan it like you'd say it (60 s)

**🎤 Speak**, and say: *"I'm hiking Walden Pond this Saturday."*
(Backup: tap the **I'm hiking Walden Pond this Saturday** chip, then **Plan it**.)

*"No menus, no filters. I said a place and a day. It found the trail,
downloaded it, and checked that it's ready."*

On the **✅ You're ready to hike** card, point at:
- **Photos** of the trail, saved on this device.
- **The checklist**: map, side trails, places, photos, terrain, hazards.
- **Saturday's forecast**: *"It knows I said Saturday, so it saved
  Saturday's forecast, and it still reads offline."*

Tap **Got it**.

### 3. Know what you're walking into (60 s)

Scroll to **Reference photos → Through the seasons**.
*"Photos online are mostly sunny summer days. In December you want to see
December. These are real, credited photos of this trail, balanced by season."*
Tap the **❄️ Winter** tile, then **All** again.

Scroll up to the map. *"A real terrain map: contours, shading, water, a scale
bar and the height profile. It's all on the device."* Tap a purple place
marker to show its photos.

### 4. Lose signal (the core moment, 90 s)

Tap **🧪 Go offline** (top right). *"I've just cut this app off from the
internet. Watch the counter: requests blocked, zero sent."*

Tap **🧪 Simulate hike**. *"This stands in for walking the trail. Progress,
miles left and an arrival time, from GPS alone. No data needed; GPS works
without a cell signal."*
Tap **↩︎ Back to start**. *"If I wander off or get turned around, here's the
way back."*

### 5. Help the next hiker (60 s)

Tap **⚠️ Report a hazard** (under the trail name). During the simulated hike
it drops the pin where you are; otherwise it says "Tap the trail on the map
where the hazard is" (tapping the trail line works any time too). On the
**Report a hazard here** card, pick
**How bad?**, then tap what it is (e.g. the downed tree): it's reported.
*"I'm offline, so it's saved on the phone and sent the moment I'm back in
signal. Other hikers get asked 'Still there?' when they pass, Waze-style, so
a report gains or loses confidence and old ones fade."*
Under **Hazards** (right below the map), tap **Demo: simulate another hiker** to show the confidence go up.

**Near Babson (the season switch).** Say **"Hiking places near Babson
College"** → the list starts with **Hemlock Gorge & Echo Bridge** (built in)
→ tap **Plan this** (or say "Hemlock Gorge"). Or go straight there: **"I want
to hike Hemlock Gorge near Babson College this Saturday"** → winter photos;
then **Plan a different hike** → **"…in April"** → spring photos. Hemlock
Gorge is built in, so it opens instantly; the *list* still asks the map
servers for the other nearby paths, so run that prompt once beforehand. Say
"Babson College", not just "Babson" (that's a place in Gloucester). Hemlock
Gorge has spring and winter photos only.

### 6. "Where am I?" with no GPS (45 s)

Walden's download has reference photos for 7 places, including **Thoreau's
cabin replica** and the **Visitor Center** (next to each other), the **cabin
site** (posts, cairn, quote sign) and the **Pond Path**.

**Where am I? → Choose a photo** → a photo of the cabin replica.
*"In a canyon or deep woods GPS can be weak. Take a picture and OffGrid
compares it with the reference photos it downloaded, all on the phone, and
tells you where you most likely are."* It answers in plain words:
**Confident**, **Mildly confident** or **Not sure yet**, never a made-up
percentage.

**Teach it (30 s, the "it learns" moment).** Choose a photo of a random spot
on the trail. It says **Not sure yet** (it won't fake confidence). Tap
**🧠 Know where you are? Teach it → Pond Path** (if it guessed, the button
says **Wrong place? Teach it**). Choose a second photo of the same spot: now
it says **Probably Pond Path**, next to "your earlier photo".
*"When it's not sure, you tell it once and it learns that spot, right on the
phone with no internet. Share the photo and the next hiker gets it too."*
Have two different photos of the same spot ready (not the same file twice).
Honest expectation: a photo very like a reference photo (same landmark, similar
angle) is recognised; a new angle of a place often comes back "Not sure yet",
which is exactly when Teach it helps. Rehearse with your actual photos.

### 7. Safety (30 s)

Tap **🆘 SOS**. *"Your last GPS position, ready to read out to 911 or text,
still offline."* **Close**.

### 8. Back in signal (20 s)

Tap **Back online**. *"Everything I did offline syncs now: the hazard
report goes up for the next hiker."*

### 9. Close (30 s): why not Strava or AllTrails? (table below)

*"Strava is great at recording and sharing workouts. AllTrails is great at
finding trails and reading reviews. Both put offline maps behind a
subscription, and neither can tell you where you are from a photo, or ask
the hikers ahead of you whether that washout is still there. OffGrid is built
around the time without signal: the whole trip in one free download, a photo
check when GPS is weak, and hazards confirmed by other hikers. Go off grid.
Never out of reach."*

---

## 2-minute version

1. **I'm hiking Walden Pond this Saturday** chip → **Plan it** → ready card
   (photos, checklist, Saturday's forecast).
2. **Go offline** → counter at 0 sent → **Simulate hike** (progress and
   arrival time) → **Back to start**.
3. Tap the trail → pick how bad and what it is → *"syncs when you're back"*.
4. **SOS** → last position, offline. Close with the Strava/AllTrails line.

---

## OffGrid vs. Strava vs. AllTrails (for the closing slide)

| | **Strava** | **AllTrails** | **OffGrid** |
|---|---|---|---|
| Built for | Recording and sharing workouts (segments, kudos, PRs) | Finding trails: huge trail database, reviews, photos | Getting through a hike with no signal |
| Offline | Offline routes for **subscribers** (~$80/yr) | Offline maps in **Plus** (~$36/yr); bigger "Offline Areas" too | **Free, no account**: map + terrain, places, reference photos, forecast and hazards in one download |
| Planning | Route builder, heatmaps (subscribers); route search | Filters and search; AI "custom routes" in **Peak** (~$80/yr) | Say it like you'd tell a friend: *"a medium hike under 5 miles near Worcester"*. Picks up the day for the forecast and the season's photos |
| Off-route | Off-route alerts (subscribers) | Wrong-turn alerts (Plus) | Progress, arrival time and **Back to start**, free |
| No GPS / weak GPS | — | — | **"Where am I?"**: match a photo against the trail's reference photos, on the phone |
| Trail conditions | — | Written reviews; "real-time" condition overlays in Peak | **Structured hazard reports**: passing hikers are asked "Still there?", confidence rises or fades, works offline and syncs later |
| What it looks like | Photos on people's activities | Lots of user photos, mostly sunny days | Credited photos of the trail **balanced by season**, saved for offline |
| Safety | Beacon shares live location (needs data) | Live activity sharing (Plus) | SOS screen with your last GPS fix, works offline; "Tell a friend" message before you go |
| Ready check | — | — | A **"Ready to hike"** checklist confirms everything was saved before you lose signal |

**How to position it (if asked "isn't this just AllTrails?"):** AllTrails is the
closest competitor and the one to respect: millions of trails and reviews,
offline maps and wrong-turn alerts for subscribers, and AI route building in
Peak. OffGrid doesn't try to out-catalogue it. The difference is what
happens *after* the signal drops. A photo can confirm where you are, hazard
reports are structured and confirmed by the hikers behind you (not buried in
reviews), and the trip is checked complete before you go. It's free, so the
safety features aren't the paid tier.

*Be fair if asked:* Strava and AllTrails have far more users, trails and
device support (Garmin, Apple Watch); Strava added off-route alerts, route
search and an offline mode in 2026. OffGrid is a class project covering New
England and New York today.

Sources (checked 2026-12-03). Strava:
[T3, June 2026](https://www.t3.com/us/active/strava-hiking-update-0626) ·
[the5krunner, June 2026](https://the5krunner.com/2026/06/12/strava-hiking-features-ipo/) ·
[Wareable, offline routes for subscribers](https://www.wareable.com/sport/strava-update-route-discovery-mapping-tools-offline-route-navigation-subscribers) ·
[9to5Mac, Oct 2026](https://9to5mac.com/2026/10/22/strava-revamps-route-discovery-with-smarter-search-offline-improvements-more/) ·
[TechRadar, Beacon](https://techradar.com/news/one-of-stravas-most-important-tools-is-now-free-for-everyone).
AllTrails:
[AllTrails help: premium membership benefits](https://support.alltrails.com/hc/en-us/articles/43589223010708-The-benefits-of-AllTrails-premium-membership) ·
[AllTrails press: Peak](https://www.alltrails.com/en-gb/press/alltrails-expands-membership-offering-with-alltrails-peak) ·
[TechCrunch: Peak, $80/yr, AI routes](https://techcrunch.com/2025/05/12/alltrails-debuts-a-80-year-membership-that-includes-ai-powered-smart-routes) ·
[Popular Science: Peak](https://www.popsci.com/gear/alltrails-peak-subscription-hiking-app/).
Prices are from 2025 US sources and vary by region, so say "a paid tier"
rather than quoting exact prices. Beacon's free/paid status has also changed
over time, so leave its price out.

---

## If something goes wrong

| Problem | Do this |
|---|---|
| Voice doesn't hear you | Tap an example chip instead; say *"same thing, typed"*. |
| A live search ("near Worcester") is slow | Stick to the five featured trails in the list: they're built in and need no outside servers. |
| A photo doesn't load | Photos come from Wikimedia; it's the venue Wi-Fi. Move on; the checklist shows what's saved. |
| "Where am I?" picks the wrong place | *"It gives its confidence and asks you to confirm; it never moves you on its own."* Tap the right place. |
| Page reloads / you closed the tab | That's the "keep OffGrid open" warning in action; re-plan Walden (10 s). |
| Wrong screen | **← Plan a different hike** (top) always goes back. |

## Likely questions

- **Does GPS really work without signal?** Yes. GPS comes from satellites;
  the phone only needs data for maps, which OffGrid downloads ahead.
- **Where does the data come from?** OpenStreetMap (trails), USGS elevation
  via OpenTopoData, Open-Meteo (weather), Wikimedia Commons (photos, credited).
  Free and openly licensed.
- **Is "Where am I?" AI?** A fast on-device image fingerprint compared with
  the trail's reference photos, not a cloud service. **Teach it** is learning
  by example: your corrected photo becomes a new reference for that place, so
  what it compares against grows; the fingerprint itself isn't retrained. A
  trained on-device model is on the roadmap (`docs/architecture.md`).
- **Isn't this AllTrails?** See "How to position it" above: same starting
  point (find a trail), different job (the hours without signal), and free.
- **Why not just a screenshot of the map?** No progress, no way back, no
  hazards, no photo check, no forecast, and no record to sync.
- **What's next?** A native phone app (this is the web build), more regions
  (`ROADMAP.md`), and photos from more sources.
