# Performance: where page-load time goes and what lane 1f-3 changed

Owner feedback 2026-11-20, point 7: «Pages load very slowly. Measure where the time goes and really optimise it».
This file records the measurements, the causes found, the fixes and the numbers before and after. The scripts are
in `scripts/perf/`; Integration reruns them on the rebuilt stand (section 6).

## 1. How it is measured

| Script | What it measures |
|---|---|
| `node scripts/perf/page-load.mjs [--runs 5] [--profile desktop\|phone] [--base URL] [--json out.json]` | Real Chromium signs in with the demo users and opens `/`, `/me`, `/me/journal`, a gradebook, `/admin`, `/admin/students`. Per page: TTFB, first contentful paint, «ready» (no skeleton, no `aria-busy`, filled `<main>`), JS files and bytes, the `/api` calls before «ready» and the depth of their chain. «cold» = HTTP cache cleared and disabled, «warm» = second visit with cache. Service workers blocked. Medians over the runs. |
| `python scripts/perf/api_timing.py [--runs 15] [--json out.json]` | Every endpoint those pages call: time through nginx + gateway (`edge`), the service directly (`direct`), their difference (`hops`), p90, the first call (cold JVM after a restart), table and index scans per request in the core database (`pg_stat_user_tables` delta, read-only). |
| `scripts/perf/serve-dist.sh build\|start\|stop` | Serves another web build on `http://localhost:5181` next to the running stand (its own nginx container on the stand network) for an A/B page-load comparison without rebuilding the stand. |
| `node web/scripts/bundle-budget.mjs [dist]` | Part of `npm run build`: the code `index.html` loads before any page (gzip), the number of files, and packages that must not be in it. |
| `python scripts/perf/bundle_pages.py <dist>` | From a `vite build --manifest`: JS files and gzip KB each measured page needs on a cold load (shell + layout + page chunk + their static imports). |

Profiles: `desktop` = no throttling (browser and stand on the same machine, as the owner used it); `phone` = the
Lighthouse mobile profile (150 ms round trip, 1.6 Mbit/s, CPU 4× slower), what a teacher gets on mobile data
between pairs. The stand runs plain HTTP/1.1 on `:8088` (6 connections per host); behind Caddy (LAN, production)
it is HTTP/2.

Machine during the lane's measurements: 16 logical CPUs, 15.4 GB RAM with 0.8–1.9 GB free, other lanes building
at the same time (a Testcontainers run, Vite builds, RabbitMQ of the stand briefly at 500 % CPU once). Every number
below is a median of at least 3 runs; compare only runs taken under the same load. The final before/after on the
rebuilt stand is Integration's (section 6).

## 2. Baseline on the stand (diploma HEAD 08ca0d06, 2026-11-21)

### 2.1 Pages

Milliseconds from navigation start. JS = files / KB transferred on a cold load.

| Page | desktop ready cold / warm | phone FCP cold / ready cold / ready warm | JS cold | API calls / chain |
|---|---|---|---|---|
| `/` | 365 / 274 | 3980 / 4724 / 1417 | 37 / 389 KB | 6 / 2 |
| `/me` | 362 / 310 | 4060 / 5326 / 2317 | 46 / 410 KB | 8 / 3 |
| `/me/journal` | 450 / 360 | 3316 / 3875 / 1719 | 25 / 361 KB | 2 / 2 |
| gradebook | 367 / 315 | 3832 / 4988 / 1798 | 31 / 396 KB | 2 / 1 |
| `/admin` | 429 / 234 | 4928 / 5781 / 2609 | 45 / 405 KB | 10 / 2 |
| `/admin/students` | 580 / 385 | 4196 / 5009 / 2885 | 42 / 389 KB | 4 / 1 |

On the owner's desktop every page is ready in under 0.6 s; the gradebook list (`/me/journal`) is the slowest
because of its endpoint (2.2). On a phone the same pages take 4–6 s cold and 1.4–2.9 s warm. Where the time goes on
a phone, cold (`/me` as the example):

