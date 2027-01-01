# Campus OS — working notes for Claude Code

Personal academic organizer for Reece Broderick (Cedarville University,
`reecebroderick@cedarville.edu`). Deployed at
`https://campus-os-mocha-pi.vercel.app`. Repo: `thommy-sadlydead/campus-os`.

**Start with [README.md](README.md)** for the full feature narrative,
setup steps, and data architecture — it's kept current and is the real
spec/changelog. This file is the shorter, denser complement: conventions,
operational gotchas, and things that aren't obvious just from reading the
code.

## Critical: this is a live production database

There is **no dev/prod split in the deployed app**: every push to `master`
is built by Vercel against production's `DATABASE_URL` (Prisma Postgres; its
value lives only in Vercel's environment variables). **Which database a
local run uses depends on the local `.env`, so check before anything that
writes.** As of Nov 16, 2026 this Mac's `.env` points at a throwaway
Postgres in Docker (`campus-os-verify-db`, `127.0.0.1:55432`), so `npm run
dev`, a local `npm run build` and the scripts touch only that. Production is
`db.prisma.io` (direct) and `pooled.db.prisma.io` (pooled): if `.env` names
either, you're on production. See the host without the password with
`grep ^DATABASE_URL .env | sed -E 's#//[^@]*@#//***@#'`. There are no
`prisma/migrations/` — schema changes go out via `npx prisma db push`, and
**`npm run build` runs `next build`, then `scripts/check-build.mjs` (stops a
build in which Next.js 15 lost one of a page's components; building again
fixes it), then `prisma/pre-push.sql`, then `prisma db push --skip-generate`**, so a normal build applies pending schema
changes to whatever database `DATABASE_URL` names, which on Vercel is
production (compiling first means a build that fails to compile never
touches the database). Those two schema steps run from
`scripts/db-push.sh` on Prisma Postgres's direct host (`db.prisma.io`, which
`DATABASE_URL` names), while the app itself runs on the pooled host
(`pooled.db.prisma.io`, same user and password), which can't run schema
changes: `src/lib/db-url.ts` switches it at runtime and caps each
serverless instance's pool (`DATABASE_POOLING=off` undoes the switch). The
app talks to it through node-postgres (`@prisma/adapter-pg`, the
`driverAdapters` preview feature, `src/lib/prisma.ts`), not Prisma's own
engine: in PgBouncer's transaction mode the engine needed `pgbouncer=true`,
which took about four round trips a query (40-48 ms from Vercel, measured
Nov 9, 2026) against one for node-postgres (8 ms). Scripts run with plain
`node`/`tsx` (`scripts/sync-canvas.ts`, `prisma/seed.ts`) still use the
engine directly, which is fine. On Nov 5, 2026, five students signing in at once took the site
down with "too many connections" on the direct host, which allows only a
handful; the shell's nav links also stopped prefetching then, and still
don't (`src/components/ShellLink.tsx`). A tap answers at once anyway: the
frame (`src/components/ShellChrome.tsx`) swaps the page for placeholders
while the next one renders. **Don't add a `loading.tsx`**: with one, Next.js
15 left the page stuck after any `<form action>` save (saved, but not shown
until the next navigation), which shipped in 435acf8 on Nov 9. On Nov 6 the
pooled host didn't answer for a few seconds and two page loads failed, so every
query now retries when it couldn't connect at all (`src/lib/db-retry.ts`) and
`src/app/error.tsx` replaces Next.js's bare "Application error". Real users exist in
the production database today (`reecebroderick@cedarville.edu` is the primary
one, plus a few others) with real Canvas-synced data. Treat any schema
change or data-touching script against it accordingly — verify against a
throwaway class/record when possible, not by mutating a real user's rows
directly, and always run `npx prisma validate` before `db push`.

**Backups** (checked Nov 16, 2026): production is `prisma-postgres-aero-book`
on Prisma Postgres's Starter plan, which takes automatic snapshots several
times on busy days (gaps up to about a day when quiet) and keeps 7 days
(Business keeps 30). Restore from Prisma's console (Vercel → Storage → the
database → Open in Prisma Postgres → Backups): into a new database, or over
the existing one, which is what keeps Vercel's connection strings working.
There is no point-in-time restore.