1. 0–2.8 s: the browser downloads and parses the shell (index.html → 16 JS files, 341 KB gzip, about 1.3 MB of
   JavaScript to parse). `zod` and `react-hook-form` (only the password dialog needs them) and `react-day-picker`
   with `date-fns` (only date pickers need them) were in the shell, because the UI barrel `@/components/ui` and the
   user menu pulled them in.
2. 2.8–3.7 s: the page's own chunk.
3. 3.7–3.9 s: `GET /api/public/meta` (semester, week, stand clock). Every page waited for it before asking for its
   own data.
4. 3.9–5.3 s: the page's queries in two or three more round trips (`/api/me` before `/api/me/schedule`).

### 2.2 API (edge = through nginx and gateway; scans = table and index scans per request)

| Endpoint | edge ms | direct ms | hops ms | scans |
|---|---|---|---|---|
| `/api/public/meta` (every page) | 50.3 | 44.1 | 6.2 | 33 |
| `/api/public/groups`, `teachers`, `rooms` | 21–24 | 10–14 | 9–11 | 4.5–6.8 |
| `/api/public/changes`, `bells` | 24 | 18 | 6 | 21–25 |
| `/api/me`, `/api/me/changes`, `/api/capabilities` | 17–19 | 10–11 | 7–9 | 2–9 |
| `/api/me/schedule` | 29.8 | 24.4 | 5.4 | 4.9 |
| `/api/me/journal/gradebooks` (lane 1f-1) | 173 | 175 | – | 169 |
| `/api/me/journal/gradebooks/{id}` (lane 1f-1) | 43.5 | 36.4 | 7.1 | 24.7 |
| `/api/admin/*` of the dashboard and students pages | 13–23 | 7–17 | 5–8 | 0–58 |
| `/api/notify/bindings/me`, `/api/notify/bot` | 14–25 | 9–21 | 4–5 | – |

Outside the journal every endpoint answers in 7–25 ms inside the service. Nginx + gateway add 5–11 ms per call
(the Redis rate limiter itself is 0.14 ms per call: `redis-cli INFO commandstats`). JWT validation is local
(Nimbus with the cached JWKS, no call to auth per request) and `/api/me` resolves the user in 9 scans. The one
outlier on the critical path of every page was `/api/public/meta`: 44 ms and 33 scans, because the header asked
the calendar six separate questions about the same day and each one looked the semester, the parity overrides,
the periods and the bell profile up again.

### 2.3 JVM

| Service | start (all services together) | heap | GC |
|---|---|---|---|
| core | 43.6 s | 512 MB max, about 100 MB used | Serial (ergonomic: container below 1792 MB), 39 pauses, 2.1 s total, max 11 ms since start |
| auth / gateway / notification / importer / scheduler | 18.0 / 8.7 / 37.9 / 44.7 / 42.9 s | as in compose | Serial |

The cold start only matters right after `dev-stack.sh up`; while the owner browsed, the JVMs were warm and GC
pauses were not visible in request times. No JVM flag was changed (section 5).

## 3. What changed