**Offsite copy** (set up Nov 16, 2026; `.github/workflows/db-backup.yml`,
`scripts/backup-db.sh`, `scripts/restore-db-backup.sh`): every night at
07:17 UTC (GitHub runs it late at times) a workflow dumps production with
`pg_dump`, encrypts the dump with `age` and keeps it as an artifact of the
run: 90 days for Sunday's and manual runs, 14 days otherwise. It needs one
repo secret, `BACKUP_DATABASE_URL`: a connection string made just for this in
Prisma's console (Connection strings), for the *direct* host
(`db.prisma.io`), so it can be revoked alone. **This repo is public, so
anyone can download its artifacts and read its logs.** That's why the file is
encrypted to a public key (`scripts/backup-recipient.txt`) whose private key
exists only offline, and why the scripts print nothing from the database. Don't
switch to a passphrase kept in a secret, don't upload a plain dump, and don't
print anything from the database in that workflow. The private key is
`~/campus-os-backup-key.txt` on Reece's Mac (made Nov 24, 2026) and should
also be in a password manager: **lose it and every backup is unreadable.** To
rotate it, run `age-keygen`, replace the line in `backup-recipient.txt`, and
keep the old key for the older backups. That has already happened once: the
first key (made Nov 16, 2026) existed only on the old Mac and was lost with
it, so it was replaced on Nov 24, 2026. Offsite backups made before that are
encrypted to the lost key and can't be read unless it turns up (Prisma's own
snapshots don't depend on it). The job goes red when it fails
(GitHub emails the person who last edited the schedule). Nothing catches it
not running at all (GitHub stops scheduled workflows after 60 days with no
repo activity; UptimeRobot's heartbeat monitor is paid), so glance at the
Actions tab.

**Restoring from the offsite copy:** download the run's artifact (Actions →
Nightly database backup → the run → `campus-os-db-<time>`, a zip holding a
`.dump.age`), make a NEW empty Prisma Postgres database, then
`sh scripts/restore-db-backup.sh FILE.dump.age ~/campus-os-backup-key.txt
"<the new database's direct URL>"` (needs `pg_restore`, `psql` of at least
the server's major version, and `age`). It refuses a database that already has
tables, so it can't overwrite anything. Check the data, then point Vercel's
`DATABASE_URL` at the new database. Rehearsed twice. Nov 16, 2026 against a local Postgres 16: backup, restore, and
all 35 tables with identical row counts; it refuses an empty database, a
non-empty target and a wrong key. Nov 19, 2026 against a real production
backup (the unattended nightly run, made by Postgres 17.2): decrypted with the
saved key, restored by `restore-db-backup.sh` into a throwaway Postgres 17 in
Docker, 35 tables, 96 indexes and 40 foreign keys, and `prisma migrate diff`
against `prisma/schema.prisma` reported no difference. The scratch database
and every decrypted copy were deleted afterwards. To rehearse again, restore
into a scratch container the same way; the dump's header shows which Postgres
major version to use (`head -c 600 db.dump | strings`).

If a `db push` reports a possible data-loss warning, don't reflexively add
`--accept-data-loss` — check what it actually means first (e.g. a new
nullable column can never lose data even though Prisma warns generically
about any new unique constraint). Non-interactive `db push` (the Vercel
build) *fails* on those warnings, so a unique index on a table that already
has rows goes in **`prisma/pre-push.sql`** instead: idempotent SQL the build
runs first, creating the index under the exact name Prisma would use, so
`db push` then finds nothing to do. Get the name and SQL from `npx prisma
migrate diff --from-schema-datamodel <old schema> --to-schema-datamodel
prisma/schema.prisma --script`, and before shipping, run the whole build
against a local copy of the current schema with rows in it (old schema →
`db push`, insert data, then `npm run build` with `DATABASE_URL` pointed at
it) and confirm `prisma migrate diff --from-url … --exit-code` is clean
afterwards. Remember the old deployment keeps serving while the build runs,
so a schema change must not break the code that's live (dropping a column
it reads, say) — make it additive, or tolerate a short window.

## Tech stack

Next.js 15.5.31 (App Router, Server Actions), React 19, Prisma 5.22 (through
`@prisma/adapter-pg` and `pg`) +
PostgreSQL, Zod, Tailwind (no typography plugin — manual `[&_x]:`
child-selector utilities in `src/lib/markdown.ts`'s `MARKDOWN_CLASSNAME`),
Vitest (`environment: "node"`). `@anthropic-ai/sdk@1.6.0` (upgraded from
0.32.1 on Nov 5, 2026 for the study assistant; the older call sites
compiled unchanged). Auth is homegrown email/password + session cookies,
no third-party auth.

## Design system (monochrome editorial, Nov 6, 2026)

- **Tokens** live in `src/app/globals.css`: off-white `--bg` #F2F2F0, black
  `--ink` #0A0A0A, warm gray `--ink-faint` #6B6B66 for labels, `#DCDCD8`
  hairlines with a soft `shadow-card` under every `.card` (Nov 9, 2026:
  Reece found the hairline-only, lighter-gray first pass hard to see, so
  don't fade them back), and one accent, red-orange `--accent`
  #FF4D2E, used only for urgency, the NOW marker and recording. The old
  `accent-ink`/`accent-soft` (links, highlights) now map to ink and a
  neutral fill; the old gradient vars are solid ink. Dark mode inverts it
  (#111 page, #1C1C1E cards).
- **The logo is black and white everywhere** (Nov 24, 2026): a white cap
  on an ink (#0A0A0A) tile. Copies to keep in step: `LogoMark` in
  `src/components/Logo.tsx` (flips in dark mode), the PNGs
  (`src/app/icon.png`, `src/app/apple-icon.png`, `public/icons/`, the iOS
  `AppIcon` and `LaunchIcon`, `chrome-extension/icons/`,
  `chatgpt-plugin/assets/` plus its `brandColor`, `claude-plugin/assets/`),
  `native-shell/offline.html`, `src/app/opengraph-image.png` (the link preview)
  and `logoMark` in `scripts/connect-videos/cw.js`. The PNGs were recolored
  from the old brown-orange files at the same sizes; there's no source SVG
  for them. Bump `CACHE_VERSION` in `public/sw.js` when an icon changes.
- **`.theme-inverse`** flips a block to the opposite palette (the black
  cards: Ask, the featured class tile, the tab bar); everything inside keeps
  using text-ink etc.
- **Type**: Inter with optical sizing (`--font-inter`), tight negative
  tracking on headings, `.display-num` for giant numbers, labels as
  `.eyebrow` (11px uppercase, +6% tracking). One card radius (20px, `xl2`),
  pills for chips and buttons; `.badge-urgent` / `.badge-soon` /
  `.badge-later` for status as text.
- **Today** is `src/components/dashboard/TodayBoard.tsx`, kept quiet since
  Nov 9, 2026 (the first version read as busy, five phone screens): a
  headline of what's due today, one status line, a black "What should I
  do now?" button, the overdue work folded into one black red-dot card,
  then each section's rows in one white card, with no per-row badges.
  Every count on it is of rows (an assignment's steps count separately);
  the risk text says "assignments" when it counts those. Free time is
  logged on Schedule. Account is a list of rows that open in place
  (`src/components/ui/SettingsRow.tsx`; `/account#features` opens one).
  `haptic()` in `src/lib/native-app.ts` uses `ios/App/App/HapticsPlugin.swift`
  from app build 1.3 on.
- **Older iPhones** (the app allows iOS 15): Safari before 16.4 can't read a
  pattern with a lookbehind (`(?<=`, `(?<!`), and one in browser code stops
  every page that loads it. That's why `overrides` in `package.json` holds
  `mdast-util-gfm-autolink-literal` at 2.0.0; `tests/older-iphones.test.ts`
  checks the packages that draw notes.
- **Local preview**: `next dev` crashes on Today, class pages and Schedule
  ("reading 'call'", a client module missing from the page chunk; it happens
  at older commits too), and `next dev --turbopack` serves stale Tailwind
  CSS. Check pages with `next build && next start` instead.

## Conventions worth matching

- **String fields, not Prisma enums**, everywhere a fixed set of values is
  needed (`Assignment.status`, `Email.category`, `ClassMaterial.syncStatus`,
  etc.) — a SQLite-era decision (enums aren't supported there) that's kept
  for consistency even though the app is Postgres now. Each field's valid
  values are documented in a comment above the model in
  `prisma/schema.prisma`, and mirrored as a TS union type in the relevant
  `src/lib/*.ts` file — always add both when introducing a new status value.
- **Minimal dependencies, hand-roll small things.** PDF/OOXML/EPUB parsing
  uses `unpdf`/`jszip`/regex extraction instead of full parser libraries;
  bounded-concurrency work uses a ~15-line hand-rolled worker pool
  (`mapWithConcurrency` in `materials-sync.ts`), not a new `p-limit`
  dependency. Ask "does the codebase already do something like this?"
  before reaching for a new package.
- **Server Actions catch their own errors and return `{error: string} |
  undefined`** instead of throwing, wherever the error message needs to
  reach the user — Next.js redacts thrown Server Action error messages in
  production (this is only reproducible under `next start`, never `next
  dev`, which cost real debugging time to find once already).
- **React 19 resets a `<form action={…}>` after its action finishes, even
  when the action returns an error.** Uncontrolled inputs go back to their
  `defaultValue`, so an action that fails validation should echo back what
  the user typed (see `AuthActionState.email` in `src/app/login/actions.ts`
  and `ConnectCanvasState.baseUrl`) and the form should use it as
  `defaultValue`. Forms driven by `onSubmit` + `useState` aren't affected.
- **Questions to the AI helper have their own limit** (`src/lib/question-limit.ts`,
  `question-limit-server.ts`): 10 in 24 hours and 50 in 30 days, or 40 and 300
  with a subscription or free access. A question that gets no answer is given
  back. Their rows are kept 30 days, not one.
- **Anything that costs money per call goes through `src/lib/rate-limit.ts`**
  (AI requests, new lectures, audio upload tokens), and failed password
  checks count toward the login limit. The limits are Postgres rows, not
  memory, because serverless instances don't share memory.
- **The service worker (`public/sw.js`) caches static files only.** Never
  let it answer Next.js page-data (RSC) requests or pages: v1 did, and
  `router.refresh()` kept showing the previous copy after every change.
  Bump `CACHE_VERSION` whenever what it caches changes.
- **Don't call `history.replaceState`/`pushState` to sync UI state (like the
  class page's tab) into the URL.** Next.js treats it as a navigation, and a
  navigation discards any refresh still in flight, so the page shows stale
  data. `?tab=` on the class page is read once, for links into a tab.
- **A server component can't call a function or read a value exported
  from a `"use client"` file** (it gets a client reference, and calling it
  throws at render). Shared helpers used on both sides go in a plain module:
  see `src/components/classes/class-tabs.ts` and
  `src/components/assignments/assignment-grid.ts`.
- **Optional features are switched per account** (`src/lib/features.ts`,
  picked at `/welcome` and under Account → Features). Server code asks
  `featuresFor(user)` (`src/lib/features-server.ts`); client components
  ask `useFeature(id)` from `FeaturesProvider`, which AppShell provides.
  A new optional feature goes in `FEATURES` with `isNew: true`, so accounts
  that haven't picked don't suddenly get it (they keep `LEGACY_FEATURES`),
  and turning one off hides it but never deletes its data. Syncs keep
  grades only for students with Grades on (`gradesOn`). **Onboarding comes
  before data:** an account made after the picker shipped (Nov 4, 2026)
  that hasn't picked is sent from Today to `/welcome?new=1`
  (`needsFeaturePick`). Only older accounts see the "Pick what you want"
  card on Today, and the App Store review account sees neither.
- **Phones get a bottom tab bar** (`src/components/MobileNav.tsx`, below
  `lg`); the sidebar in `AppShell` is for wide screens. The viewport uses
  `viewport-fit=cover`, so anything fixed to the top or bottom pads itself
  with `env(safe-area-inset-*)`, and floating UI near the bottom (toasts)
  sits above the tab bar on phones.
- **Price, terms and privacy changes are announced with `src/lib/notices.ts`**
  before they apply: add one to `NOTICES`, and every page shows it until the
  student presses "Got it" (kept with the date in `NoticeSeen`).
- **Style with the design system, not one-off classes.** Colors are tokens
  in `src/app/globals.css` (used as `bg-surface`, `text-ink-soft`, etc.);
  Tailwind's `/opacity` modifiers don't work on them, so use the `-soft`
  tokens or `.glass` instead. Reuse the shared classes there (`.card`,
  `.btn btn-primary`, `.field`, `.badge`, `.eyebrow`, `.empty`),
  `PageHeader`/`CardHeader` from `src/components/ui/`, and icons from
  `src/components/icons.tsx` (no emoji in the UI). Tailwind's `dark:`
  variant does nothing here: dark mode comes from the tokens.
- **Requests to the app are capped at 4.5 MB on Vercel**, whatever
  `serverActions.bodySizeLimit` says. Anything bigger (lecture audio, large
  book/slide files) goes browser → Blob with a client token, then a Server
  Action reads it from Blob.
- **Client-side "is this done yet?" polling is a self-scheduling
  `setTimeout` loop, never `setInterval`.** `setInterval` can fire the next
  poll before the previous one's request resolves, stacking up concurrent
  work for the same job. See `LecturesPanel.tsx` and
  `MaterialSyncPanel.tsx` for the established pattern — wait for one poll's
  action to fully resolve, then schedule the next.
- **Long-running work is a bounded status machine + client polling, not a
  background job queue.** There's no Redis/queue/cron in this app. Both the
  `Lecture` model (`UPLOADED → TRANSCRIBING → GENERATING_NOTES →
  READY/FAILED`) and `MaterialSyncState` (table `CanvasSyncCourseState`;
  `PENDING → DISCOVERING → DOWNLOADING → READY/PARTIAL/FAILED`) follow
  this shape: a server action advances the state by one small bounded chunk
  and returns immediately; the client re-invokes it on an interval until
  every tracked item reaches a terminal state. A class with no
  `MaterialSyncState` row (one a later sync brought in; only connecting
  and "Go fetch materials" queue classes) reports `NOT_FETCHED`, which
  isn't stored and doesn't keep the panel polling
  (`src/lib/material-sync-progress.ts`). Lectures also advance
  without a page open: AssemblyAI's webhook (production only) and
  `after()` from `next/server`, which runs note generation after the
  response instead of holding a request open for minutes.
- **Secrets encrypted at rest with one shared helper**
  (`src/lib/crypto.ts`, AES-256-GCM, key derived from `AUTH_SECRET`) — used
  for `CanvasAccount.accessTokenEnc`, `LmsConnection.credentialsEnc` (a
  Schoology key, or calendar feed links, which carry their own token) and
  `EmailAccount.accessTokenEnc`/`refreshTokenEnc`. Reuse this rather than adding a second encryption
  scheme. Note: `crypto.ts` (and anything that imports it, e.g.
  `canvas-materials-sync.ts` via `pdf-ocr.ts` → `anthropic.ts`) has
  `import "server-only"`, so a standalone script run via plain `node`/`tsx`
  can't import it directly — see "Verifying against real data" below.
- **AI-backed features degrade gracefully, never block on AI being
  unavailable.** `askClaude`/`askClaudeForJson` (`src/lib/anthropic.ts`)
  return `null` on any failure and every caller has a deterministic
  fallback. The exception is features where AI generation *is* the feature
  with no reasonable fallback (lecture note generation, OCR) — those call
  the SDK directly and surface a real `FAILED` status with a real error
  message instead of silently returning nothing.

## Key files by area

- **LMS sync, shared by every provider** (`src/lib/lms/`): `apply.ts`
  writes what an LMS reported into the student's classes/assignments/exams
  (`applyLmsCourses`), `status.ts` decides an assignment's status from the
  student's own submission (pure, tested), `report.ts` is the per-sync
  report shown on the connect page, `exams.ts` the exam-name rules,
  `providers.ts` the provider list and "Open in Canvas" links.
  - **LMS ids are per account, never global.** A class is unique on
    (userId, lmsProvider, lmsCourseId) and an assignment/exam on
    (classId, lmsItemId). Until October 2026 `canvasCourseId` and
    `canvasAssignmentId` were globally `@unique`, so a classmate's sync
    updated the first student's class (and marked their work submitted)
    instead of making their own: students were missing every class they
    shared with an earlier user. Don't reintroduce a global unique on an
    external id. The columns keep their Canvas-era names via `@map`.
  - One course failing must not stop the rest: each course is fetched and
    written on its own, and a course whose assignments couldn't load keeps
    what's stored (`assignments: null`) and says why in the report.
- **Only courses the student takes** (`isStaffOnlyCourse`, `canvas.ts`):
  a course where every listed Canvas role is teacher, ta or designer isn't
  synced or queued for files. No listed role counts as taken. Nothing
  already stored is deleted. Canvas token connections only.
- **Canvas**: `canvas.ts` (REST client: pagination via `Link` header,
  retry/backoff on 429/5xx, never on 401/403/404) → `canvas-sync.ts`
  (turns Canvas courses, assignments and calendar exams into
  `applyLmsCourses` input; shared by the in-app action and
  `scripts/sync-canvas.ts`), and `canvas-materials.ts` +
  `canvas-materials-sync.ts` (materials discovery across
  Files/Modules/Pages/Assignments/Syllabus — see its own extensive module
  comments) on top of `materials-sync.ts` (the provider-neutral materials
  engine: planning, `upsertMaterial`, OCR fallback, the per-course status
  machine).
- **Schoology** (`src/lib/lms/`): `schoology.ts` (OAuth 1.0a PLAINTEXT
  client: re-signs redirects by hand, never sends the key off
  api.schoology.com, throttles to Schoology's 50 requests/5s, reads its
  local-time dates in the account's `tz_name`), `schoology-sync.ts`
  (sections → classes; grade items → assignments; graded from the
  gradebook, turned-in from the dropbox for current work only; exams from
  `is_final`, names and the calendar), `schoology-materials.ts` (documents,
  pages and attachments on the shared materials engine).
- **Brightspace and Blackboard through the Chrome extension**
  (`chrome-extension/`, read its README first): the extension reads each
  LMS's own REST API in the student's browser session and posts what it
  found to `src/app/api/lms-extension/[action]` (token auth in
  `src/lib/lms/extension-auth.ts`; payloads checked by
  `extension-protocol.ts`; saved by `extension-import.ts` through the
  shared LMS and materials code). `LmsConnection.method` is "extension"
  for these, and `runLmsSync` refuses to sync them server-side. Until
  `CHROME_EXTENSION_URL` is set, `SchoolLmsPage` opens with the calendar
  link and tucks the extension away below it. Keep
  `chrome-extension/src/api.js` and `extension-protocol.ts` in step
  (`tests/extension-sync.test.ts` runs the extension's payloads through the
  app's schemas). The extension has no build step, so what's reviewed is
  what runs; `scripts/build-extension.mjs` makes the Web Store ZIP and a
  `--dev` build for local testing against `scripts/lms-standin/server.mjs`.
  Never collect a student's LMS password or cookies, and never read an LMS
  server-side with anything of theirs.
  - Chrome 137+ ignores `--load-extension`. To drive it in a real Chrome,
    use `--remote-debugging-pipe --enable-unsafe-extension-debugging` and
    the DevTools `Extensions.loadUnpacked` command.
- **Brightspace and Blackboard by calendar feed** (the fallback, for
  students without Chrome on a computer; `src/lib/lms/`): `ics.ts`
  (iCalendar reader), `feed-courses.ts` (which course each item belongs to,
  and whether it's a deadline, an exam or noise; pure, tested),
  `feed-sync.ts` (fetch, preview, apply the student's choices).
- **Canvas by calendar link** (`canvas-feed.ts`, the second way to connect
  Canvas; tokens are the main one): same ids as the token sync, so a student
  can switch without doubles. Stored as an `LmsConnection` with provider
  "canvas"; an account never has that and a `CanvasAccount` at once.
- **Connections** (`src/lib/lms/connections.ts`): reading/saving
  `LmsConnection`, `runLmsSync` (never throws; stores the report), and the
  nav label. Pages and actions are in `src/app/connect/`.
  - Each Connect page has a short how-to video (`public/videos/`, made by
    `scripts/connect-videos/`; read its README). Its last scene films the
    real Connect form, so make the videos again when a form or the steps
    change, and check each LMS's help guide before changing a step.
  - Canvas makes student access tokens expire (30 days at most, since
    October 2026), so a Canvas connection needs a new token every month or
    so. A 401 marks the sync report `needsNewToken`, and the Canvas page
    then shows "Canvas needs a new access token": a link to the school's
    `/profile/settings`, the steps, and a field that swaps the token in
    place (`renewCanvasTokenAction`; checked against Canvas first, then it
    syncs). No disconnecting; the address and everything synced stay. The
    same field is under "Access token" on the page at any time.
    Today says so too (`CanvasStoppedCard`): `checkCanvasOnOpen`
    (`src/lib/grades-server.ts`, after Today loads, at most every six hours,
    Grades on or off) marks the report on a 401 and clears it if Canvas later
    accepts the token. Outages and rate limits never mark it.
- **Fetching anything a user typed or pasted goes through
  `src/lib/lms/safe-fetch.ts`** (`fetchPublic`, `assertPublicHost`): public
  addresses only, checked when connecting and on every redirect, with size
  and time caps. Plain `fetch()` on a user-supplied URL is an SSRF hole.
  For local testing only (ignored in production): `SCHOOLOGY_API_URL`
  points the Schoology client at a stand-in server, and
  `LMS_ALLOW_LOCAL_URLS=1` lets feeds and the Canvas address be localhost.
- **Documents**: `office-text.ts` (PDF/PPTX/DOCX/EPUB text extraction) →
  `pdf-ocr.ts` (fallback when a PDF has no text layer — sends the whole PDF
  to Claude as a native `document` content block; **do not** reintroduce
  per-page image rendering, see Known limitations below for why).
- **Lectures**: `lecture-notes.ts` (pure prompt-building/formatting logic)
  + `lecture-pipeline.ts` (submit to AssemblyAI, `advanceLecture`, note
  generation; shared by the Server Actions and the AssemblyAI webhook at
  `/api/lecture-audio/transcribed`) + `src/app/classes/[id]/lecture-actions.ts`
  (the Server Actions for the Lectures tab) + `lecture-notes-sync.ts` (each
  lecture's notes as a linked Note in the Notes tab). Recording and upload
  UI is in `src/components/lectures/`; `record-class.ts` picks the class
  from the schedule for `/record`.
  - Never put pipeline helpers in `lecture-actions.ts`: every export of a
    `"use server"` file is a public endpoint that anyone can call with any
    arguments, and `generateNotes` does no ownership check.
  - Each step is claimed with a conditional `updateMany` (status in the
    `where`), because the webhook and the page's polling can both try to
    move the same lecture at once. Only the claimer writes the notes.
- **Schedule (meeting times)**: `meetings.ts` (pure: semester dates,
  grouping a class's per-weekday rows, labels; tested), `calendar-feed.ts`
  (pure iCalendar feed with RRULE and VTIMEZONE; tested — note date-fns-tz's
  `getTimezoneOffset` reads its date as a wall-clock time, so offsets come
  from `formatInTimeZone(…, "xxx")`), `calendar-feed-server.ts` (the secret
  link, `CalendarFeed`) and the route `src/app/calendar/[token]`. Meetings
  are one `ScheduleEvent` per weekday; keep it that way, since Record, the
  MCP tools and email changes all read single rows.
- **Priority/workload**: `priority-engine.ts`, `workload.ts`,
  `risk-engine.ts`, `breakdown-heuristics.ts` — all pure, dependency-free,
  heavily unit-tested; this is the oldest and most stable part of the app.
- **Email intelligence**: `gmail.ts`, `google-oauth.ts`,
  `email-classify-heuristic.ts`, `email-intelligence.ts`,
  `change-rules.ts` + `pending-changes.ts` (the only code path allowed to
  write an email-derived fact into Class/Assignment/Exam/ScheduleEvent).
- **Payments**: `billing.ts` (pure trial/subscription rules, tested) +
  `billing-server.ts` (`PAYMENTS_ENABLED`, `getAccess`, free-access code) +
  `stripe.ts` (hand-rolled REST client, webhook signatures) + `apple-iap.ts`
  (App Store JWS verification against Apple Root CA - G3) +
  `subscriptions.ts` (webhook/purchase → `Subscription` rows). Pages call
  `requireUser()`, which sends an account without access to `/subscribe`;
  only pages and actions an expired account must still reach (account,
  subscribe) pass `{ allowWithoutAccess: true }`. Inside the iPhone app,
  never offer Stripe or the free-access code (Apple guideline 3.1.1):
  check `isAppRequest()` on the server and `isNativeApp()` on the client.
- **App Store review account**: `sample-classes.ts`. An account whose email
  is in `DEMO_ACCOUNT_EMAILS` can add made-up classes (dashboard when empty,
  Account → Reset sample classes); everyone else is refused by the action
  too. Sample classes have `lmsCourseId` "sample:…" and no LMS.
- **Who sees Gmail**: `gmail-access.ts`. The Google OAuth app is in Testing
  (gmail.readonly is a restricted scope; opening it to everyone needs
  Google's verification and a yearly CASA assessment), so Connect Gmail,
  the Email nav item and the dashboard's email step only appear for
  `GMAIL_TESTERS` (or everyone with `GMAIL_PUBLIC=1`). Accounts that already
  connected keep it.
- **New passwords** (sign-up, Account, reset link) all go through
  `newPasswordProblem` (`src/lib/password-rules.ts`): not a common password,
  the student's address or our name, and at most 72 bytes, because bcrypt
  ignores the rest. Signing in never checks it, so older passwords keep working.
- **Forgot password**: `src/app/forgot-password/actions.ts` (request a link,
  set the new password), `password-reset.ts` (pure rules and the email),
  `password-reset-server.ts`, `email-send.ts` (Resend, hand-rolled). Reset
  links are built from `APP_URL` only, never the request's Host header, and
  neither action says whether an email has an account. `EMAIL_LOG_ONLY=1`
  prints emails to the dev server log instead of sending (not in production).
- **ChatGPT plugin and Claude connector** (read `chatgpt-plugin/README.md`
  and `claude-plugin/README.md`): "Sign in with
  Campus OS" is a hand-rolled OAuth 2.1 server in `src/lib/oauth/` (pure
  rules in `oauth.ts`, database in `oauth-server.ts`; consent page and token
  endpoint in `src/app/oauth/`, discovery documents in
  `src/app/.well-known/`). Clients are identified by client metadata
  documents (CIMD): `chatgpt.com` ones, and Claude's one document by its
  exact URL (`CLAUDE_CLIENT_ID`; Claude Code's loopback document is refused);
  no dynamic client registration. Public clients
  with PKCE S256 only; every authorization response carries `iss`; tokens
  are HMACs bound to `${APP_URL}/mcp`. A signed-out tool call gets an HTTP
  401 with `WWW-Authenticate` (Claude only signs in on a 401 and ignores a
  challenge in a 200), except ChatGPT's (recognized by `openai/*` keys in
  `_meta`), which keep getting the challenge in the tool result's `_meta`. The MCP endpoint (`src/app/mcp`,
  `src/lib/mcp/`) speaks both legacy (initialize) and 2026-07-28 (stateless)
  MCP, and every tool is read-only and scoped to the token's account. A new
  tool must stay read-only unless the annotations, consent page, privacy
  policy and plugin review all change with it. Run
  `scripts/check-mcp.mjs` against a local server after changing any of it.
  The MCP address can never change once the plugin is published (OpenAI's
  rule), so it must be on Reece's own domain before submission.
- **Study tab**: `src/components/study/` (StudyPanel, FlashcardMaker,
  FlashcardStudy, QuizletSheet, ChatGptStudyCard), `src/lib/flashcards.ts`
  (pure: the prompt, parsing the model's cards, Quizlet's import text, the
  ChatGPT links; tested) and `src/app/classes/[id]/study-actions.ts`. Making
  a deck is an AI request: it checks consent and the daily AI limit like
  the class assistant. Dialogs on the class page render into `<body>` with
  a portal, or the phone tab bar covers them.
- **Study assistant** (Today's "Ask about everything" and each class's
  assistant): `src/lib/study-agent/`. A tool-use loop on Claude Opus 5.5
  (`STUDY_AGENT_MODEL` overrides it) that looks things up before answering:
  upcoming work, an item's directions, a class's contents, a keyword search
  over lecture notes, notes and course files (raw SQL in `tools.ts`), and
  reading them in pieces. Read-only, always scoped to the student; in a
  class's assistant every tool is pinned to that class. Capped at 8 rounds
  and 150 s, then it answers with what it has. Follow-ups ("make it
  shorter", "keep going", a quiz answer) work because the browser keeps
  the conversation (`useAssistantConversation` in
  `src/components/AssistantThread.tsx`; the class one lives in `ClassTabs`
  so a tab switch keeps it) and sends the earlier turns with each question.
  The server stores none of it, and `cleanHistory` in `text.ts` treats it as
  untrusted: well-formed turns only, the last 12, 80,000 characters at
  most. Only real answers are kept (`remember`), never "AI is off" or a
  failure. The last earlier turn carries a cache breakpoint, since every
  lookup round resends it. `text.ts` holds the pure
  helpers; `tests/study-agent.test.ts` drives the loop with a scripted
  client. Other AI features make one request on the model picked for the job
  in `src/lib/ai-models.ts` (Dec 30, 2026): "short" jobs (What now, risk,
  breakdowns, email sorting, matching materials) on Haiku 5.5 with thinking
  off, "writing" jobs (lecture notes, flashcards, syllabus help, OCR) on
  Sonnet 5.6 at low effort. `ANTHROPIC_MODEL`, when set, replaces both.
  - **Study guides are saved to Notes** (`src/lib/study-guides.ts`, pure and
    tested; `study-guides-server.ts`): the "Make a study guide" button, or a
    question that says "study guide", saves the answer on its own; any other
    real answer has a "Save to Notes" button (`saveAnswerAsNoteAction`).
    They're notes with `source` "ASSISTANT", in a "Study guides" section at
    the top of the class's Notes tab, labeled "Made by the assistant". From
    Today a guide is saved only when it drew on exactly one class (the
    agent returns `classIds` from what it opened), and the save always
    re-checks that the class is the student's. The assistant's own search
    leaves these notes out, and ChatGPT/Claude see `made_by_assistant`, so
    an AI guide is never passed off as the student's notes.
  - **Checking it locally without a key:** the Anthropic SDK reads
    `ANTHROPIC_BASE_URL`, so a tiny local server that answers
    `POST /v1/messages` with a canned message stands in for Claude (any
    placeholder `ANTHROPIC_API_KEY`). `scripts/check-mcp.mjs` needs `next dev`
    (localhost test clients are refused in production mode) with
    `APP_URL=http://localhost:3100` and `LMS_ALLOW_LOCAL_URLS=1`.
- **AI permission**: `ai-consent.ts`. Every feature that sends a student's
  data to Anthropic or AssemblyAI checks `hasAiConsent(user)` on the server
  first (App Store guideline 5.1.2(i)). A new AI feature must too. Sorting
  a Gmail inbox asks `emailAiChoice` instead, which can say no on its own.
- **iPhone/iPad/Mac app**: `ios/` (Capacitor shell around the live site,
  plus a Voice Memos share extension, native background recording and the
  Gmail sign-in sheet). Read `ios/README.md` first. The website side is
  `src/lib/native-app.ts` and the components it's used in; all of it does
  nothing in a browser. Website changes reach the app without a new build.
  The same target builds as the Mac app with Mac Catalyst, on a Capacitor
  rebuilt with a Mac slice (`ios/vendor/capacitor-swift-pm`, made by
  `ios/scripts/build-capacitor-catalyst.py`; rerun it after upgrading
  `@capacitor/ios`). Capacitor reports "ios" on all three, so copy that
  names the device uses `nativeDevice()`.

## Verifying a change before calling it done

1. `npx tsc --noEmit` (after `npx prisma generate` if the schema changed)
2. `npx vitest run` — 633 tests as of this writing across 58 files
3. Clean build: `rm -rf .next && npx next build` (use `next build` directly
   to skip the `db push` the `npm run build` script triggers, if you're not
   ready to push schema changes yet)
4. If it touches Canvas/AI/anything not exercisable by tests alone: verify
   against real data (see below), not just "tests pass."
5. Commit, push, then poll GitHub's commit-status API for the Vercel
   deployment result — **never guess the Vercel URL**:
   ```bash
   SHA=$(git rev-parse HEAD)
   curl -s "https://api.github.com/repos/thommy-sadlydead/campus-os/commits/$SHA/status"
   ```
6. Live-check the deployed URL once the status is `success`.

### Automatic checks and monitoring (added Nov 14, 2026)

- **CI** (`.github/workflows/ci.yml`): every push to `master` and every pull
  request runs `tsc --noEmit`, `vitest run` and a plain `next build`, with a
  placeholder `DATABASE_URL`. **Never give this workflow a real
  `DATABASE_URL` or any other secret, and never make it run `npm run
  build`**: that pushes schema changes to whatever `DATABASE_URL` names
  (production, on Vercel; the tests don't need a database). It can't stop a deploy: Vercel builds
  every push to `master` on its own, and Reece pushes straight to `master`.
  Read its result with
  `curl -s https://api.github.com/repos/thommy-sadlydead/campus-os/commits/$SHA/check-runs`.
- **`/api/health`** (`src/app/api/health/route.ts`, `src/lib/health.ts`):
  public, runs one `SELECT 1`, answers `{"ok":true}` (200) or `{"ok":false}`
  (503, after at most 8 s). It must never return error text; the route is
  public.
- **Uptime check** (`.github/workflows/uptime.yml`, `scripts/uptime-check.sh`):
  asks `app.campus-os.net` for `/login`, `/api/health` and `POST /mcp`,
  retrying each three times. When any fails it opens ONE GitHub issue titled
  "Campus OS is down" (label `uptime`, mentions the repo owner) and closes
  it, with a comment, when everything answers again. The job itself always
  finishes green so GitHub doesn't email on every failed run. **How fast:**
  the cron says every 10 minutes, but GitHub actually started scheduled runs
  3 to 10 hours apart (Nov 15-16, 2026), so treat this as a safety net that
  catches an outage within hours, not minutes. Minute-level alerts need an
  external pinger on the same URLs, which is now set up: UptimeRobot, free
  plan (its terms allow commercial use as of May 26, 2026), account on the
  `investingclaude69` Gmail (never a campus-os.net address: a domain hold
  stops that mail), three monitors every 5 minutes: `/login`, `/api/health`
  and `/.well-known/oauth-protected-resource/mcp`. The free plan can only
  send HEAD requests, so it can't make the POST ping to `/mcp` that the
  GitHub check does (`/mcp` answers 405 to HEAD and GET); the discovery
  document is the closest check it can make for ChatGPT. Other limit:
  GitHub switches scheduled runs off after 60 days without any repository
  activity (a push restarts the clock). If the domain changes, change
  `SITE_URL`'s default in the script.
- Not set up (decide before adding): an error tracker such as Sentry
  (needs an account and a DSN in Vercel), and Vercel's own error alerts.
  Until then a server error shows only in Vercel's logs.

### Verifying against real data

Several `src/lib/*.ts` modules (`crypto.ts`, and transitively
`canvas-materials-sync.ts` via `pdf-ocr.ts`) have `import "server-only"`,
which throws unconditionally outside Next.js's server-component compiler —
a plain `npx tsx some-script.ts` importing them will crash immediately.
Two known-good workarounds, both used this session:
- For `vitest`, alias `server-only` to a no-op module (see
  `vitest.config.mts` + `tests/mocks/server-only.ts`) — this is already
  set up, so tests importing these modules work normally.
- For a one-off standalone script (e.g. to run the Canvas sync engine
  directly against real data without going through the browser), the
  functions in `materials-sync.ts` (`queueCourseMaterialSync`,
  `advanceMaterialSync`, `processCourseChunk`) and `canvas-materials-sync.ts`
  (`canvasMaterialsSource`, `discoverCourseResources`) all take a
  `PrismaClient` + `CanvasConfig` as plain arguments and don't need the
  Next.js request context — you just
  need the `server-only` import itself to not throw for the duration of
  the script. Temporarily swap `node_modules/server-only/index.js`'s
  content for `module.exports = {};`, run the script, then restore the
  original content (back it up first). This is safe because
  `node_modules` isn't committed and the swap is trivially reversible.

## Known limitations (not bugs — don't "fix" without new information)

- **The Chrome extension hasn't been tried against a real school's
  Brightspace or Blackboard yet** (no account to test with). It was built
  from D2L's and Blackboard's API references and tested against the local
  stand-in. When a real site behaves differently, add what it sent
  (anonymized) to `tests/extension-*.test.ts` and adjust the reader. Don't
  guess. Its other known gaps are in `chrome-extension/README.md`.
- **Brightspace and Blackboard calendar feeds** carry due dates and exams,
  not directions, submission status or files, and they aren't laid out the
  same at every school. The course-detection rules in `feed-courses.ts`
  were written from Brightspace's and Blackboard's documented feed
  features without a real school's feed to test against; the student's
  preview (rename/leave out) is the safety net. When a real feed comes
  in that groups badly, add it (anonymized) as a test case and adjust the
  rules — don't guess.
- **Work an LMS doesn't report on comes in checked off when it's already
  more than a day past** (`decideAssignmentStatus` in
  `src/lib/lms/status.ts`): Brightspace/Blackboard feeds, and Schoology work
  too old to check. Otherwise a new student's first sync shows weeks of
  long-finished work as overdue. The sync report gives the count and points
  to Assignments to uncheck anything still owed. Deadlines that pass after
  connecting stay open until checked off.
- **Work that came in already past due is "to review", not overdue**
  (`cameInOverdue` in `src/lib/priority-engine.ts`): an LMS row (it has an
  item id) the student hasn't started, whose due date is before the row's
  `createdAt`. A first sync pulls in weeks of such work (Canvas says
  "unsubmitted" for anything turned in on paper or excused), and counting
  it overdue opened a new student's Today with "You're falling behind —
  15 overdue". It gets its own bucket (`REVIEW`): a "to review" fold at the
  bottom of Today, left out of `overdueCount`, the risk status, the
  minutes owed today, and "What should I do now?". A deadline that passes
  after the work came in stays overdue; breaking it into steps or starting
  it makes it ordinary work; a manual assignment is never "to review". No
  stored flag, so it also applies to rows imported before this existed.
- **Today asks for class times once** (`ClassTimesCard`,
  `src/lib/class-times.ts`): when classes have come in and none has a
  meeting time (no LMS reports them; Record's automatic class pick,
  Schedule and "next class" all need them). "Add class times" goes to
  Schedule; "Not now" sets the `campusos_times_not_now` cookie for a year;
  any one meeting time ends it. The meeting count isn't even queried once
  the cookie is set. Importing times from a screenshot or a school
  schedule is not built (it needs AI image reading and a preview step).
- **Course names lose their section and term** (`cleanCourseName` in
  `src/lib/lms/course-name.ts`, applied in `applyLmsCourses` on every
  sync, so stored names are tidied the next time each student syncs):
  "US History to 1877 (01) 2026FA" is stored as "US History to 1877".
  Only clear section and term tokens at an end of the name come off
  ("(Honors)" and "(101)" stay). `nameIsFinal` opts out: a student's rename
  in the calendar-feed preview, and Schoology's own "(Section)" added to
  tell two sections of one course apart.
- **An exam the LMS gives no date gets the one in its name**
  (`examDateFromName` in `src/lib/lms/exams.ts`, in `applyLmsCourses`):
  "Exam #2 – October 30th" is due Oct 30 at 11:59 PM in the student's time
  zone, on both the assignment and the exam. Exactly one date in the name,
  or none is read; no year means the one nearest today. A date the LMS
  sets later wins on the next sync.
- **Schoology**: turned-in status is only checked for work due from a week
  ago to a month out (one request per assignment, under its rate limit);
  graded status covers everything. An edited Schoology page isn't
  re-imported (pages only have a creation time). A graded discussion's
  link goes to the course's materials page.
- A file/page/syllabus resource with no reliable Canvas-side `updated_at`
  (an external link, a syllabus, a file only discoverable via
  Modules/Pages rather than the Files endpoint) can't be detected as
  "changed" on a later sync — it just won't auto-refresh if edited.
- Scanned PDFs are OCR'd by sending the whole file to Claude as a
  `document` content block (see `pdf-ocr.ts`). An earlier version rendered
  each page as an image locally (`unpdf`'s `renderPageAsImage` +
  `@napi-rs/canvas`) — **don't reintroduce that approach**: real scanned
  course PDFs use JBIG2 image compression that PDF.js's decoder can't
  initialize, so every rendered page came back blank. The current
  document-block approach fixed most of these (confirmed against real
  files), but a small number still fail with Anthropic's own
  content-filtering policy on the output — that's a model-level decision,
  not a bug to route around; the user's fallback is pasting the text in
  directly (already an existing feature).
- Legacy binary `.ppt`/`.doc` (pre-2007 OLE format) are recorded but not
  imported — no parser for that format in this codebase.
- No scheduled/background sync on the server — Canvas and Schoology
  materials sync is triggered by connecting or clicking "Go fetch
  materials," never on a timer. (The Chrome extension syncs Brightspace and
  Blackboard on its own, but from the student's browser, when they open
  their school's site.)