| # | Cause (evidence above) | Fix | Where |
|---|---|---|---|
| 1 | The shell carried code only some pages need (341 KB gzip): the UI barrel re-exports every primitive and the bundler could not drop unused ones | `"sideEffects": ["**/*.css"]` in `web/package.json`: modules of the app are side-effect free except CSS, so unused re-exports are dropped | `web/package.json` |
| 2 | `zod` + `react-hook-form` in the shell for a dialog that is rarely opened | the password dialog is a lazy chunk, preloaded when the account menu opens | `components/shell/UserMenu.tsx` |
| 3 | With `sideEffects` alone the automatic splitting made dozens of tiny shared chunks: 55–98 JS files per page, and desktop cold loads got slower on HTTP/1.1 (§4.1) | shared chunks (`codeSplitting.groups`, taken from develop at the 2026-12-12 merge; they replaced the lane's `vendor`/`icons`/`ui`): `framework` (React, router, query cache; long-lived in the browser cache), `lib` (start-up helpers, hooks, stores), `icons` (lucide, 12 KB), `shell` (header, footer, dialog hosts) and `public` (timetable, home and changes pages in one chunk). The build replaces the code tags in `index.html` with the `#rozklad-boot` list (`app/boot.ts`), which an inline script loads one frame after the static shell is painted, together with the first page of `BOOT_PAGES` | `web/vite.config.ts`, `app/boot.ts`, `app/boot-routes.ts` |
| 4 | Every page waited for its chunk, then for meta, then for its data | at boot `main.tsx` asks for meta (`prefetchPublicMeta`) and takes the first page's data that `index.html` already requested (`warmBootQueries`); `prefetchBootProfile` adds only `/api/me`, on cabinet pages with a live token. All run in parallel with the page chunk, and pages read the same cache keys | `main.tsx`, `api/meta.ts`, `api/boot-warm.ts`, `app/bootPrefetch.ts`, `api/me.ts` |
| 5 | Meta: 23 SQL statements, 33 scans per call | `CalendarQueryService.moment` reads the day once; `PublicMetaMomentIT` proves the same answers as the single-question methods and a budget of 10 statements | `calendar/internal` |
| 6 | Nothing stopped the shell from growing again | `bundle-budget.mjs` in `npm run build` (reads the `#rozklad-boot` list plus the heaviest boot route, and fails if it finds no shell scripts): shell ≤ 285 KB gzip JS, ≤ 35 KB CSS, ≤ 20 files, no `zod`, `react-hook-form`, `react-day-picker`, `recharts`, `@dnd-kit`, `date-fns` | `web/scripts` |
| 7 | Wave 3 (Integration 3, 2026-12-12): nine new route files pushed the shell to 285.7 KB, over the 285 KB budget; the shell also carried `vaul` (the bottom-sheet library) for the «Ще» sheet and the phone «⋯» sheet, which a desktop never opens and a phone opens only on a tap | `MoreSheet` (bottom tabs) and `ActionSheet` (`MoreMenu`) are lazy chunks, mounted on the first tap and preloaded on `pointerdown`; `vaul` is its own `Drawer` chunk. Shell 285.7 → 273.8 KB gzip, still 9 files | `components/shell/BottomTabBar.tsx`, `components/ui/MoreMenu.tsx` |

## 4. After (lane measurements)

### 4.1 JS per page (`bundle_pages.py`, gzip KB / files; same sources, three builds)

| Page | before (diploma) | `sideEffects` only | final (sideEffects + groups) |
|---|---|---|---|
| shell | 340.7 / 16 | 252.9 / 41 | 274.0 / 13 |
| `/` | 375.9 / 36 | 299.0 / 75 | 305.8 / 33 |
| `/me` | 394.0 / 45 | 342.4 / 86 | 346.5 / 40 |
| `/me/journal` | 352.2 / 24 | 270.5 / 55 | 285.5 / 21 |
| gradebook | 385.2 / 30 | 360.0 / 73 | 355.8 / 25 |
| `/admin` | 389.7 / 44 | 322.3 / 76 | 330.0 / 32 |
| `/admin/students` | 373.9 / 41 | 386.4 / 97 | 366.6 / 32 |

The intermediate build is kept in the table on purpose: it had the fewest bytes, but in the browser it was slower
on a cold desktop load (one A/B round of 3 runs, `/` 446 → 696 ms, `/admin/students` 779 → 1164 ms), because 75–98 requests over
six HTTP/1.1 connections cost more than the saved kilobytes. The final build has fewer bytes and fewer files than
before on every page.

### 4.2 Pages, A/B against the same running stand

Both builds served by `serve-dist.sh` on `:5181` (same nginx config, same backend: the stand), alternated
after → before → after, two rounds of 3 runs each; medians of the rounds. Milliseconds. «API chain» = how many
round trips the page's `/api` calls needed one after another.

Desktop:

| Page | cold FCP | cold ready | warm ready | API chain (warm) |
|---|---|---|---|---|
| `/` | 384 → 332 (−14 %) | 477 → 442 (−7 %) | 331 → 300 (−9 %) | 2 → 2 |
| `/me` | 462 → 412 (−11 %) | 646 → 529 (−18 %) | 394 → 401 (+2 %) | 3 → 3 |
| `/me/journal` | 460 → 296 (−36 %) | 1031 → 712 (−31 %) | 576 → 456 (−21 %) | 2 → 2 |
| gradebook | 424 → 338 (−20 %) | 639 → 484 (−24 %) | 342 → 296 (−14 %) | 1 → 2 |
| `/admin` | 576 → 464 (−19 %) | 666 → 536 (−20 %) | 444 → 380 (−14 %) | 2 → 2 |
| `/admin/students` | 686 → 446 (−35 %) | 796 → 522 (−34 %) | 490 → 349 (−29 %) | 1 → 2 |

Phone profile:

| Page | cold FCP | cold ready | warm ready | API chain (warm) |
|---|---|---|---|---|
| `/` | 4788 → 4232 (−12 %) | 5776 → 5145 (−11 %) | 2770 → 2110 (−24 %) | 3 → 2 |
| `/me` | 4588 → 4394 (−4 %) | 5932 → 5352 (−10 %) | 3212 → 2256 (−30 %) | 4 → 3 |
| `/me/journal` | 3988 → 3468 (−13 %) | 4857 → 4165 (−14 %) | 2560 → 2112 (−18 %) | 2 → 2 |
| gradebook | 4204 → 3894 (−7 %) | 5668 → 5351 (−6 %) | 3242 → 2655 (−18 %) | 2 → 2 |
| `/admin` | 4986 → 4326 (−13 %) | 5738 → 4814 (−16 %) | 2762 → 2142 (−22 %) | 3 → 3 |
| `/admin/students` | 4910 → 5058 (+3 %) | 6030 → 6132 (+2 %) | 3250 → 3529 (+9 %) | 2 → 2 |

Reading it:

- Every page but one is faster on both profiles; the warm phone visit (the common case: code already cached) gains
  18–30 %. `/admin/students` on the phone profile is within the noise of this machine (its JS is 374 → 367 KB, the
  page needs `react-hook-form` and `zod` for its forms either way); on desktop it gained 34 %.
- The chain stays 2–3: meta now starts at about 130–230 ms instead of 270–530 ms (in parallel with the page chunk)
  and `/api/me` with it on `/me`, so the page's own calls start earlier. On the gradebook and the students page
  meta now finishes before the page's call starts, which the metric counts as one more step; the page's own call
  still starts earlier than before (gradebook read at 321 ms instead of 472 ms in the desktop cold waterfall).
- Phone cold loads stay at 4–5 s: three quarters of it is downloading and parsing about 300 KB of gzip JavaScript
  over 1.6 Mbit/s with a 4× slower CPU. The next large step would be fewer KB per page (React itself is 60 KB), a
  real HTTP/2 connection (Caddy) and the route-level data prefetch from §5.
- The intermediate `sideEffects`-only build (§4.1) was slower on desktop than before; it is not shipped.

The core change (`/api/public/meta`, 23 → 10 statements) is verified by `PublicMetaMomentIT`; its effect on the
stand needs the rebuilt core image (§6).

## 5. Examined and not changed

- **Gateway and nginx hops** (5–11 ms per call): the rate limiter is cheap, filters do no I/O, nginx → gateway
  connections are not kept alive (`proxy_pass` with a variable) but a TCP connect inside the Docker network costs
  well under 1 ms. A phone round trip is 150 ms, so this is not where the seconds go. A profile of the gateway
  under a quiet machine is the next step if it ever matters.
- **Cold JVM start / AppCDS.** A useful AOT or CDS archive needs a training run that starts the Spring context,
  which needs PostgreSQL and RabbitMQ; the Docker build has neither, and a training run against the stand's
  database belongs to Integration (it restarts the stand). Heap and GC show no pressure (2.3). Recommendation for a
  later pass: `-XX:AOTCacheOutput` training with `-Dspring.context.exit=onRefresh` in a one-off compose run, then
  `-XX:AOTCache` in `JAVA_TOOL_OPTIONS`, measured with `api_timing.py` (`first` column) right after `up`.
- **Precompressed static files** (`gzip_static`): nginx compresses each asset once per client (hashed files are
  cached for a year), so the saving is CPU on the stand, not user-visible time.
- **The gradebook list and read** (`/api/me/journal/**`): lane 1f-1 owns them (target < 80 ms / < 150 ms).
- **Route-level data prefetch** (for example the gradebook read in parallel with the gradebook chunk): needs a
  query-options export from `api/gradebook.ts`, which lane 1f-2 owns in this wave; requested in the handoff.

## 6. Integration: rerun on the rebuilt stand

With nothing else building (`docker stats` quiet), after `dev-stack.sh up` + seed:

```bash
python scripts/perf/api_timing.py --runs 15 --json /tmp/api-after.json        # «first» column right after up
node scripts/perf/page-load.mjs --runs 5 --json /tmp/pages-desktop.json
node scripts/perf/page-load.mjs --runs 5 --profile phone --json /tmp/pages-phone.json
```

Compare with section 2 and fill the «stand after» rows here. `/api/public/meta` should show about 10 statements
(`PublicMetaMomentIT`) and fewer scans than 33.

### 6.1 Stand after (Integration 1f, 2026-11-21)

Rebuilt stand (all 1f lanes merged, core with `jit=off`, `DatabaseSessionSettingsIT`), seeded, stand time
2026-11-20 10:00. **The machine was not quiet**: another project's JVM and MySQL ran next to the stand (MySQL at
18–50 % CPU, 0.5–2.2 GB RAM free), so absolute times are noisier than the baseline and only the structural numbers
(statements, scans, bytes, files) compare cleanly.

| Measure | Baseline (§2) | After | Comment |
|---|---|---|---|
| `/api/me/journal/gradebooks` (teacher list) direct / edge | 175 / 173 ms, 169 scans | 50–71 / 65–79 ms, 50–112 scans | the set-based list of 1f-1; on a loaded machine still 2.5–3.5× faster |
| `/api/me/journal/gradebooks/{id}` direct | 36 ms | 40–58 ms | now carries topics, colours and the scale; within noise of the load |
| `/api/public/meta` statements | 23 | 10 (`PublicMetaMomentIT`) | direct 23–66 ms under load (curl 12 calls: median ~38 ms) |
| Shell JS (gzip) | 341 KB / 16 files | 274.7 KB / 13 files | `bundle-budget.mjs` in `npm run build` |
| JS per page on a cold load | 361–410 KB, 25–46 files | 294–378 KB, 22–41 files | the gradebook carries 1f-2's grid features and is still lighter (396 → 370 KB) |
| Desktop cold «ready» `/me/journal` / gradebook | 450 / 367 ms | 323–468 / 442–740 ms | two runs a few minutes apart; the spread is the machine |
| Phone profile cold «ready» (all six pages) | 3.9–5.8 s | 3.9–6.3 s | not comparable under this load; the lane's alternated A/B (§4.2) remains the evidence |

Not concluded: the phone-profile gradebook (warm 3.7 s vs 1.8 s baseline) needs a rerun on a quiet machine before
anyone reads it as a regression of the 1f-2 grid; desktop numbers of the same page moved between 442 and 740 ms in
two runs ten minutes apart.
