# Testing

How Kinopeer's tests are organized: six layers, each with one job, and how to choose one; what to
do with a bug; what no layer sees; the shared test data and the fake services; the check that
every place showing a service's failure names the link that failed; coverage and its
threshold; how a PR's tests are reviewed and how its findings are tagged for the retro; the
screenshot tests and the smoke journeys. Running and releasing are in
[DEVELOPMENT.md](DEVELOPMENT.md); the checks guard, which marks a PR that weakens the checks, in
[QUALITY.md](QUALITY.md); the conventions every PR follows are in [CLAUDE.md](../CLAUDE.md).

The rules here that any project could use (choosing a layer and the neighbours of a change, a
test that can fail, the accepted reasons for something uncovered, what to do with a bug and its
seven `test-gap` classes, keeping a list of blind spots, reviewing a PR's tests and tagging its
findings) are also the quality system's testing component, **version 2.4 (2026-12-25)**, which other
projects copy. This file is that component's source, not a copy: the component was written from
it, in project-neutral words, and lives in the owner's private repository (`ai-workspace`,
`quality-system/testing.md`), which outside contributors can't open, so everything needed to work in
Kinopeer stays here. A section that holds the component's rules says so under its heading; the
rest (the layers, the blind spots' table, the fixtures, the fakes, coverage, the lint rules, the
browser tests) is Kinopeer's own. A change to one of the component's rules here goes into the
component too, as its next version. The retro that reads the review
findings and the escaped bugs is the whole quality system's: [QUALITY.md](QUALITY.md) → The retro.

```sh
npm test                    # layers 1–5 (Vitest), single run
npm test -- --project app   # only the jsdom tests (src/)
npm test -- --project logic  # only the tests of src/ that need no DOM
npm test -- --project server  # only the server and integration tests (server/)
npm run test:coverage       # the same with coverage and its threshold: a table in the terminal, coverage/index.html
npm run test:mutants        # breaks the lines this branch changes, lists the breaks no test noticed
npm run test:visual         # layer 6: screenshot tests in Docker, each screenshot's state read by axe against its accessibility budget
npm run test:visual:update  # re-render their baselines
npm run test:smoke          # layer 6: smoke journeys through the production server, no Docker
npm run test:smoke:webui    # layer 6: the WebUI's smoke journeys through a real qBittorrent, in Docker
npm run test:requests       # layer 6: each screen's requests on opening and each move's between screens against their budgets, and each screen's layout shift on a phone, after npm run build
```

## Layers

| # | Layer | What it checks | What it doesn't | Tool | Where | Run |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Pure logic | Parsing release and torrent names, picking a title, filtering and sorting, formatting, the SHA-1 fallback, the checks guard's signs, its reading of a test file and its comparison of the tests that ran, the size budget's rules, the requests budget's rules, the layout shift budget's rules, the accessibility budget's rules, the actual values' rules: functions that import no React, DOM or Node APIs | Rendering, the network | Vitest | `*.test.ts` next to the module: the pure folders ([ARCHITECTURE.md](ARCHITECTURE.md) → Pure logic), the pure modules of `src/lib/` and `server/json.ts`, and each script's modules but those that read or write files | `npm test` |
| 2 | Components and generic hooks | A shared component renders its props with the right roles and names and reacts to input; a hook that knows nothing of the app's data does its job in a DOM (`useIsDesktop`, `useHeightVar`, `useScrollRestoration`, the theme) | Layout and looks, which jsdom has none of; the app's data | Vitest + Testing Library, jsdom | `src/components/*/*.test.tsx`, the hooks in `src/lib/`, `src/theme/` | `npm test` |
| 3 | Screens, stores and clients | A screen or a user flow with the API clients mocked (`vi.mock('../api/…')`): what it shows for a state, what it sends, where it navigates. A hook or a store that holds the app's data, with the clients mocked. An API client with `fetch` stubbed: the request it builds and how it reads each answer, errors included | Real HTTP, the server, layout | Vitest + Testing Library + user-event, jsdom; plain Node for the clients (`logic` project) | `src/screens/*.test.tsx` (sheets and dialogs included), `src/App.test.tsx`, the hooks and stores in `src/session/`, `src/torrents/`, `src/settings/`, the clients in `src/api/*/` and the browser code that drives one (`src/pwa/push.ts`) | `npm test` |
| 4 | Server | Each middleware under `server/` against fakes of the services it reaches, started in the test: routing, headers, what reaches the service and what comes back | Browser code | Vitest, Node (`server` project) | `server/*.test.ts`, and the tests that start a middleware, a server or a worker, or run a script's modules that read or write files, over the folders or git repository they make for themselves, some also reading the repository's own files (the TMDB proxy's, the scripts', those in `tests/`); not `server/integration/` (layer 5) or the scripts' rule modules (layer 1); fakes in `server/test/fakes.ts` (one per service, Shared test data below), but the TMDB proxy worker's TMDB and rate limiter, faked in `tmdb-proxy/worker.test.ts` itself | `npm test -- --project server` |
| 5 | Integration | The real clients in `src/api/*` calling the real `kinopeerServer()` in front of the fakes: both ends of each route agree on paths, bodies, cookies and errors, and the flows that cross several routes (login, adding a release, matches) | Rendering; a server without a route (the SPA fallback), which stays in the client tests | Vitest, Node | `server/integration/*.test.ts`, the stand in `server/test/integration.ts` | `npm test -- --project server` |
| 6 | Browser | How the screens look: the built app in Chromium against baseline PNGs, with every server route mocked, and what axe finds broken in each state they show, against its budget (screenshot tests). And the smoke journeys through the real production server behind a proxy that wants a cookie, with the services faked: the browser and the server together (smoke journeys), and the WebUI build served by a real qBittorrent, the browser and qBittorrent together (the WebUI's smoke journeys). And what each screen asks the servers for when it opens, and each move between screens in short journeys, counted against its budget, with the routes mocked as for the screenshots (the requests tests). And how far each screen moves as it loads on a phone, its answers let land one at a time, against its budget (the layout shift test) | Behavior, which the layers above cover faster | Playwright in Docker; Playwright on the host | `e2e/*.spec.ts` through `e2e/test.ts`, baselines in `e2e/__screenshots__/`; `e2e/smoke/*.smoke.ts`, the stand in `e2e/smoke/stack.ts`; `e2e/webui/*.smoke.ts`; `e2e/performance/*.perf.ts` | `npm run test:visual`; `npm run test:smoke`; `npm run test:smoke:webui`; `npm run test:requests` |

Layers 1–5 run on every `npm test` in three Vitest projects (`vite.config.ts`): `app` is jsdom with
`src/test-setup.ts` (jest-dom matchers, both languages' texts, which the app loads one at a time, the interface language reset to English, Testing Library's
cleanup and then a wait on a real timer of no delay, so one of no delay that an unmount leaves runs while the file's jsdom is still there (#630), a no-op `window.scrollTo` since jsdom only logs "not implemented" for it, an empty `performance.getEntriesByType`, which jsdom's window lacks, a `fetch` that fails as a browser's does when nothing answers, and no `matchMedia` or `setPointerCapture`, since jsdom's own answer for a desktop window and throw for any pointer id but 1); `logic` is
plain Node for the tests of `src/` that need no DOM, which `LOGIC_TESTS` there names: the pure folders', the API
clients' and the service worker's modules'; `server` is
plain Node for the tests its `include` there names: the server's, the integration tests included,
the TMDB proxy's, the scripts' and those in `tests/`, which check the repository's own files (the
workflows, `docker-compose.yml`, the Vite config, the rules' paths). `app` and `logic` both put back what the app's
modules keep between tests (`src/test/sharedState.ts`). The other tests sit next to the code as
`*.test.ts(x)` and query by role and accessible name. Three kinds of test don't follow the table's
"Where" column. The service worker: its routing rules are plain logic in `src/pwa/swRoutes.ts`
(layer 1), and `src/sw.test.ts` is a smoke test of `src/sw.ts` with workbox mocked, compiled with
the worker's `tsconfig/tsconfig.sw.json` rather than the app's, layer 3 as a module's wiring with what it
calls mocked (#570). A test of a function that imports no React, DOM or Node API is layer 1
wherever its module is: a helper in `server/` (#515) or one a hook's module exports (#571). And a check that reads a source file as
text (the tokens and the raw px values, colors, shadows and motion in the stylesheets, and the custom properties they use, `src/styles/tokens.test.ts`; the poll ring's
keyframes, in `PollRing.test.tsx`) is layer 1 wherever it sits, although it reads the file through
`node:fs`: it asserts what the file says, and how that looks is layer 6's (#241). So is a lint
rule's test, which plants what the rule refuses and allows and runs oxlint over it with the root's
config (`lint()` from `src/test/oxlint.ts`; the texts in the app's JSX, `src/i18n/texts.test.ts`, and
the pure modules' imports and globals, `src/logic/pureModules.test.ts`).

`npm test` is to stay under 35 seconds on the owner's Mac (10 cores), checked before every release
([the release's checks](../.claude/skills/release/checks.md) → The suite). Much of that time wasn't the tests until #871: Vitest starts
a file in a fresh worker, and each `app` file imported jsdom, React, Testing Library and i18n
again, about half of the run at 0.7.0 (17.8 s for 147 files, the test bodies about 50 s of worker
time over the ten cores) and about 40% at 1.4.0 (the environment 25–29%, setup 8–9%). So the time
grew with the number of files more than with slow tests. The
limit was 15 seconds until 0.7.0, when it was raised rather than the run made faster (2026-11-05):
the `vmThreads` pool reuses each worker's imports and ran the suite in 7.7 s, but held 3.2 GB at its
peak instead of 0.4 GB, and gives each file jsdom's window as its global, so an object from a Node
module (`node:crypto`, `Buffer`) comes from another realm and fails an `instanceof` the browser
would pass; `isolate: false` failed 113 tests that rely on modules loaded afresh per file. The
limit was 20 seconds until 2026-11-22, when it was raised again (#506): 232 files took 23.7–25.7 s
in three runs, and no setting tried brought them under 20 (three runs each on the same Mac: the
`threads` pool 21.9–22.4 s, `maxWorkers: 10` 23.6–24.0 s, both 21.5–25.5 s; the dependency
optimizer, run twice on the `app` project alone while other sessions ran tests, 14.4 s against
14.2–14.3 s). The limit was 30 seconds until 2026-12-10, when it was raised a third time (#734): at
1.4.0 the suite took 32.6–34.2 s for 310 files in three runs. Taking its known waits out (#736, #737,
#738, #740: their four files went from 24.7 s to 6.4 s of worker time) and its duplicates (#739)
brought it to 30.9–31.4 s, only about 2 s less, since each wait had held one worker while the other
nine went on; the `threads` pool, #506's fastest setting, then took 30.0–33.9 s.

At 1.6.0 the suite took 39.5 s for 337 files, and the limit stayed (#871). Starting jsdom for each of
the 258 `app` files was a quarter of the workers' time, so 79 of them moved to `logic`, and the
rest run in the `vmForks` pool, whose worker keeps jsdom's code from one file to the next and gives
each file a window and modules of its own. That is `vmThreads`' way, turned down at 0.7.0, with processes
instead of threads; what has changed since:

- **Memory.** All of the run's processes together peaked at 2.8–3.4 GB, against 2.3–3.0 GB in the `forks`
  pool, on Vitest 5.1.2 (sampled once a second in the runs below).
- **Another realm.** The tests that failed on it were mostly of code that needs no DOM, and `logic` runs
  those in plain Node. In `app` it stays a limit (below).

Three runs each of `main` and this layout, by turns, on the owner's Mac while other sessions ran
tests (2026-12-26): 47.7, 90.9 and 100.7 s before, 30.7, 31.5 and 35.4 s after, at load averages of
7–46 and 12–71 as each run began. On CI's runner (`ubuntu-latest`, 16 GB), two runs each by turns took 222 and
225 s before, 104 and 107 s after, with about 1 GB more memory taken. The tests of `src/` cover the same
lines, functions and branches in both.

What to do when a test fails in one of these projects and not for what it checks:

- **`document is not defined`** (or `window`, `HTMLElement`), or a text's key where the text should be
  (`limits.valueDownload`): the file is in `logic`, which has no DOM and no texts loaded. If the test needs
  one, for a hook it renders or a text it shows, add the file's name to the ones `LOGIC_TESTS` leaves out
  in `vite.config.ts`, and it runs in `app`. If it doesn't, the module it tests reached for the browser:
  pure logic mustn't.
- **`expected SyntaxError … to be an instance of SyntaxError`**, or `Compared values have no visual
  difference` from `toStrictEqual`: the file is in `app`, whose globals are jsdom's window's, and the
  value came from Node, such as what `Response.json()` gives or throws. The two have different
  `TypeError`s and `Object`s. Have the test's mock make the value, compare it by its `name` or with
  `toEqual`, or, for a test that needs no DOM, move it to `logic`. An `instanceof` in the app's own code
  takes its other branch there without a word, where the browser has one realm: the requests no test of
  `App` mocked did, so `src/test-setup.ts` gives `app` a `fetch` that fails with the window's
  `TypeError` (`src/test/environment.test.ts`).
- **`crypto.subtle` or `ReadableStream` is undefined**: jsdom's window has neither, Node does. A test
  that needs one and no DOM belongs in `logic`.
- **An error thrown in a timer passes unseen**: in `app` it becomes the window's `error` event, which fails
  the run unless the test listens for `error` itself. A test that does asserts what its listener got.
- **Only the mutants' run fails**: Stryker's Vitest runner puts every project in its own pool, `threads`, so
  there `app` has Node's globals, as in `forks`.

A test in `src/screens/` is layer 3, a sheet or a dialog included: layer 2 is only what knows
nothing of the app's data. A PR names a test's layer by its number and its name in this table
("layer 3, screens, stores and clients"); *unit*, *component* and *integration* aren't layer names
here, and a layer named wrong keeps the review from checking that it's the lowest one.

## Choosing a layer

*The testing component's rules, version 2.4, in Kinopeer's words ([above](#testing)).*

A change is every new behavior and every new branch, error paths included: a status mapped to a
message, a `.catch` that swallows or reports, an action disabled offline or while busy, a fallback
for data an older version stored. Each one gets a test or an accepted reason
([below](#saying-why-something-is-uncovered)), like any other branch.

Most bugs that reach `main` sit next to the state a PR changed, not in it. So go through the
neighbours of a change, and answer each that applies with a test or a reason:

- **Another place:** what else shows or sends the same thing, on the phone and on desktop, in the
  drawer and on the page (#180, #182)? Does it see this state, or does it send the request again?
  The places come from a grep for what the diff changes (the function, the text's key, the
  component, the route), not for its words: #310 grepped the offline texts and missed the failed
  actions' texts that show for the same outage. A place the PR leaves as it is gets a reason checked
  against the code (#323 left out the key checks as having no browser request behind them, while
  `PUT /api/settings/tmdb` and `/prowlarr` wait for them).
- **Later:** what if the sheet was closed, the screen left, or the torrent went away or was replaced
  before the answer came (#172, #174, #184)? Or the page was reloaded: a reload keeps the history
  entry's `key` and `state` (a `TAB_RETURN` included) but nothing the page held in memory (#243).
  A view that sends a request or keeps an answer is also opened again, after the request settled,
  after it failed, or with another form or sheet opened in between, and what a kept answer belongs
  to changes (an address, a key), with the view open or not: does it say what's true then
  (`useSaves` and `forgetOnLeave`: `.claude/rules/architecture/screens.md` → A screen's own
  requests)? #747, #768, #812, #815, #821 and #825 each missed one of these.
- **Meanwhile:** what if the user presses it again, reopens the sheet or types while the request is
  in flight (#171, #186)? Typing changes more than the text: a field kept in the URL with
  `setParams(…, { replace: true })` gives the history entry a new `location.key` on every keystroke,
  so whatever is kept per entry is kept again under each (#228).
- **The next poll:** does a poll sent before the change undo it (#192)?
- **The edges:** zero, a negative value, a fraction, the end of the page or the list. A rubber-band
  `scrollY` below 0, a window pinned 1 px from the page's end that a removed row clamps to 0, a
  viewport height that isn't a whole number (#200, #204). The other side of a breakpoint or a
  container query: the narrowest width where a label still shows, not only the widths the baselines
  use (#249). A parameter or a header that widens what an allowlist lets through
  (`append_to_response` on an allowed path, #238). What arrives from outside in a shape the code
  didn't expect: a request from another site without Kinopeer's header (#270), an indexer's URL
  with a scheme other than http(s) (#292), an IPv6 caller where the limiter keyed IPv4 addresses
  (#294). A pattern that reads text from outside (a release's name) is checked for what else it
  catches: the token as an ordinary word of a title (`Vo.Nguyen.Giap` read as a single voice,
  #332), the same letters meaning something else (`MPEG-TS`, a container, and «Звук: TS», only the
  audio, read as a theater rip, #334), another way of writing the same thing (`S01E01-S03E05` lost
  its second season, #333), and every spelling SPEC promises. The names a token must not read go
  in a table of their own in `parseRelease.test.ts`, as "doesn't take %s for a theater rip" does,
  and a new token or spelling adds its rows there. A check that reads code, config, a workflow or
  CSS (the checks guard, `tokens.test.ts`,
  a lint rule's config) reads it with that format's own
  parser (PostCSS's tokenizer, a YAML parser, Vite's `parseSync` (oxc) for TypeScript, `JSON.parse`), not with regular
  expressions, and where comparing it part by part gets intricate, it marks the whole (an oxlint
  override with other `files` is marked whole, #415). The spellings it must catch and the ones it
  must let through go in a table in its test, and a spelling found later adds its row there (41
  blocking and should-fix findings over spellings their readers missed in #367–#370, #410, #411, #414 and #415, which took
  3.6 rounds on average, and #412 reached `main`). Where the format has no parser the check can
  use (the shell in a workflow's `run:`), the PR says before its first round what the check reads
  and which spellings it leaves unread, as classes, each with what in the check leaves it out (a
  quote, a substitution, another `shell:`), not as a list of spellings, which a reviewer extends
  each round (#456: nine rounds over one shell-comment scanner, a missed spelling in each of the
  first six and a list of the spellings left unread found incomplete or false in six, until round
  3's scope and round 9's classes held). The round first judges that scope and each class against what the
  check protects, a class too wide for it being a finding. Then a spelling the stated scope claims
  and the check misses is a finding, fixed in the check with a row in the table; a spelling in none of the named
  classes is a finding against the classes, fixed by correcting them; only a spelling inside a
  named class is no finding. Such a check is written only for a defect nothing in place catches:
  the type check, a CI job that builds or runs what it would read (the `docker` job starting the
  image), a lint rule. Where one of them does, the PR names it and relies on it, and where none
  does, the PR says which it looked at, before the first round (#655's Dockerfile reader and
  #669's scan of the usage events' calls were dropped by the coordinator after three and four
  rounds of missed spellings, the `docker` job and the types catching what they were for, and
  #620's reader of the proxy's imports for an issue, #621).

One behavior, one layer: every statement about what Kinopeer does lives in exactly one test, on the
lowest layer that can see it. Higher layers meet that behavior only as a step towards the state they
check: a screen test opens the sort sheet to reach a sorted list and doesn't re-check the order's
rules, which `sort.test.ts` owns. A sentence in this file that says which test owns a statement is
a claim like any other: a PR that moves the statement updates the sentence. Pick the layer by what
the statement needs:

| The statement | What it needs | Layer |
| --- | --- | --- |
| `parseRelease` reads 2160p and Dolby Vision from a release name | A function and its input | 1 |
| `Sheet` closes when its `<dialog>` is cancelled with Escape | React and a DOM, no screen around it | 2 |
| Downloads shows the error state, and Try again polls again | A screen with its API clients mocked | 3 |
| The server never forwards the browser's cookies to qBittorrent | The server and a fake service, no browser code | 4 |
| `/prowlarr/download` answers `{ magnet }` the way `src/api/prowlarr` reads it | Both ends of a route: the real client and the real server | 5 |
| The filter bar stays at the top after a scroll | Layout, which jsdom hasn't | 6, a screenshot |
| The qBittorrent session lives on the server only, behind a proxy that wants a cookie | A real browser and the real server together | 6, a smoke journey |
| An installed app signs in again through the proxy once its cookie lapses | A real browser with the service worker, the built app and a proxy that redirects | 6, a smoke journey |

Walk down the middle column: no React → 1; React but no screen's data → 2; a screen's data but no
server → 3; the server but not the browser's code → 4; both ends → 5; layout, a service worker, a
proxy or anything else only a browser does → 6, a screenshot when the question is how it looks and a
journey when it's whether the pieces work together. In doubt, take the lower layer: it runs in
milliseconds, fails with a precise message, and it's the one the layer above leans on.

- **A lower layer already checks it.** Don't repeat it; use it as a step. A screen test that reaches
  a state through sorting trusts the sort; a journey that adds a release trusts the file picker and
  checks only what reached qBittorrent. A duplicate on purpose carries a comment saying what the
  second layer sees that the first can't: the delete journey presses a real Escape in the drawer's
  confirmation although `DownloadsWithDrawer.test.tsx` already sends the `cancel` event, because
  jsdom never turns Escape into `cancel`, and only Chromium shows where the browser's own event and
  React's dispatch meet.
- **What a mock may be asked.** A layer-3 test may assert what it hands off to, and with what
  arguments, when that hand-off is the screen's behavior: an API client or a domain action
  (`addRelease`, `chooseTitle`, `forgetMatches`), a callback prop it reports to (`onSaved`,
  `onClose`), or a browser API it drives (`scrollIntoView`). "Save sends the new category", "Delete
  forgets the match", "a failed save doesn't report success". It asserts a count only when the count
  is the behavior (a duplicate request, nothing sent until…), with `not.toHaveBeenCalled()` or
  `toHaveBeenCalledTimes(n)`, and with a comment saying why the count matters unless the test's name
  already says it. It never asserts calls to anything else (i18n, a hook, a helper), and it doesn't
  re-assert what the action does with those arguments, which the action's own test owns: the shape
  `chooseTitle` saves is `useTitleMatches.test.ts`'s. An argument the test isn't about may be
  `expect.anything()` when another test in the file asserts it (the options in
  `AddReleaseSheet.test.tsx`'s magnet test), or the test of the shared hook that makes the call (a
  releases search's options are `useReleases.test.ts`'s); standing in for the argument the test's
  name is about, it hides the check.
- **What a test may count, besides mocks.** A count of how often something happens counts what the
  user or the next layer would see: renders, where "renders only what changed" is the behavior (a
  probe on a child component or `renderHook`'s callback, #244), or writes to storage (#250). It
  never counts what only the implementation has, such as the timers pending (`vi.getTimerCount()`,
  #250). An attribute is read through what it names, not through the DOM's shape: `aria-controls`
  through `document.getElementById`, not `parentElement` (#237).
- **Roles and names, not classes.** Tests find elements by role and accessible name
  (`getByRole('button', { name: 'Удалить' })`), so a test fails when the behavior changes, not when
  a stylesheet does. A class is the point in a layer-2 test of a design-system component (`Button`,
  `IconButton`, `Dialog`): their classes are the contract with their CSS, so
  `toHaveClass('ks-btn-primary')` is what such a test is about. Elsewhere a class is asserted only
  where the class itself does what the test says and no role or attribute shows it, with a comment
  saying what it does: the cut of a clamped text (`is-clamped`, `ks-clamp2`: the button's
  `aria-expanded` says whether it's open, the class is what cuts it), `is-on` on the tab highlighted
  for the page behind a drawer, or the root class that tells the sidebar from the tab bar, which
  share one role and name. A decorative image has no role: it is found by its `src`
  (`img[src="…"]`), or by its frame's class, with a comment, where another image shares the `src`
  (the title page's poster and backdrop). Errors, confirmations and other live messages are found by
  their `alert` or `status` role, which is also what a screen reader announces, and their text
  through `saying()` from `src/test/render.tsx`, as the query's `{ name: saying('Torrent deleted')
  }`. A string matches the whole text, as `getByText` does, so "12 torrents deleted" isn't "2
  torrents deleted"; a RegExp is for a part of a longer message. A bare `findByRole('status')` takes
  whatever status is up first (a list that is a status region, an earlier toast), and
  `toHaveTextContent` then matches a part. A toast shown while a sheet, dialog or drawer is open
  moves to the page when it closes, so a step that closes one looks for the toast with
  `findToastOnPage` (`src/test/render.tsx`), which waits until no modal is open: a toast found
  inside the modal is detached by the next assertion, and the test fails only now and then (#190).
  An element with a name of its own is found by it, not by its index in a list
  (`getAllByRole('button')[1]`); an index is for a position the test is about, as the first row
  after a sort or the current title first. Its absence is asserted by name too
  (`queryByRole('option', { name: 'Mixed', hidden: true })` is null, with `hidden` because the
  option carries the `hidden` attribute, so without it the query is null even while the option is
  there), not by counting the others (#229).
- **Helpers and fixtures.** Data every layer shares is in `src/test/fixtures.ts`, the rendering
  helpers in `src/test/render.tsx`, the fake services in `server/test/fakes.ts`
  ([Shared test data](#shared-test-data)). The second copy of a literal or a helper moves it one
  level up: two tests in a file share a `const` or a wrapper at the top of that file, and a second
  file moves it to the shared place, as `DUNE_TORRENT` did. A service's new behavior is an addition
  to its fake, with a comment on what the real service does and in which version; an inline server
  is only for a test that needs the service to misbehave in one specific way. Test data carries no
  behavior the test isn't about: a store test of pruning gives the held request a neutral kind
  (`held`), not `recheck`, which then never held in the app (#224). A step with no effect on the test
  (a pointer move copied from another test, a wait nothing needs) goes, or carries a comment saying
  why it's there (#287's `page.mouse.move(0, 0)`). A case that repeats another's assertions is a
  row in that `it.each`, not a second block (#293). `vi.mock` stays in each test file on purpose,
  so a reader sees what the test replaces without opening another module.
- **An overlay for one torrent** (a menu, a sheet, a confirmation) is open through
  `useTorrentOverlay`, whose tests own when it's open (closed, its torrent gone, or replaced by
  another with the same hash). Each screen's tests say, for each overlay it opens, that it closes
  when another torrent with the same hash replaces its torrent (`it.each` in
  `DownloadsScreen.test.tsx` and `TorrentScreen.test.tsx`).
- **A sheet that sends a request for one torrent.** It goes through `useTorrentSheet` (built on
  `useTorrentOverlay`), whose own tests own which requests are pending, and which failure a sheet
  keeps and when it's cleared, also with two screens under one `TorrentRequestsProvider`; the store
  itself (`torrentRequests.test.ts`) owns one request per kind and torrent and which watchers get
  the outcome. The feature's hook tests, with its harness, say where the request's outcome goes,
  whether the sheet stayed, was closed or its torrent went away or was replaced (the sheet that sent
  it, one opened again for the same torrent, or a toast), that it isn't sent twice while in flight
  (pressed again, from the sheet opened again, and after another torrent's request started), that a
  sheet opened again starts from what's in flight, and that its fields can't be changed meanwhile.
  `useMoveTorrent.test.tsx`, `useSpeedLimits.test.tsx`, `useTitleChoice.test.tsx` and
  `useChangeCategory.test.tsx` do, with what a sheet does with what's in flight alone in its own
  tests (`SpeedLimitsSheet.test.tsx`, `ChangeTitleSheet.test.tsx`, `CategorySheet.test.tsx`).
- **A request that expects a state** (pause and resume, recheck, delete). The store's tests own
  which torrents a request sends, when the state is kept and the poll asked again, the order the
  states apply in, and `withExpected` when the poll has the final word (a torrent taken away
  included); `useMainData.test.tsx` shows the state through the two providers.
  `usePauseResume.test.tsx` owns busy across places, the toast and its key, and a watcher taking the
  outcome. Each place that pauses or resumes gets one test that it goes through the shared requests
  (busy from a request sent elsewhere, or left out of a bulk one), and `App.test.tsx` one step that
  `App` links the requests to its poll. A kind of its own (reannounce, recheck, delete, the download
  order's switches, the force start) has its hook's test for the same (`useReannounce.test.tsx`, `useRecheck.test.tsx`,
  `useDeleteTorrents.test.tsx`, `useDownloadToggle.test.tsx`, `useForceStart.test.tsx`, the state it expects included) and a wiring test per place, as
  above. File priorities keep their state against the files poll instead, so
  `useFilePriorities.test.tsx` owns when it gives way to that poll, besides busy per file and where
  a failure goes.
- **A field for machine text** (an address, a key, a login, a path) sets `autoCapitalize`,
  `autoCorrect="off"` and `spellCheck={false}`: a text field gets iOS Safari's autocorrect
  otherwise, which `type="url"` used to turn off for the address fields (#494). The test of the
  screen or sheet it's in asserts `autocorrect="off"` and `spellcheck="false"` on it, and a review
  asks for both on a new one.
- **A flaky test is fixed or deleted.** Not retried, not skipped, not marked `fixme`: a retry hides
  the instability and a skip hides the behavior (oxlint refuses `.skip` and `.only`). Every Playwright
  config runs with `retries: 0` (the others take it from `playwright.config.ts`), so a screenshot, a
  journey or a count of requests that fails once fails the job.

### A test that can fail

A test counts once it has been seen to fail, and the breaking starts from the diff, not from the
tests: an author who breaks what their tests cover never reaches the branch they wrote no test for.
Before marking a PR ready, the author does both of these and says so in the PR:

1. **`npm run test:mutants`.** Stryker takes the production lines the branch has committed since
   `origin/main`, breaks them one small change at a time (a condition always true, a body emptied)
   and runs the tests that reach each one. A break no test notices survives, and the report lists it
   by file and line. The PR's `Mutants` line gives the count and says what each survivor is: a test
   was added, an accepted reason ([below](#saying-why-something-is-uncovered)), or equivalent, meaning no
   input tells it from the original, said with the inputs or sequences of events tried and what
   each gave, its result and every effect, on the original and on the mutant. A
   survivor whose difference shows only by another path is not equivalent, however small that
   difference: another status code for the same refusal (401 for 400, #477), a list not asked
   again (#493), an entry evicted from a map (#477), a 500 for a 400 on a key of the wrong type
   (#498), a message no longer shown (#486); 8 survivors called equivalent in 4 PRs of the
   2026-11-20 retro's batch weren't. A survivor that only a test's own reset hides
   isn't equivalent: before #224's fix, a module-level `let reading = false` flipped to `true`
   survived because every test called `resetStateLag()` first, and a test on a fresh module (`vi.resetModules()`, then
   `await import(…)`) tells them apart (#224). Stryker can't see code that isn't there, so a missing
   branch is a question for the [neighbours](#choosing-a-layer), and it leaves these alone (the
   mutators `checks.json` leaves out included), so the author breaks them by hand and says so
   in the PR's `Broken by hand` line:
   - a plain value passed on: a prop passed down (`disabled={disabled}`), a provider around a
     screen, a number, a text or its key (Stryker leaves strings alone, so a key swapped for
     another stayed green in #314 and #327);
   - an effect's or a memo's dependency array: drop one dependency (no test noticed `entry` gone from
     #228's keep effect);
   - one operand of a longer condition: Stryker flips the whole condition and not always each of its
     parts, so drop each operand on its own, in an `&&` chain as in an `||`
     (`document.hidden || somethingOpen()` in #225, `change && !unchanged && …` in #247);
   - each alternative in a selector or other string: `'input:focus, textarea:focus'` with one
     alternative removed (#225);
   - which value a guard reads: the store at the moment of sending, not the value the last render
     saw, pinned by two calls before a re-render (#229).
2. **Each new or changed test seen red, once per claim.** Break the code behind each thing its title
   and each comment on its assertions say (remove the guard, flip the condition, return early),
   watch the test fail, put the code back, and say in the Tests table what was broken. A test named
   as a [neighbour](#choosing-a-layer)'s answer claims that case too: break the code for exactly that
   case (a failed lookup asked again after its torrent went away, #250) and see the named test fail.
   One that stays green doesn't answer the neighbour (#237, #244, #248, #250). A claim nothing can
   break leaves the title (#244's "renders again only when its props change").

CI runs the same (`.github/workflows/mutants.yml`) for the latest head of a ready PR: when it's
opened ready or marked ready, on every push to it (a fix, a merge of `main`), or when started by
hand (`gh workflow run mutants.yml --ref <branch>`). A push while a run is going cancels it, so
only the latest head is mutated, and the run adds the survivors to that commit as its `Mutants
report` check (neutral while something survived), not as a comment on the PR, which emailed its
author on every push. They don't fail the job, since an equivalent mutant would fail it for good; a
survivor the PR doesn't account for, in the `Mutants` line or in the author's `Fixes for round <n>`
comment for a later head, is a review finding. A round reads CI's report at the commit it reviews
(`gh api 'repos/{owner}/{repo}/commits/<sha>/check-runs?check_name=Mutants%20report' --jq
'.check_runs | max_by(.completed_at) | .output.summary // "no report yet"'`), and is posted only
once it's there, the rest of the round done while the run is going (the `deputy` skill → 2. Wait
for CI). When a report the round waits for doesn't come (the job failed, timed out, or is still
missing after that wait), that section says what is posted and what the round reads instead,
the author's own run quoted in the `Mutants` line with its commit once a `CI at` review named the
report as one that can't come; a
branch with no PR runs `npm run test:mutants` locally. A branch
with no production line changed gets Stryker's dry run instead (`--dryRunOnly`: every test once,
through Stryker's sandbox and instrumenter, nothing mutated), and the workflow also starts on what
Stryker runs with (`package.json`, the lockfile, `scripts/mutants/stryker.config.mjs`, `checks.json`, `vite.config.ts`, the
script and the workflow), so a dependency bump that breaks Stryker fails there rather than on the next PR with
code (#285, TypeScript 7). That dry run turns Vitest's `related` off (`MUTANTS_WHOLE_SUITE` in
`scripts/mutants/stryker.config.mjs`), which a run with mutants keeps on, so it runs the whole suite rather than
only the tests that import the files Stryker would mutate, and the workflow also starts on the tests
in `tests/`: a test that can't run in the sandbox fails on the PR that adds it, not on a later PR
whose mutants make Vitest run it (#465, #467). The whole suite took 4 min 5 s there on CI's runner,
so `dryRunTimeoutMinutes` gives it 15 rather than Stryker's default 5. A PR that also
changes production lines runs only the tests related to them, so such a test it adds can still pass
there. When none is related to them (the lines are a comment in a module no test imports), Stryker
would stop with "No tests were executed" (#700), so the script runs it with `--allowEmpty`, which
ends such a run with no report at all, and then runs the same lines again over the whole suite,
whose report lists each of their mutants, one in a file no test imports as a survivor
(`scripts/mutants/run.ts`). Stryker's runs leave out the tests `mutants.testsLeftOut` in `checks.json` names
(`scripts/mutants/stryker.config.mjs` adds them to its `ignorePatterns`): `tests/checks.test.ts` lists the repository's
files through git and finds none in Stryker's sandbox, a git-ignored folder, where a mutated file the
Vite config imports makes Vitest run every test; it reads configs, so it can't kill a mutant either (#465).
A static mutant, one that acts as its module loads (a regex or a condition at the top of a
module), has no tests Stryker can tie to it, so it runs every test related to its file until one
fails, and for a file the Vite config imports, as every module under `server/` is, that's the
whole suite. So a run related to some files starts with the tests named after them
(`container.test.ts` and `integration/container.test.ts` for `container.ts`), the rest in Vitest's
own order, which puts the longest first (`RelatedFilesFirst` in `vite.config.ts` over
`scripts/test-order/testOrder.ts`, #520): on #518's changes in a Linux container with CI's four
CPUs the run went from 19 minutes to under 3, every mutant with the status it had. A static
mutant that survives still runs the whole suite, and on CI's runner that can outlast Stryker's
time limit, which counts it as a timeout, and so as killed, rather than as a survivor.

A test that stays green with the behavior it names removed is a `silent-test` miss in the making.
Four shapes cause most of them:

- **An absence asserted too early.** `queryBy…` is null, `not.toHaveBeenCalled()`,
  `toBeEmptyDOMElement()` prove something only after the same test has seen that the answer it waits
  for arrived (a text the answer renders, the mock's promise resolved); before that they pass on a
  screen that hasn't loaded.
- **Two causes, one test.** A test about one cause keeps the others out: a swipe test about the
  distance uses a slow swipe, so the flick rule can't pass it for the wrong reason.
- **Outcomes that look alike.** Each candidate gets a value of its own, so the test tells which one
  it got: with the user's key and Kinopeer's both `good-key`, the call that reached TMDB couldn't
  say whose it was (#248). A count of renders can't see two updates that `act` batches into one;
  count what each would do, a write to storage (#250).
- **The clock.** Vitest runs in UTC (`env` in `vite.config.ts`), the same on any machine and in
  CI; a test that reads the time pins it with `vi.setSystemTime`, and one about another time zone
  sets it with `vi.stubEnv('TZ', …)`, which Vitest puts back before the next test (`unstubEnvs` in
  `vite.config.ts`). A `process.env.TZ` assigned by hand stays for the rest of the file. A real
  timer is a sleep even at no delay: a flush through `setTimeout(resolve)` waits on the event loop,
  not on the answer. Await the promise the code returns, or use fake timers and `await
  vi.runAllTimersAsync()` (#224). A browser test (Playwright) waits for what it can see: a
  locator, a response, an event. It waits in real time only for an absence nothing signals, such
  as no request in flight for a while (`settled` in `e2e/performance/page.ts`), with a comment
  saying why and a deadline of its own (#380).

**What a test puts in place outside its own tree.** Vitest puts back every `vi.spyOn` spy,
`vi.stubGlobal` and `vi.stubEnv` before each test (`restoreMocks`, `unstubGlobals` and `unstubEnvs`
in `vite.config.ts`), so each is made in the test or its `beforeEach`, never in `beforeAll` or at
the top of the file: there it's gone by the first test, which then runs without it and stays green
(`browseRows.test.ts` stubbed its time zone in `beforeAll`, and its date tests ran in UTC until
#253 moved the stub). The one exception is a stub only the file's load needs: `sw.test.ts` stubs
`self` before it imports the worker, and its tests read what that load captured. A listener on
`document` or `window` and fake timers are the test's to remove: in `afterEach` or through
`onTestFinished`, not at the end of the `it`, where an assertion that fails first leaves them to
every later test in the file (#243). A test doesn't clean up what Vitest puts back: oxlint stops
`vi.restoreAllMocks()`, `vi.unstubAllGlobals()` and `vi.unstubAllEnvs()` ([Lint rules for
tests](#lint-rules-for-tests)), and a new test doesn't write a spy's `mockRestore()` for it either,
while the ones already in the tree do nothing now and go when their file is next changed. A test
that needs another answer than the stub its file's `beforeEach` made stubs it again, through the
helper's other answer (`stubDesktop(false)` for the phone layout), rather than undoing it.

The Seen red column is the author's word, and the review can only read the tests for these shapes;
the survivors in CI's report are not.

### Saying why something is uncovered

A change without a test says so in the PR's Tests section, with the reason, and the reason is one
of these:

- **Looks and layout:** CSS, spacing, a token in a screen that already exists; checked on the test
  stand, by a screenshot baseline, or measured in Playwright in the CI image, and the PR says which
  and what was looked at (for a measurement, the numbers: #227 gave the card's widths against the
  chip's). A new screen,
  sheet or dialog gets a baseline instead, and so does a new state whose layout differs from the
  ones covered (an empty or error state with its own arrangement, not only other text).
- **A blind spot:** only a real phone, Umbrel's proxy, a real service version or real time shows
  it ([Known blind spots](#known-blind-spots)); the PR names the spot and every environment the code
  runs in that no layer sees (a rule under `pointer: coarse` runs on Chrome on Android and on tablets
  too, not only in Safari: #200), and, when the release's checks have a manual check for it, that it was
  done. A blind spot is an environment no layer can start; what a Node test starts isn't one:
  Vite's dev server and preview answer a request in about 50 ms from `createServer` and `preview`
  (`tests/vite.config.test.ts`, #271).
- **Covered already:** a refactor or a move that an existing test still asserts; the PR names that
  test by its `it` title, and the reviewer opens it. It holds only when that test executes this
  very path. Each place that wires a shared component (a second screen that opens the same sheet,
  the phone and the desktop variant of one action) gets a step of its own that proves the wiring:
  the control is there and does the thing, its own and not a sibling's: the step tells its
  handler from one that would do the same at that step (one press on the releases' sort chip
  turns the order whether it calls `cycleSort` or `reverseSort`, so #336's test presses twice).
  "Same code as in X" isn't a reason.
- **The platform's own behavior:** what the browser or Node does with what our code hands it, as a
  real `fetch` cancelled by its `AbortSignal` (#206). The PR names the test of the hand-off (that
  the signal reaches `fetch`). GitHub Actions counts too, for what it does with what a workflow
  hands it: the concurrency group two runs compute (#289), how an `&&`/`||` expression picks
  between its sides, the documented ternary idiom, once each input that chooses a side was run
  (#298), a secret passed by name to a reusable workflow (#291). The PR names the hand-off it
  checked (the group key both runs compute, the inputs of each side) and the documentation page it
  read the rest from.
- **A known limitation chosen to be kept:** a case the PR leaves as it is by a recorded decision,
  the owner's or the coordinator's. The PR links the decision (the row in `docs/SPEC.md`'s decision
  log, or the comment with the decision) and says what happens in that case: a forget that fails after its sheet closed
  goes unsaid, as saving a key does (#248).
- **No behavior:** docs, comments, CI and config, types, generated files, a re-export. A branch in a
  script or a workflow (whether to install, whether to deploy, which targets a matrix reaches) is
  behavior: it moves into a module with a test, as the proxy's deploy check did
  (`tmdb-proxy/deployCheck.ts`, #238), or the PR says what was run by hand and with which inputs
  (#232). A run that stops before it changes anything counts: a dry run, a read-only command, or one
  with a bogus credential that the service refuses only after the tool has resolved its target
  (#258's `wrangler secret put` with a bogus token named the worker each matrix entry reaches), so
  a missing credential isn't a reason on its own. A run that can only come later (at the next
  tag, on a day with steps of its own, a platform's behavior only a deploy shows, as Workers Cache
  keeping one answer per origin for #565, or a build's wiring that no stand runs until the issue
  adding one lands, as #567's entry module before #563's journeys) is named in the PR as the check
  of that change, with what
  stays in place until it's green: the old token and the old deploy key stay until the first run
  through the `deploy` environment passed, since "can't run here" holds for the PR and not for the
  day it hands the run to (#291). "CI and config" is what decides nothing.
- **The tests' own code:** a stand, a fake or a fixture a test runs on is checked by the tests
  that run on it; a branch of it that none of them takes is run once by hand, and the PR says how
  (#576's WebUI stand). A fake's agreement with the real service is check E's, not this reason's.

A behavior removed on purpose isn't uncovered: the PR's What and SPEC's decision log name it, and
the review finds it there rather than in a test that still asserts it (#231's rail tooltip).

"Trivial", "later", "tested manually" without saying what and where, or a reason that doesn't fit
the diff are not reasons: the change gets its test or the PR explains itself better. The review
(`/test-review`, [Reviewing a PR's tests](#reviewing-a-prs-tests)) reads this section first and
checks the reasons before it looks for missing tests.

## When we find a bug

*The testing component's rules, version 2.4, in Kinopeer's words ([above](#testing)).*

A bug is two defects: one in the code and one in the tests that let it through. A `fix:` PR answers
three questions: why it broke, why the tests didn't catch it, and what changes so this class of miss
is caught from now on. The order of work:

1. **An issue of the Bug type first.** A bug that reached `main`, from the test stand, from Umbrel or from a test under construction
   becomes an issue with the steps and the environment (phone or desktop, HTTP or HTTPS, the
   qBittorrent version, where it was found) before anyone fixes it, so the fix can be checked against
   what was seen and the label below has a place to live. The bug report form
   (`.github/ISSUE_TEMPLATE/bug_report.yml`) asks for all of these; the `test-gap:*` label comes
   later, from whoever finds why the tests missed it.
2. **A red test on the lowest layer that sees it** (the table above), run to watch it fail on `main`.
3. **The fix**, and the test goes green with everything else.
4. **The record** in the PR and on the issue, below.

The test lives where an ordinary test of that behavior would: next to the code, on its layer, named
after the behavior ("stays open when Escape cancels its delete confirmation"). No `regressions/`
folder and no "issue 123" in a test's name; a link to the issue in a comment only where the case
isn't obvious from the name and the code.

**Why the tests missed it** is one of seven classes. Each has a label (`test-gap:<class>`) and an
action besides the test itself:

| Class | What it looks like in Kinopeer | What we do besides the test |
| --- | --- | --- |
| `uncovered` | Nobody sent `cancel` to a confirmation nested in the drawer (#107) | Add the test. A whole module or family of states without tests gets covered, not just the one case |
| `wrong-layer` | A jsdom test asserted that the filter bar "stays at the top", which jsdom can't see | Move the statement to the layer that sees it (a screenshot after a scroll) and delete the old test |
| `implementation` | A screen test's mock answered what the server never sends, so the screen passed against a fiction | Rewrite the test to the behavior the user sees; the contract between client and server goes to layer 5 |
| `fake-drift` | qBittorrent 5.3 answers 401 to a wrong password; the fake still answered `200 "Fails."` | Fix the fake, with a comment on the real behavior and the version it was seen in, and run everything on the fixed fake |
| `environment` | No `crypto.subtle` over plain HTTP; Umbrel's app_proxy wants a cookie on every fetch; the service worker served the old shell | Add the environment to layer 5 or 6 when a browser in CI can run it (the smoke stand's proxy is one); otherwise a line in [Known blind spots](#known-blind-spots) and a manual check in the `release` skill's `checks.md` |
| `silent-test` | A test that passes with the behavior it names removed: no `expect`, a `.skip`, an absence checked before the answer arrived | Fix or delete the test; where oxlint can catch the shape, a rule in `.oxlintrc.json` |
| `flaky` | Not a bug that reached anyone, but a test that fails now and then: a toast found inside a modal that was closing (#190), a screenshot off by a few pixels on one run in CI (#145) | Fix or delete the test; where a helper can take the shape away, add it, as `findToastOnPage` did. The retro counts these apart from escaped bugs |

The record: a **Why tests missed it** section in the PR (the template has it) with the class and
what changes so the class is caught, and the `test-gap:<class>` label on the issue. A PR that fixes
a flaky test carries the same record, whatever its title's prefix; one flake can't be shown red on
demand, so it says how often the test failed and how many runs it now passes. A systemic
finding (a blind spot, a fake that had drifted) also becomes a line in this file, in the same PR. A
manual check the fix adds says what has to be in place for it to pass: the reload on resume (#210)
can pass only on a page that already has the update check, so not on the first update after the fix
(#225).
There is no separate log: the closed issues with these labels are the history.

Each retro looks at the pile ([QUALITY.md](QUALITY.md) → The retro; before 2026-11-10 each
release did, and a retro counting the same issues made that a second count, #346): three issues of
the Bug type with one class since the last retro are a problem of the system, not three accidents,
and so are three of the Task type with one class.
Three `fake-drift` → compare the fakes with the live services on Umbrel by hand; three
`wrong-layer` → the layer rule above reads badly, rewrite it; three `uncovered` in one area → that
area gets a pass over its states, not three more tests; three `environment` from one environment →
it goes into layer 5 or 6 when a browser in CI can run it, and when none can (the app added to the
Home Screen on iOS) its manual check moves from the release into every PR that touches it, as the
phone check on `preview-lan` did; three `implementation` → review the mocks in that area; three `silent-test` → a lint
rule; three `flaky` → a helper or a lint rule that takes their shape away, as `findToastOnPage`
did. The retro runs the same count over review findings (the quality system's `retro.md` → What it
reads → The review findings).

Rules next to this one:

- A bug seen on the test stand or on Umbrel is an issue with the steps and the environment first,
  then a `fix:` PR; not a fix from memory.
- A test that fails during a planned change is not a bug. The test changes only when the new
  behavior is written down in `SPEC.md` or `CHANGELOG.md`; an assertion is never loosened to make it
  pass.
- A bug is Kinopeer (the app, the server, the image, the TMDB proxy) behaving otherwise than
  `SPEC.md` describes or, where `SPEC.md` says nothing, than expected, where someone using it can
  meet it. A problem of the
  tests, CI or the development tools that no user meets (a flaky test, a stack trace in CI's
  output, a broken `test:mutants`) is an issue of the Task type; it gets a `test-gap:*` label all
  the same when the tests missed it.
- Behavior that works as intended (as `SPEC.md` describes it) but turned out a poor choice is not a
  bug either: it's an issue of the Feature type, worked on in a `feat:` PR, with no `test-gap`
  label and no "Why tests missed it" section in the PR. The issue's Type field says which case it
  is, not the wording of its text. The bug form gives every report the Bug type, so whether it is
  one is the call of whoever files the issue, and whoever works on it may still change the type by
  the item above (whether a user can meet it, then what `SPEC.md` says); without a type, it
  decides.
  #316 (the release filters hid releases whose name the parser couldn't read) was a Feature.

In practice: #107 (Escape in the delete confirmation closed the drawer too) was found by the delete
smoke journey while it was written, filed with the desktop layout and Chromium as its environment
and labelled `test-gap:uncovered`, and fixed in #108 with a red jsdom test in
`DownloadsWithDrawer.test.tsx` first, then the guard in `TorrentDrawer`, `Sheet` and `Dialog`; the
journey now presses the real Escape it had skipped.

## Known blind spots

*The rule in this section's first paragraph is the testing component's, version 2.4 ([above](#testing)); the table is Kinopeer's.*

What no layer sees. Each is either checked by hand before a release whose changes touch it ([the release's checks](../.claude/skills/release/checks.md))
or knowingly not checked; a bug from one of them is an `environment` miss,
and its fix either adds the environment to a layer or adds a line here. Any PR that meets a blind
spot this table doesn't name adds its row, a feature as much as a fix (#240's desktop Safari,
#247's flip of sequential download); a blind spot is an environment no layer can start, not a
server a Node test can (Vite's dev server, #271).

| Blind spot | What the tests run instead | How it's covered |
| --- | --- | --- |
| A real phone: Safari on iOS, installing the PWA from Share → Add to Home Screen, the standalone window, the on-screen keyboard over a sheet | Chromium at 390×844 in Docker, where a mouse drag and a wheel over the backdrop stand in for a finger (with touch emulation on, so `pointer: coarse` matches) (a sheet dragged closed by its title row, the page behind it staying put), and Chromium's own touch input over CDP swipes a tall sheet (raised by the dialog's own scroll, scrolled back, swiped closed from its content: `releases.spec.ts`), which leaves Safari's own decision between its scroll and a cancelled `touchmove`, its momentum and whether it sends a click after a moved touch (#743), and the keyboard's variables set by hand (Chromium opens no keyboard), with `trackKeyboardInset` on layer 2 against a stubbed `visualViewport`, and `holdPage` on layer 2 (a swipe's `touchmove` prevented or not, the field's transform for the frame it gets focus in, or `NAVIGATION_HOLD_MS` after the keyboard's arrows, the body's negative margin from the start of a hold on a modal with a text field), since no layer sees Safari scroll the page to a field (#168) or the layout viewport part from the visual one (#175), or what reaches the screen when the page is pinned (#203, which showed in the installed app and never in the iOS Simulator), or WebKit placing a sticky element in a scaled scroller against the scaled box (#773, which Chromium places right: `sheetStyles.test.ts` holds that no rule scales a sheet's dialog), or Safari on iOS clipping a fixed element to a modal that scrolls (#868, which neither Chromium nor the Playwright image's WebKit does: `ToastProvider.test.tsx` holds that the toasts go into the top layer, and a screenshot how they look there), or Safari keeping `:active` until the finger lifts, through a whole scroll (#899: `pressed.spec.ts` presses with a mouse and sends the `pointercancel` itself) | By hand on the owner's phone against `preview-lan`, a production build, for a PR that changes a phone screen (`dev-lan` has no manifest, so what it adds to the Home Screen isn't the installed app, where #197 and #203 showed), or in the iOS Simulator's Safari (Xcode), which opens the on-screen keyboard and scrolls the page as a phone does, and the release's phone check. A Safari tab has no top safe area (`env(safe-area-inset-top)` is 0 there), so what sits under the status bar shows only in the app added to the Home Screen. Chrome on Android, which also opens the keyboard over the page, isn't checked |
| Desktop Safari (WebKit): its own properties (`-webkit-backdrop-filter`, #240) and where its rendering parts from Chromium's | The screenshot tests in Chromium only. The Playwright image has WebKit too, which a review can use for a one-off measurement (#249 measured where the status menu's popover lands) | By hand by the owner on the test stand in Safari on the Mac, for a PR that uses a WebKit-specific property; otherwise not checked |
| A swipe on a download's row in Safari on iOS (#904): whether it's the row's, the page's or the swipe back, where the row's snap leaves it after a quick swipe or two, and how the card is drawn over its shortcuts, whose end Safari cut off with a negative `z-index` under it | Chromium's own touch input over CDP swipes two rows one after the other, and the row's screenshot (`downloads.spec.ts`); which row is open is `useRowSwipe` on layer 2, with the scrolls sent by the test | By hand in the iOS Simulator for a PR that changes the row's scroll, its layers or `useRowSwipe`; how it feels and how smooth it is on a phone, on the owner's before a release: the `release` skill's `checks.md` → Sheets and the phone's layout |
| A phone's screens sliding in Safari on iOS (#902): the swipe back from the edge, which moves the screens itself and says so (`hasUAVisualTransition`), over a list with an open row and in the middle of a slide; the taps WebKit drops while a slide runs; the picture of a page scrolled far or with Safari's toolbar collapsed; how smooth it is | Which moves slide and which way in `slide.test.ts` (layer 1), a swipe as the event the browser would send in `useSlidingLocation.test.tsx` (layer 2), and both directions frame by frame in Chromium (`motion.spec.ts`), which has no such swipe | By hand in the iOS Simulator for a PR that changes `slide.ts`, `slide.css`, `useSlidingLocation` or `useScrollRestoration`, in Safari and from the Home Screen; how smooth it is, on the owner's iPhone before a release |
| The desktop's shortcut to Search (#909) in a real browser other than Chromium: ⌘K or Ctrl+K in Safari and Firefox, which may keep it for their own search or address bar, a real Russian layout, Windows | The keys' events, sent by the tests: `useSearchShortcut.test.tsx` on layer 3, by system and layout, and `App.test.tsx`; the hint in Chromium (`search.spec.ts`) | The release's checks: ⌘K in Safari and Firefox on the owner's Mac, with a Russian layout and an English one. Ctrl+K on Windows and Linux is knowingly not checked: no session has either with a desktop |
| A right click on a download (#908) in a real browser other than Chromium: which button Firefox names for it, for a Mac's Ctrl+click and for a long press, whether their own menu stays away, and that the `click` Safari ends a Ctrl+click with presses nothing | The events as Chromium and macOS 27.2's WebKit were measured to send them and Firefox's source says: `useRightClickMenu.test.tsx` on layer 3; the click with Ctrl on a Mac in the same file and in `DownloadsScreen.desktop.test.tsx`; a real right click in Chromium (`downloads.spec.ts`) | The release's checks: a right click and Ctrl+click in Safari and Firefox on the owner's Mac. A long press on an Android tablet as wide as a desktop is knowingly not checked: no session has one |
| Umbrel's real app_proxy and HTTPS with Umbrel's certificate: its sign-in page and the form that hands the cookie back, the cookie's lifetime (a week from the last page load through the sign-in, #303), the sign-in opened over the app installed on an iPhone's Home Screen, its 502 for an app that's stopped (which the client takes for Kinopeer's server not answering, having no `x-kinopeer-bridge` header), the service worker under a certificate the phone had to trust, and that certificate renewed every month under a browser's per-site exception, which fails every request until the user accepts it again (#311), and the `Host` and `X-Forwarded-Host` its gateway passes on, which the host check reads (#356) | The smoke stand's proxy, which redirects a request without the cookie to a sign-in on another origin and gives the cookie to any page load, over plain HTTP | The release's checks: after the Umbrel package updates, onboarding, a search and an add on the owner's Umbrel; before a release whose changes touch its paths, the cookie deleted under the app on the owner's phone and the app signing in again through Umbrel back to its screen; Kinopeer Edge opened through Umbrel at a name outside the host check's defaults, which only the package's `*` lets through (the release's check of the host check behind Umbrel) |
| The Home Screen icon on iOS: Add to Home Screen fetches a linked touch icon in a process of its own, which the page's Web Inspector doesn't show and which got nothing over Umbrel's HTTPS (#304) | `tests/vite.config.test.ts` on layer 4: the dev server's `index.html` carries the icon as a `data:` URL of the PNG in `public/`, so there is nothing to fetch | The release's checks: Add to Home Screen on the owner's phone over HTTPS previews Kinopeer's icon |
| The launch image on iOS (#907): iOS taking the SVG the page makes as the app is added, showing it until the app paints, and what `apple-mobile-web-app-capable` changes in the installed app | `src/pwa/install.test.ts` on layer 2: where it's made, its size and color; `e2e/smoke/launch-image.smoke.ts` on layer 6: the built page makes it, and Chromium reads it as a picture of the screen's size; `tests/vite.config.test.ts` on layer 4: `index.html` has the mark | The release's checks: a start of the added app on the owner's phone |
| The installed app's icon menu (the manifest's shortcuts, #911): the Dock, the taskbar or an Android launcher shows it, and Chrome or Safari opens the screen from it | `tests/vite.config.test.ts` on layer 4: each build's manifest names Search and Settings at its own routes, with icons that are there | The release's checks, on the owner's Mac: the running app's Dock menu names both and each opens its screen. The icons, which macOS doesn't draw there, are seen only on Windows and Android, which no check covers |
| qBittorrent's refresh: after a pause or resume, `sync/maindata` reports the old state until qBittorrent next updates the torrents' states, once per refresh interval (1.5 s by default; `TorrentImpl::stop` and `start` in 5.1). A recheck lags the same: its answer zeroes the files' progress at once, and the list goes on showing the old state and progress until the refresh (4.6.0, 5.2.0 and 5.3.1, checked live in #889). Flipping sequential download off showed the same lag on 5.3.0 (1.15 s, checked live in #213), off but not on, so both switches hold for it | No clock in the fake, which leaves the state as it is after `/torrents/start` and `/stop` and flips `seq_dl` and `f_l_piece_prio` at once. A test that mocks the polls after an action answers them the way qBittorrent does: what an action changes in a poll is read in qBittorrent's source first, not assumed | `useMainData.test.tsx` and `torrentRequests.test.ts` on the hold a request keeps over those polls, `useRecheck.test.tsx` on the recheck's, `useDownloadToggle.test.tsx` on the switches holding and staying off for it; the real lag only on the test stand against the owner's qBittorrent |
| qBittorrent's `clientdata` store in the WebUI build: its merge by key, a null removing a key, the 409 past 1 MiB for the whole store, a load without keys answering every key, another web interface's keys beside Kinopeer's | `fetch` stubbed with qBittorrent 5.3.0's answers on layer 3 (`src/api/qbittorrent/webui.test.ts`), and a store that merges as qBittorrent does behind it for the settings (`src/api/settings/webui.test.ts`) and the matches (`src/api/matches/webui.test.ts`); no fake on layer 4, since the WebUI build reaches qBittorrent without Kinopeer's server | The WebUI's smoke journeys store the TMDB key and a torrent's match in a real qBittorrent 5.2.0 and read them back from another browser, and the second journey's reset removes them with nulls and reads them back gone, which covers a store, a load of every key and a null on 5.2.0, but not the 409 or a merge of two devices' keys; those by hand against qBittorrent 5.3.0 in Docker when a PR changes what's sent there (#558, #561, whose load of every key was also checked on 5.2.0) |
| Prowlarr called from the WebUI build's page (#560): its CORS and the preflight of `X-Api-Key`, a download's redirect as the browser's `opaqueredirect`, qBittorrent then fetching that link (which it takes before it has fetched it), a plain HTTP address refused as mixed content on an HTTPS page, and Chrome's prompt to let a page reach the local network, and Find's call without a key, whose 401 the page reads through Prowlarr's CORS | `fetch` stubbed with Prowlarr 3.0.2's answers on layer 3 (`src/api/prowlarr/direct.test.ts`, the redirect as `opaqueRedirect` from `src/test/fixtures.ts`), and the mixed-content rule and Find's candidates and probe on layer 3 (`src/api/settings/webui.test.ts`); no fake on layer 4, since the page reaches Prowlarr without Kinopeer's server | By hand against Prowlarr 3.0.2 and qBittorrent 5.3.0 in Docker when a PR changes what's sent to Prowlarr from the page (#560), the WebUI's smoke journeys run no Prowlarr; Chrome's local network prompt and an HTTPS page are knowingly not checked |
| The real qBittorrent and Prowlarr: a version that changes an answer | The fakes in `server/test/fakes.ts`, written from qBittorrent 5.3 (401 on a wrong password; `legacy` for the older `200 "Fails."` on a login or a refused add and 4.x's `/torrents/pause` and `/resume`; a folder `setLocation` can't write to taken with a 200, as from 4.5.2, where the fake had answered 4.5.1's 403, #491) and Prowlarr 1.24, with the version in a comment where it matters | Not until someone hits it: then it's a `fake-drift` miss and the fake moves with the service. Three in a release → compare every fake with the live services by hand |
| Telegram's real Bot API: a message reaching a real chat, its answers to a revoked token, a blocked bot, a webhook, a group turned supergroup, its rate limits | `fakeTelegram()` in `server/test/fakes.ts`, written from the Bot API's documentation (7.0 and later), and the client's unit tests against answers written inline | By hand on the test stand with a bot of the owner's, when a PR changes what's sent to Telegram; otherwise a change in its answers arrives as a bug report |
| Web Push for real: a browser's push service (Google's, Mozilla's, Apple's, Microsoft's) taking a push and the device showing it, Safari's push in the app on an iPhone's Home Screen, the permission prompt, a tapped notification opening its torrent, a browser renewing a subscription, and the certificate states under which a browser gives a page push | `fakePushService()` in `server/test/fakes.ts`, which decrypts what the server sends with a device's keys, after `server/webPush.test.ts` checks the encryption against RFC 8291's own example; the browser's Push API, `Notification` and the service worker's events stubbed on layers 1 to 3 (`src/pwa/swPush.test.ts`, `sw.test.ts`, and `push.test.ts`, which drives the push client with `fetch` stubbed); the screenshot tests stub only the registration and the permission, since their service worker is blocked | By hand on the owner's devices when a PR changes what's sent or how push is turned on: Kinopeer Edge over Umbrel's HTTPS on an iPhone's Home Screen app and in Chrome on a computer, Turn on, Test, a finished download's notification and its tap, Turn off; otherwise a change in a service's answers arrives as a bug report |
| Notify!'s real gateway and app (#628): a Live Activity showing on an iPhone's Lock Screen and in its Dynamic Island, how its fields look, Apple's answers behind Notify!'s (a start turned down, its limits on starts), its 8 hours, a swipe | `fakeNotifyApp()` in `server/test/fakes.ts`, written from Notify!'s OpenAPI document, and the client's and the channel's unit tests against answers written inline | By hand on the owner's iPhone when a PR changes what's sent to Notify!, the first time on the Edge build after the PR that adds Settings' card for it (#632), since until then no device can be set up from the app; otherwise a change in its answers arrives as a bug report |
| How each qBittorrent treats the temporary torrent Kinopeer deletes files with (#875): it reads as `missingFiles` and keeps its files' names, `.unwanted` and `.!qB` on and off, somebody else's files at the other names, a stop at each step, qBittorrent moving deleted files to the trash, and what it downloads again after the recheck, which only a peer that has the files shows: without one nothing comes back, and the files' priorities read as they should. The same for Force recheck once unticked files were deleted from the disk by hand (#889) | The WebUI's smoke journeys delete the files of a torrent on a real qBittorrent 5.2.0 with the `.unwanted` folder on, then start it with a peer; the answers of the others are faked on layer 3 (`src/torrents/deleteUnselected.test.ts`, `recheckAfterDeletion.test.ts`), from runs of the page's code | By hand in Docker for #875 and #889 (SPEC's decision log, 2026-12-26): the page's code on 4.6.0, 5.2.0 and 5.3.1; again when a PR changes `deleteUnselected.ts`, `recheckAfterDeletion.ts`, `temporaryTorrent.ts` or `placeOnDisk`, always with a second qBittorrent that seeds the torrent whole, offered all along (`torrents/addPeers`), of files large enough for a check of seconds, and with the page cut off after each request, the recheck's own included. The trash working, on a system where it does, is knowingly not checked |
| qBittorrent renaming files for real (#584): it applies a rename a moment after answering, the torrent seeding on under the new names, a recheck finding the renamed files whole, and the `.torrent` its export gives carrying the names it was added with | The fake renames at once and exports the bytes a test set; `MediaNamesSheet` reads the files again `RENAMES_SETTLE_MS` after renames that failed, with fake timers on layer 3; `server/integration/flows.test.ts` names the Dune torrent's files through the bridge and reads them back from its export | By hand in Docker for #584 (SPEC's decision log, 2026-11-23): on qBittorrent 5.2.0 the torrent seeding on after the renames, a recheck and the names across a restart, and on 4.6.0 and 5.2.0 the call's answers and the export keeping the names its info hash covers; again when a PR changes how files are renamed |
| The telemetry relay's worker in workerd and on Cloudflare (#644): its bundle, the rate-limit binding, the Custom Domain `relay.kinopeer.com`, `observability` off, what a subrequest to Sentry or PostHog carries, and the country Cloudflare gives (`request.cf`, #931) | `handle` in `telemetry-relay/worker.test.ts` on layer 4, with a fake limiter, a fake vendor and a made-up `cf`, running the same `relay` as the server's route | By hand under `wrangler dev`, with the Wrangler in `tmdb-proxy/package-lock.json` (4.167.0 for #658), when a PR changes the worker or its config: a call passed and one refused, an oversized body, a preflight from a LAN origin, and the headers and the country a fake vendor receives (#658, #931; the country is the one Cloudflare gives the developer's own address, or a placeholder `US`, with a warning, when `wrangler dev` can't fetch it; what Cloudflare gives each caller of the deployed worker shows only in PostHog, on the first WebUI event after the deploy); the first deploy from `main` checks the Custom Domain and the bindings, with a call to `relay.kinopeer.com` after it |
| Sentry's real API for the source maps (#663): the upload with the org's token, and Sentry resolving a browser report's frame against its map by debug ID; and a real build's error event, where the SDK lists the stamped files in `debug_meta` under the path its frames carry, so the scrubber keeps them | `tests/vite.config.test.ts` on layer 4: each built file stamped with a debug ID, a failed upload failing the build having asked only Kinopeer's Sentry, nothing uploaded without the workflows' token, and no map written; the scrubber against hand-made `debug_meta` on layer 1 (`src/logic/errorReports.test.ts`) | The log of the first edge build after a PR that changes the upload (the upload's lines, and no failure), and a real event from Kinopeer Edge in Sentry whose frames read as `app:///assets/…` resolved to the app's own sources; otherwise maps that stop resolving show only when someone reads a report |
| Plain HTTP without `crypto.subtle`: reading a `.torrent` with the SHA-1 fallback in a real browser | `src/torrents/digest.ts` on layer 1 against known digests; every browser test runs on localhost, a secure context, where Web Crypto exists | The release's checks: add a release over `http://` on the LAN, where the info hash must still match qBittorrent's |
| Workers Cache in front of the TMDB proxy for real: what it keeps, how it refreshes an expired entry (a 200 that repeats the cached `ETag` kept #617's old entry, headers included; a new `ETag` replaces it), its variants by `Vary: Origin`, its tiers, and that a new version starts with an empty one | `tmdb-proxy/worker.test.ts` on layer 4, for the headers the worker gives each answer (no validator of TMDB's, an `ETag` of its own for each answer); nothing runs Cloudflare's cache | The release's checks: the edge worker's cached `/3/configuration` with and without a private origin, when the proxy changed since the last release |
| TMDB for real: field shapes, missing posters, the language fallback, rate limits | The fake and the fixtures' titles | Only the README screenshots (`npm run screenshots:readme`, through the edge worker's cache unless a key is set) and the test stand see the real API; nothing compares them, so a change in TMDB's answers arrives as a bug report |
| An app resumed from memory after an update: Safari on iOS keeping the Home Screen app's page, the new service worker taking it over, Umbrel's proxy in front of `version.json` | `src/pwa/updates.test.ts` on layer 2 with `fetch`, `visibilitychange` and the service worker's registration stubbed (#210); every browser test loads a fresh page, which already has the new version | The release's checks: after Umbrel updates Kinopeer Edge, resume the app on the owner's phone from the background and see it reload with the "updated" toast. Only a page that already has the update check can pass: the first update from a build before it can't |
| WebKit's networking process ending under an open page (#947): every `MessageChannel` the page has closes with no event, while later ones work | `e2e/smoke/message-channels.smoke.ts` on layer 6 closes the page's channels in Chromium, which reads as WebKit by a made-up `GestureEvent`; `src/lib/reactScheduling.test.ts` on layer 2 | By hand in the iOS Simulator in a PR that changes `src/lib/reactScheduling.ts`: with the app open in Safari, end that simulator's own `com.apple.WebKit.Networking` process, then search, and the results show. When iOS itself ends the process on an iPhone can't be chosen |
| The Content-Security-Policy outside Chromium and behind Umbrel's app_proxy: WebKit's enforcement (Safari on iOS and the Mac), and whatever the proxy adds to or changes in the pages | The smoke journeys, which fail on anything the policy blocks in Chromium on the production server (`e2e/smoke/test.ts`), and the screenshot tests, which run under it on `vite preview` | The release's checks: no "Content Security Policy" error in Safari's console on Kinopeer Edge while going through the phone's and the desktop's checks (but for Safari's own "Refused to apply a stylesheet", one per `<select>` on the page, SPEC's decision log), and the app still opening from Umbrel (`frame-ancestors 'none'` would stop it in a frame); for a PR that changes the policy, the same on the `preview-lan` stand |
| Find (#511) over a real network: a LAN's /24, how long a machine's resolver takes, Docker's network and its DNS for container names, `host.docker.internal` and the gateway, a real qBittorrent or Prowlarr answering there, Prowlarr's `/login` behind a URL base or a proxy | A faked `FindSystem` on layer 4 (the candidates, the dedupe, the parallelism, the abort); the real `opens` on 127.0.0.1, `localhost` through the system's lookup, a closed port and a TEST-NET address; the real `identifies` against the fakes; the stand with no networks to scan and no names to look up (`NO_NETWORKS`) | By hand on the owner's Docker, with Kinopeer and qBittorrent on a shared network and on the LAN, before the release that ships it; otherwise knowingly not checked |
| Unraid's template (#512): Community Applications reading it, dockerMan turning it into `docker create`, the container on Unraid's network and the appdata folder's owner | `unraid/template.test.ts`, which reads the template with jsdom's XML parser for the image, port, volume and variables the server reads (found in its sources' syntax trees), and starts the real server with the empty variables Unraid passes, which read as unset: the first visitor sets the password and the app saves both addresses | Knowingly not checked: no session has an Unraid server or VM, so a check by hand would hold every template PR on one the owner may not be able to run. At the first submission, after 1.2.0's tag, CA's own Validate and Scan read the template and the repository |
| TrueNAS's catalog entry (`ix-dev/community/kinopeer` in `truenas/apps`): its install form, the data in an ixVolume or a host path and that path's owner, Kinopeer running as 568:568, Renovate's update reaching the catalog | Nothing in this repository: the entry lives in TrueNAS's repository, whose CI installs it with its test values and checks its healthcheck on `/healthz`. What stands in here is the release's check of what the entry relies on (`checks.md` → TrueNAS's catalog entry; the list: DEVELOPMENT → Docker) | Knowingly not checked: no session has a TrueNAS, and the entry's steps can change upstream with no PR here |
| GitHub's real `releases/latest` (#715, #716): the answer's shape, its rate limit for an address without a token, what it does without a `User-Agent`, its CORS answer to the WebUI's page, and which release it names | `server/updateCheck.test.ts` and `src/api/settings/webui.test.ts` answer through a fake `fetch` with the shape GitHub's REST docs give, and the WebUI's smoke journeys with an old release from their fake (CORS checked by hand once, with `curl` and an `Origin`, when #716 was written); edge builds never check (`KINOPEER_COMMIT`), the smoke stand turns the check off, and CI's `docker` job runs the image, which asks GitHub as it starts, but reads only `/healthz` and a page, not what the check found or its log | Knowingly not checked: a check that fails shows nothing and logs `the update check failed`, so the worst case is a notice that doesn't come, not a wrong one; the endpoint and its fields are GitHub's documented, versioned API (`X-GitHub-Api-Version`) |
| qBittorrent telling incoming connections (#799): `connection_status` once a peer from a public address connects, over TCP and over uTP, and what a container sees of its engine (the kernel's name in Docker Desktop, the user IDs of a rootless engine) | `src/torrents/incoming.test.ts` on layer 1 against the statuses and counters qBittorrent 5.3 gives, and `server/container.test.ts` on layer 4 against the files read in such containers, WSL2's kernel name from Microsoft's kernel config (`CONFIG_LOCALVERSION`) | Tried by hand for #799: two qBittorrents 5.3.1 in Docker Desktop on a Mac, and rootless Docker in a container. Not a peer from the internet at an open port on Linux, nor Docker Desktop on Windows |
| Docker Compose (#358): the images starting together, qBittorrent reading the settings its first start writes, Docker's network with Kinopeer's fixed address | `tests/docker-compose.test.ts`, which runs the first start's script in a shell and reads the file for what ties the services together | The release's checks: the install from the checkout in Docker Desktop |
| Real time: the hour before a refused login is retried, the week before a missing torrent's match is forgotten, the hourly cleanup, the notifications' 30-second pass and the waits before a message is sent again (30 s, 2 min, then every 10 min) | Fake timers and the notifier's injected clock on layer 4 | Not checked for real; the logic is small and the timers are the only difference |
| Real time: Kinopeer's own login's lockouts (15 minutes up to a day), forgetting an address a day after its last failure or lock, its 30-day sessions and their daily renewal | An injected clock: `now` in `kinopeerAuth` on layer 4, `LoginThrottle`'s on layer 1 | Not checked for real; the clock is the only difference |

## Shared test data

The fixtures and helpers live in two folders; a test imports what it needs and keeps anything only
it uses next to itself.

- **`src/test/fixtures.ts`:** the data every layer shares. Torrents (`torrent()`, whose byte counts
  follow its `size` and `progress`; `TORRENTS`, `GUESSED`, `DUNE_TORRENT`, `mainData()`), TMDB
  titles as the API returns them (`TITLES`, `page()`, `details()`)
  and as the app's client maps them (`title()`), Prowlarr releases (`release()`, `RELEASES`,
  `DUNE_RELEASES`), the Shōgun torrent's files (`SHOGUN_FILES`, `torrentFiles()`, the `.torrent`
  bytes from `shogunTorrent()`), the Dune release's files (`DUNE_FILES`, qBittorrent's list of them
  in a release's folder from `movieFiles(release)`, the Dune release's own from `duneFiles()`, and
  the `.torrent` bytes from `duneTorrent()`, which qBittorrent's export answers with) and `NOW`, the time the screenshot tests freeze the clock at. It is
  pure TypeScript: no React, DOM or Node APIs, only types from `src/api/*/types`, so the tests of `src/`
  import it as `'../test/fixtures'`, the server tests as `'../src/test/fixtures.ts'` and
  `e2e/fixtures.ts` re-exports it for Playwright, adding only what needs the browser (the poster
  SVGs, the `.torrent`s as `Buffer`s, and `DUNE`, the Dune torrent with the info hash its `.torrent` has). Every helper takes overrides: when a test needs other
  defaults, it passes them (or wraps the helper, as the Downloads tests do for their 1 GB rows)
  rather than copying the function. The screenshot baselines are rendered from this module, so a
  change to a name, size, date, order or `NOW` re-renders them. Its data names no real tracker,
  release page or release group (`CLAUDE.md` → Conventions): indexers are `Indexer A` to `Indexer D`,
  pages and announce URLs are on `example.org`, `example.com` or `.test`, and release names keep
  a real naming style with made-up groups (`-GRPA`) and no voice-over studios. The studios
  `parseRelease` recognizes are product logic, so they stay in it and in its own test.
- **`src/test/render.tsx`:** `renderWithRouter(ui, entries)` renders under a `MemoryRouter` at the
  last of `entries`, for screens that read the URL or navigate; `<Where />` rendered next to them
  shows the current path, which `where()` reads back. `saying(text)` matches a live region by its
  text, as the `name` for `findByRole('status')` or `'alert'`. `fakePoll()` is a `PollSource` whose
  state the test sets (`set`), for what shows the poll or needs one to pass on. API mocks stay in each test file
  (`vi.mock`, hoisted), so a reader sees what the test replaces without opening another module.
  A mock of calls that run several at a time with an `AbortSignal` (the title lookups) holds its
  answers until the test lets each one through and rejects once its signal aborts, as `fetch` does,
  and the test sends more of them than run at once: a mock that answers at once never has a call in
  flight when another one lands, so it can't show one call stopping or repeating the others (#239,
  `holdSearches` in `useTitleMatches.test.ts`).
- **`src/test/held.ts`:** `held<T>()`, a request that settles when the test says so: its `promise`,
  for a mock to return, and its `resolve` and `reject`, for what happens while it's on its way.
- **`src/test/languages.ts`:** `giveBothLanguages()`, which `src/test-setup.ts` runs before every test
  so each starts with both languages' texts, `withoutTexts(language)` for a page that hasn't loaded a
  language yet, `failRussianLoads()` for a page whose every load of Russian's texts fails from then
  on (an update left it behind, or it's offline without the service worker), and
  `russianUnreachable()` for both at once, as the language switch's tests need.
- **`src/test/sharedState.ts`:** `resetSharedState()`, which `app` and `logic` run after every test, puts back
  what the app's modules keep while the page is open and need no DOM to keep. A new such state is reset there.
- **`src/test/oxlint.ts`:** `lint(files)` lays the files out as in the repository beside a copy of
  the root's `.oxlintrc.json`, runs oxlint over them as `npm run lint` does and returns each problem's
  rule, file and line, so a rule's test can plant a violation where an override applies. It throws
  when oxlint couldn't read a planted file, skipped one or refused to run, so a check of what a rule allows can't
  pass on a file no rule read.
- **`server/test/fakes.ts`:** `listen(handler)` starts a handler on a free port and returns its
  origin, `serve(middleware)` does the same for the middleware under test with Vite's 404 fallback,
  `closeServers()` closes everything in `afterEach`, the connections a test left open included,
  `bodyOf(request)` reads a body. `silentService()` is a service that never answers, with
  `received` (a request reached it) and `closed` (Kinopeer gave that request up);
  `abandon(url, received, init)` sends a request and aborts it once `received` resolves, as a
  browser that leaves does; `settlesWithin(promise, ms)` says whether a promise settled in time.
  A test that expects a time limit to run out after the request has reached the service, as one that
  waits for `closed` does, or after the answer has started, runs the limit out itself: a busy
  machine can use up 50 ms of the real clock before that (#841, #849). `stillClock(app)`
  (`server/test/clock.ts`) puts the limits on `setTimeout` and `AbortSignal.timeout` on a clock the
  test then moves. One that expects only the failure needs none of this: it is the same either way.
  `fakeQbittorrent()` is a qBittorrent with one user that hands out SID cookies, can expire them
  and records the requests past the login; behind the login it serves the fixtures' torrents
  (`/torrents/info`, `/sync/maindata` with a delta after the first `rid`), the trackers, and adding
  (`/torrents/add` is parsed into `added`, a magnet link to a torrent it lists refused with 409, as
  qBittorrent 5.2 does, or `200 "Fails."` with `legacy`, `/torrents/files` answers the `files` a test set for a
  hash, `/torrents/filePrio` changes them, `/torrents/renameFile` renames one of them (409 for a
  path it has no file at, a new path another file has or a listed torrent without `files`, 404 for a
  hash it doesn't list), `/torrents/export` answers the `.torrent` bytes a test set in `exports` for
  a hash (409 for a listed torrent without them, one without metadata, 404 for a hash it doesn't
  list), `/torrents/start` and `/stop` answer OK and leave the
  state as it is, as qBittorrent does until its next refresh; with `legacy`, qBittorrent 4.x,
  they answer 404 and `/torrents/pause` and `/resume` answer OK instead; `/torrents/info` asked with
  `tag` lists only the torrents with that tag, and `/torrents/addTags` and `/removeTags` change
  them). `fakeTmdb()`
  answers the API (a title's details from the fixtures, TMDB's 404 for one it doesn't have, 401 for
  the key `bad-key`), the authentication check (`good-key` passes) and the image host, recording
  what reached it. `fakeProwlarr()` serves its sign-in page at `/login` to anyone, with Prowlarr's title, as Find
  (#511) reads it; everything else wants its key in `X-Api-Key` (401 otherwise): the
  status check, the indexers' status (`indexerStatus`, none failed by default), a search with the fixtures' releases (their download links carry the key, as
  Prowlarr's do) and a download: the Shōgun `.torrent` for the link `shogun`, a redirect to a magnet
  link for `magnet`, 404 for anything else. `fakeTelegram()` is Telegram's Bot API (7.0 and later)
  for the bot `TELEGRAM_TOKEN`, 401 for any other token (`UNKNOWN_TELEGRAM_TOKEN`; a renewed token of
  the same bot is `RENEWED_TELEGRAM_TOKEN`, another bot's `OTHER_TELEGRAM_TOKEN`): `getMe`,
  `getUpdates` with a /start from each chat in `started` (409 while `conflict`), and `sendMessage`,
  which a chat not in `started` refuses with a 403; `down` answers every call with a 502,
  `unavailable` the methods it names, `hold` keeps the answers until it resolves, and `sent()` lists
  the messages. `fakePushService()` is a push service: `subscribe(path)` gives a subscription on
  it, with a browser's keys (`fakeBrowser()`) that decrypt what's sent there, and as a real one
  (RFC 8030, 8292) it refuses a push without a `TTL` (400) or a VAPID token for its origin, good for
  at most 24 hours and verified by the key it names (401), and answers 404 at a path nothing
  subscribed; `answers` sets a path's status and `Retry-After`, and `pushes` lists what it took,
  decrypted. `fakeNotifyApp()` is Notify!'s Live Activity API, written from its OpenAPI document
  (`https://getnotifyapp.com/apidocs/openapi.json`, "Notify! Gateway API" 1.0.0, read 2026-11-28), for the device `NOTIFY_DEVICE` and the token
  `NOTIFY_TOKEN`, 403 for any other: a `GET` on the device lists its activities, a start (`new=1`)
  gives `LA000001`, `LA000002`… with Apple's 8 hours, an update merges what's sent (410 once ended or
  swiped away, which `dismiss(id)` does) and a `DELETE` ends one; it refuses a body sent without `Content-Type: application/json`
  (400), `down` answers every call with a 503, `hold` keeps every request waiting until the promise it's set to settles, `answers` queues the next answers whatever was asked,
  `activities` holds each one's state and content, and `seen` lists the requests. A service that never answers is `silentService()`; a test that needs
  one to misbehave in another specific way (an answer that isn't a `.torrent`, a body that comes
  in parts) writes that handler inline with `listen`.
- **`src/test/failedLinks.ts`:** every way a call to qBittorrent, Prowlarr or TMDB fails and
  `namesTheFailedLink`, the check each place that shows one runs: Places that name a failed link, below.
- **`server/test/integration.ts`:** the stand for layer 5, below.

## Places that name a failed link

What a person does about a failure depends on which link failed: Kinopeer's server, the service
behind it, the service's key, or in the WebUI build qBittorrent not giving what it keeps for the
page, so the message names that link. Each place that shows such a failure reads who failed its
own way, so one check runs every way to fail through every place (#600):

- **The ways.** `WAYS` in `src/test/failedLinks.ts` lists, per build and service, what the
  service's client throws for each way its call fails and the link that failed then: Kinopeer's
  server not answering, a sign-in proxy redirecting, something answering in its place, the service
  failing, no key or a refused one, and in the WebUI build qBittorrent not answering when its store
  is read, with something in front of Kinopeer answering a status the service gives too (404,
  409), which a place mustn't read as the service's refusal. A new way to fail is a row there, and
  every place's check runs it; a new kind of link
  is a member of `Link`, which every place then has to say.
- **A place's check.** The place's own test file calls `namesTheFailedLink` once, beside its other
  tests, with its own mocks: `show` renders the place with its call failing with the given error
  and returns the smallest element that shows the failure, its alert or banner, or the screen or
  the sheet where a failed state takes the content's place (or the accessible name, for the poll's
  ring), and
  `says` gives a phrase per link. Every way checks that the element says its link's phrase and no
  other link's, so two links can't quietly share a text; a place that says the same for two links
  gives both the same phrase, which the declaration then shows (the add sheet's fetch names
  Prowlarr for its key and for Prowlarr alike). A component handed the poll's or the session's
  reading (`unreachable`) is handed `unreachable(error)`, as the poll and the session read it.
- **The registry.** `src/test/failedLinks.test.ts` reads every module of `src/` with Vite's parser
  and takes as a place each that imports, as a value, what reading who failed takes (`READERS`:
  `unreachable`, `unreachableText`, the clients' failures a place tells apart, the shared failed
  states). Each must be in `PLACES`, with the test file that runs its check (which must import
  `namesTheFailedLink`), or in `NOT_PLACES`, with why it shows nothing itself (a client, a hook
  that reads for a place, a state the places show). A new place fails it until it's listed.

What it doesn't see, so review does:

- A place with one fixed text for every failure that imports none of `READERS`: it reads no
  failure, so the registry can't tell it shows one. A text that names qBittorrent for an action's
  failure goes through `qbtFailedText` (`src/lib/unreachable.ts`), which is one of them, so the
  torrent actions are places (#611); the toasts for a sheet closed before its save failed, which
  name no service ("Open them again to check"), aren't.
- A second place in a module already listed: the registry knows modules, not each spot in them.
- That a place's test file runs that place's check: the registry checks only that the file imports
  `namesTheFailedLink`, so a module mapped to a file that checks another place passes it.
- A phrase that names no link: a place's check pins the phrase it has, so one that names no
  service passes as it is; review reads the phrases a check declares.
- Why a service didn't answer (`failureText`'s causes) as against who: the check reads who.
- A call the app gives up itself (an abort, the poll's time limit): no client throws it as a link
  failing, so it isn't a way.
- Where the failure shows: a place's check reads its text, so a failure that should show under
  what was loaded rather than in its place keeps its own test (Search's next page).
- The forms that save a connection through the settings client (`QbittorrentLoginForm`,
  `ProwlarrKeyForm`, the TMDB key's), whose failures are the server's own check of the address
  (`SettingsError`'s codes), and Telegram's, push's and Live Activity's (`LiveActivityForm`), which don't reach these services.
- Russian: the checks read the English texts; a Russian text that loses its context is the
  locales' tests' and review's.
- A namespace import (`import * as api`), whose names the registry doesn't read; the app has none
  of the readers imported that way.

## Integration tests

Layer 5 checks the contract between a client in `src/api/*` and the route in `server/` that serves
it, which no other layer sees whole: the screens mock the clients, the client tests mock `fetch`,
the server tests send requests by hand. `startKinopeer()` (`server/test/integration.ts`) starts the
fakes, a data directory of its own (`mkdtemp`) and the real `kinopeerServer()` with an
environment pointing at them (`QBITTORRENT_URL`, `PROWLARR_URL`, `TMDB_API_URL`, …, logged in to
qBittorrent as admin), chained the way `server/main.ts` chains the routes; `stopKinopeer()` in
`afterEach` closes everything, restores `fetch` and removes the directory. A test passes `env` to
change the environment (a variable set to `undefined` is unset: no login, no Prowlarr, a dead
port), `writableData: false` to make every write fail, `tmdbProxy` to put the real TMDB proxy
worker (`tmdb-proxy/worker.ts`, `serveTmdbProxy` in `server/test/fakes.ts`) in front of the fake
TMDB at `TMDB_PROXY_URL`, which is empty otherwise, so no test reaches the deployed one (with
`overLimit` its rate limiter refuses every call, as for an IP over its limit), `container` to have
the server run in a container whose system (`ContainerSystem` in `server/container.ts`: its files,
name lookups, route out and interfaces) the test fakes (without it the server runs as outside a
container, even where the tests run in one), `find` for what Find (#511) reads and the ports it tries
(`SettingsConfig['find']`; without it, the real system with no networks of its own and no names looked up, `NO_NETWORKS`, so
no test sweeps the network it runs on or waits for its resolver), `notifyIntervalMs` for how often the notifier's pass runs once
the test starts the server's jobs (`startJobs`, which the stand hands back and doesn't start itself, without the usage heartbeat or the telemetry relay, which only an official build has (#838), or the update check, since the stand is a checkout's server (`checkout`), so no test sends to Kinopeer's PostHog project or asks GitHub for its latest release; its stop resolves once the Live Activities are ended), `stopWithinMs` for how long that stop waits for them, and the fakes' options. Kinopeer's own login is off on the stand (`KINOPEER_AUTH: 'off'`, as on Umbrel), so a test
about another route needs no session; a test of the login unsets it (`env: { KINOPEER_AUTH:
undefined }`). The sign-in lock's clock stands still on the stand, so the wait it answers with is the
whole lock however long the machine takes; a lock that ends is `LoginThrottle`'s own test.

The clients call `fetch('/qbt/api/…')` with a path, as in the browser, which Node's `fetch` can't
resolve, so the stand stubs `globalThis.fetch` with an adapter: a request for a path goes to the
stand's origin with the cookies of a jar (what the server or a proxy in front of it set with
`Set-Cookie` comes back as `Cookie`, as `credentials: 'same-origin'` does), and a request for a
full URL, the server's own to the fakes, goes out untouched. It answers nothing itself: every
response is the real server's. The stand records what the server got from the browser
(`received`, with the cookies), keeps a copy of every answer (`responses`, to check that a key or
a password is in none of them) and exposes the stores, so a test can look at what was saved.

The files are one per service or route (`server/integration/`) and
`flows.test.ts` for what crosses several routes: logging in to qBittorrent, adding a release from
Prowlarr's result to a started torrent with files skipped (`src/releases/addRelease.ts` with the
real `readTorrentFile`, which Node runs as is: `crypto.subtle`, `File` and `FormData` are there),
and a guess against the user's choice in the matches. To add a contract, call the client, then check
what the fake saw (`qbittorrent.seen`, `prowlarr.seen`, `tmdb.seen`), what the server answered and
what it saved; a service's new behavior goes into its fake, not inline. The tests wait for nothing
real: `addRelease` gets a `wait` that resolves at once, and the fakes answer at once. A new or
changed route that a client in `src/api/*` calls gets its test here in the same PR, and when the
route reaches a service, that service's fake in `server/test/fakes.ts` learns the new request in the
same PR too, so the client tests and the smoke journeys don't drift from it. A route no client calls
(`/healthz`, the static files, a job) stays on layer 4. The integration tests are typechecked by
`tsconfig/tsconfig.integration.json`, with the bundler's module resolution, since the clients import without
file extensions; the rest of `server/` stays under `tsconfig/tsconfig.node.json`, which checks the `.ts`
imports Node needs.

## Coverage

`npm run test:coverage` runs the Vitest layers with `@vitest/coverage-v8` and prints a table per
file, plus an HTML report in `coverage/` (git-ignored). It measures the TypeScript files that
`coverage.include` in `checks.json` matches, not the config and data files beside them (#283), and
leaves out what `coverage.exclude` matches: the tests, the shared test folders and setup, and
modules with no behavior to cover. `vite.config.ts` reads both, and its comment over `coverage` says why
each kind is left out. CI runs the same in the `check` job, adds the totals to the job summary
(`scripts/coverage-summary.mjs`), uploads the HTML report as the `coverage` artifact and records
the totals as actual values ([QUALITY.md](QUALITY.md) → The actual values).

The checks guard compares `coverage` in `checks.json` with `main`'s ([QUALITY.md](QUALITY.md) →
The checks guard). The run fails under a threshold
for lines, statements, functions or branches (`coverage.thresholds` in `checks.json`), each set two
points under that total on the day it was set, rounded down. The threshold is a ratchet: when the
totals have grown and stayed there, raise it to two points under them, in the PR that got them
there or in one of its own; never lower it to get a PR through (the guard marks a PR that does as a
weakening). A PR that lowers the totals says why in its Tests section (a module left uncovered on
purpose, with the reason). The numbers are there to show what a PR leaves uncovered; the threshold
only keeps that from slipping by unnoticed. It applies to the whole run, so
`npm run test:coverage -- --project server` alone fails it: coverage is measured over all three projects.

## Lint rules for tests

oxlint runs its `vitest` plugin on the test files (`.oxlintrc.json`, the one in the root: `npm run lint`
turns nested configs off, [QUALITY.md](QUALITY.md) → What it marks): no two tests with the same
title, no `.skip` or `.only` left behind, every test has an `expect`, no test defined inside a
condition. Its `no-restricted-properties` stops `vi.restoreAllMocks()`, `vi.unstubAllGlobals()`
and `vi.unstubAllEnvs()`, since Vitest's config does what they do before each test ([What a test
puts in place outside its own tree](#a-test-that-can-fail)); the 2026-11-10 retro moved that rule
here after three new calls in one batch (#309, #323, #334).

## Reviewing a PR's tests

*The testing component's rules, version 2.4, in Kinopeer's words ([above](#testing)).*

Three steps, each by whoever can do it best:

1. **The author checks what doesn't need judgment** before marking the PR ready: `npm run
   test:mutants` with every survivor accounted for and every new or changed test seen red ([A test
   that can fail](#a-test-that-can-fail)), and the Tests section filled in by the template, one row
   per test with its layer, every uncovered part with its reason, each
   [neighbour](#choosing-a-layer) answered, and what Stryker leaves alone broken by hand. The docs
   too, every file that describes what the diff changes: `CLAUDE.md` and the files in its docs
   table (`README.md`, the guides in `docs/install/`, `CONTRIBUTING.md`, `SECURITY.md`, SPEC, ARCHITECTURE, the rules in `.claude/rules/`,
   COORDINATOR, DEVELOPMENT, this file, QUALITY, the changelog), the release and review skills in `.claude/skills/`, and the
   PR template, the workflows and the config, whose comments are docs too, with `.env.example`; 30
   of the 2026-11-08 batch's findings sat in files the old rule didn't name (#287's README
   promising "multilingual" for two languages, #296's changelog entry describing no change, #300's
   runbook). The whole tree grepped for each number or name the diff changes (a width, a version, a
   count: #227 left SPEC at 380px), by its old value and each word of an old name on its own
   (`git grep -n -I '380px' -- ':!package-lock.json'`; #261 grepped `kinoseed-tmdb` and left
   "Kinoseed's included"; #258 changed README's port 8795 and left ROADMAP's), since a list of
   folders falls behind, then those files' paragraphs about what the diff changes read through,
   since a claim by meaning has no name to grep (#257's Search paragraph still said "as in
   Downloads, on both layouts"). Each claim is checked against what it describes:
   the code and the tree; the service's own documentation page, opened rather than remembered
   (#299's social preview rule, #300's name of a GitHub option), with each statement the diff
   makes about another system listed in the PR's Docs section beside where it was checked, the run
   or the page (#513's, #524's and #577's install docs drew about 65 findings in the 2026-11-24
   batch, many of them claims about Docker, Unraid, its app catalog or qBittorrent); the words the UI shows (#287's
   alt text named the filters otherwise); the doc it points at (README against SPEC); and a step
   in a checklist, whose pointer resolves and whose check can pass as written (#300 pointed at
   "steps 3 to 6" of a five-step description). The changelog's entry names every change a user sees
   (each text, label and screen the diff changes) and claims no more than the code does (#314 and
   #332 left a change out, #323 and #339 claimed more). A doc about how things are now doesn't copy
   a count or a list that the code or CI holds (the keys of a budget, the folders a config names,
   the callers of a function, a measured value): it says what that is and where it lives, so
   nothing is left to fall behind (#379's skill and #388's `mutants.yml` and `tsconfig/tsconfig.node.json`
   each missed a folder `checks.json` had gained; #340 and #388 stated counts the head didn't have,
   #379 a size measured over a stale `node_modules`). A dated record (SPEC's decision log, a retro's row, a trial's report) keeps its numbers as
   of its date. Each list the change adds to gets the new item (SPEC's decision log,
   newest first, the blind spots). Rereading one's own tests for judgment finds little: the author sees what they
   meant to write. So once the work is done, before the PR is marked ready, `/code-review`
   runs on the branch in a fresh context, a subagent started for it that hasn't seen the work (`/code-review high` reads in
   the context that calls it), each bug it finds in the PR's own change fixed, red test first
   (below), and any other finding fixed or declined in the PR's `Code review` line, which names the commit
   it ran at, with why: in the batch the retro of 2026-11-24 read, the
   deputy's rounds found 63 blocking `A·clear` findings, mostly bugs in PRs' own changes (an edge, a
   case named in Neighbours that no test ran, a request that outlives its screen), many of them through its
   `/code-review`, and each cost a round of CI, mutants and review that a run before the first
   round can save.
2. **The deputy reviews**: a cloud routine that acts as the owner's GitHub account, the one
   reviewer and approver of every PR, woken when the PR is marked ready for review. How it reviews,
   posts its rounds, judges the checks guard's marks, and what it leaves to the coordinator and the
   owner is the `deputy` skill (`.claude/skills/deputy/SKILL.md`). The tests are reviewed with the
   `test-review` skill (`.claude/skills/test-review/SKILL.md`), the code with `/code-review`.
3. **The author answers each round** that leaves findings open. The round converts the PR to a draft
   and wakes the author's session (its Auto-fix). The author fixes. When the fixes change production
   code, `/code-review` runs on them as in step 1, in a fresh context, over what they change in the
   PR's own diff (`git diff <the round's commit> HEAD` before `main` is merged in), told to look for
   what else uses each thing they change. A fix the round itself suggested is no safer: in the batch
   of #705–#840 a round's fix brought a new blocking bug eight times in seven PRs (#744, #763, #768,
   #774, #812, #815, #822), in five of them with a fix the round had offered. It doesn't find
   everything (#789's author ran it on round 1's fixes, it had 9 findings, and round 2 still found a
   blocking one). Its result goes into the `Code review` line, as step 1's does. Then the author
   posts one comment headed `Fixes for round <n>`, at the commit the next round should see: each
   finding fixed (its commit) or declined (why), the tests written for the fixes and what was broken
   to see each red, each survivor in CI's mutants report at that commit that the `Mutants` line
   doesn't account for, a merge of `main` and its conflicts, the docs grepped again for what the
   fixes changed (#230's fix left two sentences stale), and the description's What, Tests and Docs
   brought to that head, since the retro counts from the description (11 findings in the 2026-11-08
   batch: #273's What kept the claim its fix removed, #298's Not covered described the step before
   the fix, #291's Docs list named a hunk a merge of `main` had dropped). Then the author marks the
   PR ready again, which starts the next round.

The author opens the PR as a draft, and once step 1 is done marks it ready (`gh pr ready`) and
turns on auto-merge (`gh pr merge --auto --squash`), each time it marks the PR ready: GitHub
merges it when the deputy approves and the checks pass. Marking a PR ready is what wakes the
deputy, so a PR that needs a round while it isn't a draft goes back to a draft and is marked
ready again (`gh pr ready --undo`, then `gh pr ready`; in a cloud session, through the routes
below). That's the case after a push that changes
the diff of an approved PR, since `main`'s ruleset then dismisses the approval; a merge of `main`
that leaves the diff as it was keeps the approval and needs nothing. A commit after an approval fixes what the PR already
does; a new request goes into a PR of its own (`CLAUDE.md` → Conventions). `CHANGELOG.md` merges
with `merge=union` (`.gitattributes`), which keeps both sides' lines, this branch's first, without
a conflict once the branch has `.gitattributes` (a branch cut before it conflicts there on its
first merge of `main`). A line both sides rewrote then stays twice, also without a conflict (#241
rewrote a bullet #231 had added), so after a merge of `main` the author checks `git diff
main...HEAD -- CHANGELOG.md` for a line the PR adds beside `main`'s version of the same entry and
keeps one.

In a cloud session GitHub's GraphQL is refused, so `gh pr view`, `gh pr ready` and `gh pr merge`
fail. The cloud proxy serves REST in their place, `<n>` being the PR's number:

- reading: `gh api repos/kinopeer/kinopeer/pulls/<n>`, its `/reviews`,
  `repos/kinopeer/kinopeer/issues/<n>/comments` and `repos/kinopeer/kinopeer/commits/<sha>/check-runs`;
- marking ready: `gh api -X POST repos/kinopeer/kinopeer/pulls/<n>/ccr/ready_for_review`, and back
  to a draft: `gh api -X POST repos/kinopeer/kinopeer/pulls/<n>/ccr/convert_to_draft`;
- auto-merge: `gh api -X PUT repos/kinopeer/kinopeer/pulls/<n>/ccr/auto_merge -f merge_method=squash`
  (`-X DELETE` turns it off);
- a merge at a given head:
  `gh api -X PUT repos/kinopeer/kinopeer/pulls/<n>/merge -f merge_method=squash -f sha=<sha>`,
  which GitHub refuses when the head is no longer `<sha>`.

An outside contributor's PR ([CONTRIBUTING.md](../CONTRIBUTING.md)) gets the same rounds, but the
maintainer's session takes the author's part: it fills in the Tests section, runs the mutants, sees
the tests red and answers each round, with commits to the contributor's branch (they leave "Allow
edits by maintainers" on) or in a PR of our own that takes their commits. The deputy asks the
contributor for nothing the template's own line leaves to the maintainer.

Dependabot's PRs (`.github/dependabot.yml`: once a month, grouped) skip the rounds and the
template. They change only versions, in `package.json`, the lockfiles, the workflows' `uses:` and the `Dockerfile`'s image digest,
and a round would have nothing of ours to read; what the deputy does with them is in its skill.
One that fails, or a major that needs our code changed, is closed, and the update goes into a PR
of our own with the fixes, which gets its rounds. The retro leaves them out of its batch and its
count ([QUALITY.md](QUALITY.md) → The retro). A PR's CI doesn't run
everything they move: Wrangler (`tmdb-proxy/`) runs only in `tmdb-proxy.yml` and
`telemetry-relay.yml`, and the `docker/*`
actions other than `setup-buildx-action` and `build-push-action` only in `edge.yml` and
`release.yml`. So they first run in the Edge run on `main` that the `tmdb-proxy` PR, or a
`github-actions` PR that changes `edge.yml` or `tmdb-proxy.yml`, starts when it merges, and
`release.yml`'s actions at the next tag (the `release` skill's `checks.md` → The release workflow's actions). The
`tmdb-proxy` PR's merge also starts `telemetry-relay.yml`, which deploys the new Wrangler straight
to the production relay every released WebUI build calls: after merging it, check that run and
that `relay.kinopeer.com` still answers (`docs/DEVELOPMENT.md` → The telemetry relay).
Stryker runs on an npm PR in `mutants.yml`, as a dry run, since #285: before it a root npm PR
didn't start that workflow, and TypeScript 7 (#275) broke Stryker unseen until the next PR with
code.

A real bug that `/code-review` finds in an open PR's own change is fixed in that PR, red test
first, without an issue: it never reached `main`. The round that reports the bug records the
missing test under check A as well, as one finding with the bug, since the test that should have
caught it wasn't there (left to the next round, four such bugs in #230, #231 and #247 were never
counted). A bug that reached `main` follows [When we find a bug](#when-we-find-a-bug).

Until 2026-11-15 a separate local session reviewed each PR, posted its rounds as comments headed
`Test review, round <n>` with a "ready to merge" verdict, a fresh session gave the guard's marks a
second review, and the owner approved each merge; the retro reads those comments for the PRs
before it.

## Improving the system

*The testing component's rules, version 2.4, in Kinopeer's words ([above](#testing)).*

The rules in this file, the skill and the PR template are a system that should need less and less
correcting. Every review finding says something about it: either the author slipped on a clear
rule, or the rule was missing, unclear, or said one thing here and another in the skill. A retro
reads those findings in batches and changes the system where a finding repeats, until a batch
changes nothing.

**What each finding carries.** Besides the file, the defect and the fix, the review tags it
`[<check> · <rule>]`, or `[<check> · gap: <reason>]` with what the missing rule would say: the check is the skill's letter (A–K without J, which was retired on 2026-11-03; the same in every round), the rule is
one of:

- `clear`: the rule says it plainly and the PR didn't follow it.
- `gap`: no rule covers it, or the one here can be read the other way.
- `conflict`: this file and the skill (or the template, or `CLAUDE.md`) say different things.

Each finding is tagged once, in the round that first reports it. A later round that finds it still
open lists it as `still open (round <n>)` with no tag, and the retro counts each PR's findings once,
from the deputy's rounds only: the author's `Fixes for round <n>` comments repeat the tags.

The reviews are the log: no other file to keep in sync. Escaped bugs keep their own
record, the issues of the Bug type with their `test-gap:*` labels
([When we find a bug](#when-we-find-a-bug)).

The retro that reads them, every fifty merged PRs, is the whole quality system's, not only the
tests': [QUALITY.md](QUALITY.md) → The retro, with the table of past retros. A `conflict` doesn't
wait for it: the reviewer says in the report what disagrees with what, and the next docs PR settles
it.

## Screenshot tests

Unit tests run in jsdom, which has no layout, so they can't catch a button in the wrong place or a title that doesn't clamp. Screenshot tests do: Playwright opens the built app (`vite preview`) in Chromium and compares each screen with a baseline PNG.

- **What's covered:** what only the browser sees, one baseline per layout or state, in the dark theme and Russian unless said otherwise. Specs are in `e2e/*.spec.ts`, baselines in `e2e/__screenshots__/`.
  - The sizes: `playwright.config.ts`'s default viewport (the phone), the constants in `e2e/app.ts` and the viewports the specs set, each for a layout: a phone, also with a notched iPhone's safe area (a DevTools override gives Chromium), a tablet with the tab bar over the centered column, desktop and its icon rail, the labelled sidebar at its narrowest, and full HD for the table's columns.
  - The light theme in English, on the screens where its colors show: every status and the sidebar, rows that lie on the page's background and cards on `--sunken` rather than a surface (#432), and badges on posters, which keep the dark theme's colors (#460).
  - Which screens and states: each spec's tests, named for the state they shoot, and the baselines under `e2e/__screenshots__/`. They aren't listed here: a list of them went stale with nearly every screen a PR added (#462, #463, #474, #486, #489, #498), and `ls e2e/__screenshots__` or the specs' test names answer what is covered.
  - Only the server build: the screenshot tests serve `vite preview` of `npm run build`, so what only the WebUI build shows (`webui.md` → What the WebUI build shows: its login, Settings' rows and sheets in its Sign-in section) has no baseline. Not a blind spot, since the WebUI's smoke journeys start that build in a real browser, but no layer compares its pixels; in their place a PR that adds or changes such a screen posts the author's screenshots of each of its states, taken from the WebUI build served by a real qBittorrent, before it's marked ready, and its Tests section says that's why it has no baseline (#825).
  - Text over an image: axe leaves it out, so `textContrasts` (`e2e/contrast.ts`) measures it from the pixels it lies on, and `e2e/headers.spec.ts` holds the title's and the torrent's headers to AA over plain posters, in both themes (#866), and the phone's bar over them once the page has scrolled under it, with its screenshots (#903).
  - An animation driven by the scroll (`PageBar`): `toHaveScreenshot` in `e2e/test.ts` leaves the animations alone under reduced motion (`animationsFor` in `e2e/contrast.ts`), since Playwright's `animations: 'disabled'` finishes each one first and would show such an animation at its end wherever the page is.
  - A behavioral `expect` in a spec only gets a screen to its state, or checks what jsdom can't see (where a click lands, sticky positioning, a container query, a real `<dialog>`); behavior itself is layers 1–4.
  - A state that exists only with motion on, such as a sheet stepped back behind another, gets its screenshot with `test.use({ reducedMotion: 'no-preference' })` once every animation on the page has settled, since the other screenshots run with motion off (`playwright.config.ts`), where it never shows (#773, a raised sheet whose rounded top was lost only while stepped back).
  - A test that puts a finger or a mouse on a sheet it just opened, or reads where the sheet is, first waits for its opening slide with `atRest` (`e2e/app.ts`): `toBeVisible` holds already while the sheet is still below the screen, with motion off too, and a finger put down then is the backdrop's (#839). `openKeyboard` (`e2e/downloads.spec.ts`) waits for it itself (#886).
- **Accessibility:** every screenshot also has axe read the state it shows, the whole page for a screenshot of an element, against WCAG 2.2 AA as axe checks it, and compares the count of elements that break each rule with its budget under `budgets.accessibility` in `checks.json`. The read is inside `toHaveScreenshot`: the specs and the modules they share steps from (`app.ts`) take `test` and `expect` from `e2e/test.ts`, not from `@playwright/test` or `playwright/test`, which oxlint refuses in every file under `e2e/` but `test.ts` and the smoke and performance tests (their default export and `mergeExpects` too), so a new screenshot can't be taken without it. A new screenshot gets its budget in the same PR: its test fails without one, naming what to add. What the reads find, why a count must equal its budget and what fails are in [QUALITY.md → The accessibility budget](QUALITY.md#the-accessibility-budget).
- **No live services:** `e2e/app.ts` answers `/qbt`, `/tmdb`, `/tmdb-img`, `/prowlarr`, `/api/settings` and `/api/matches` from the shared fixtures (`src/test/fixtures.ts` through `e2e/fixtures.ts`), matched by URL pathname (a glob like `**/tmdb/**` would also catch Vite's `/src/api/tmdb/` modules). Posters are generated gradients and the release's `.torrent` is built from the fixtures too. The app version in Settings is masked, so a version bump doesn't change the screenshots. The clock is frozen, animations are off and the service worker is blocked. Text is always grayscale (`--disable-lcd-text` in `playwright.config.ts`): left to itself, Chromium now and then draws part of a page's text in grayscale instead of LCD, as it did in two screenshots in CI (#145). What triggers it wasn't found, and a page can't see it, so a test can't wait it out. Nor does Chromium redraw only the part that changed and keep the rest as drawn (`--disable-partial-raster` there): with that, the edge of a poster's circle behind the drawer came out in one of two ways, depending on when each poster came (#929).
- **Tolerance:** Playwright compares each pixel with its baseline in the YIQ color space and counts the ones that differ by more than `threshold` (0 strict, 1 lax), setting aside those it takes for anti-aliasing; a screenshot fails on one such pixel, since `maxDiffPixels` stays 0. The threshold is `budgets.screenshotThreshold` in `checks.json`, which `playwright.config.ts` reads and refuses to start without, and `tests/checks.test.ts` checks that the config hands it to `toHaveScreenshot`. A budget there, it is a weakening the checks guard marks when raised or removed ([QUALITY.md → What it marks](QUALITY.md#what-it-marks)). Playwright's own default, 0.2, let a moved element through (#392): the poll's ring behind a sheet's scrim moved after #376, and its most changed pixel came to 0.194, since the dark theme's `--scrim` leaves 36% of the contrast behind it. 0.1 was chosen on 2026-11-18 (#459); it let a hover through (`--hover` over a dark card changes a pixel by about 0.05, #706), so on 2026-12-07 the noise was measured again with Playwright's own comparator, finding for each PNG the smallest threshold that passes. The whole suite (164 PNGs) was rendered three times on an arm64 Mac and three times under Docker's amd64 emulation: arm64 against amd64 differed by at most 0.009, and runs on one machine by at most 0.008 (a level or two of a glyph's or a rounded corner's edge), but for three sources that this measurement found and that were then fixed: the dotted underline of the "N indexers didn't answer" link, drawn about 1.1px thick in some runs and 1.4px in others with the same layout (up to 0.147; `text-decoration-thickness: auto`, now a fixed `1px`, which looks the same); two screenshots taken with the pointer still over the button just pressed, which Chromium shows hovered in some runs and not in others (up to 0.1; the tests now move the pointer off, as others do); and the corner of a sheet's outline in two baselines that no run renders any more, on either machine (0.05; re-rendered). After the fixes, three more arm64 runs and one amd64 run differed from each other and from the baselines by at most 0.0088, so the threshold is 0.02, about twice that: it fails the hover at about 0.05, the poll's ring behind a scrim at 0.194 and a line of text behind a modal shifted by 3px at 0.165, so a hover's screenshot needs no threshold of its own. At that value what a screenshot misses behind the dark scrim is a change whose own contrast is under about 0.06 on that scale; the same state without the sheet has a screenshot of its own where it counts. A new source of noise shows as a screenshot that fails in one run and passes in the next: find what draws it differently and fix that, as above, rather than raising the threshold.
- **Docker only:** fonts render differently on macOS and on other Linux setups (about 1% of pixels, enough to fail), so baselines are rendered only in the Playwright image. `npm run test:visual` runs the tests in it with Docker; `node_modules` for the container is kept in a Docker volume, not the host's. Arguments go to `playwright test`, e.g. `npm run test:visual -- e2e/search.spec.ts`.
- **Parallel worktrees:** each checkout, every git worktree included, gets its own `node_modules` volume, `kinopeer-visual-nm-<folder>-<checksum of its physical path>` (`scripts/playwright-docker.sh`, shared with the README screenshots), so runs in several worktrees at once don't reinstall it under each other. A run installs only when the volume wasn't installed from this `package-lock.json`, in this image, for this architecture (`scripts/install-node-modules.sh`, a stamp in the volume says which), so the first run in a worktree takes a minute longer and later ones skip `npm ci`. Since `npm ci` no longer runs every time, a run that fails inside `node_modules` (a missing module, a binary for another platform) is fixed by removing that checkout's volume and running again. Two runs in the same checkout still share `test-results/` and the baselines, so run one at a time there. Each volume takes about 250 MB, so it's labelled with its checkout's path (`kinopeer.checkout`), and every run removes the labelled volumes whose folder no longer exists, as a worktree's once its session is cleaned up; Docker refuses one a running container uses, and the next run tries again. Volumes without the label are never removed automatically: those made by hand, before the label or before the rename to Kinopeer (`kinoseed-visual-node-modules*`, every `kinoseed-visual-nm-*`, whose `kinoseed.checkout` label the cleanup no longer reads) go once by hand: `docker volume ls -q --filter name=kinoseed-visual | xargs docker volume rm`, and `docker volume rm <name>` for a hand-named one.
- **Changing the UI:** a PR that changes how a covered screen looks updates its baselines. First run `npm run test:visual` as is: every failed screenshot leaves an expected, an actual and a diff image in `test-results/`, where the diff highlights only the changed pixels. Make sure nothing but the intended change is highlighted, then re-render with `npm run test:visual:update` and commit the PNGs (GitHub shows image diffs in the PR too). A change too small to fail its screenshot (a hover shade a few levels darker) is under the threshold, and the plain update keeps the old PNG: re-render that spec with `npm run test:visual -- --update-snapshots=all e2e/<spec>.spec.ts` and commit only the PNGs of the screens you meant to change. Open every new baseline and check that it shows what its test's name says. The PR lists each PNG with what changed and how it was checked: the diff looked at, re-rendered with `=all`, or new and opened. Each change on a screen is either intended, what the PR sets out to change, or a side effect: a shift, a swap or something gone on a screen or in a state the task didn't touch. A side effect isn't accepted by describing it: one visible to the eye is a question for the coordinator before the merge, in the PR's own **For the coordinator** section, with the before and after images, and the deputy approves the PR once the coordinator has answered it (the `deputy` skill → The round); a change only the diff image shows (a pixel of anti-aliasing) isn't one (#324, where a swap of the header's rows, described in #100's list, stayed for two weeks). Add a spec when a new screen, sheet, dialog or state needs one ([Saying why something is uncovered](#saying-why-something-is-uncovered)), with `test` and `expect` from `./test.ts`.
- **In CI:** the `visual` job runs in the same image, on two workers (`playwright.config.ts`; locally Playwright picks). When it fails, its `playwright-report` artifact has the expected, actual and diff images.
- **Upgrading Playwright:** `@playwright/test` in `package.json`, the image tag in `scripts/playwright-docker.sh` and in `.github/workflows/ci.yml` (the `visual`, `performance` and `smoke` jobs) must name the same version, and both pin the image by the digest that tag names (`docker buildx imagetools inspect mcr.microsoft.com/playwright:v<version>-noble`, the `Digest` line); re-render the baselines after an upgrade.

### README screenshots

`npm run screenshots:readme` re-renders the screenshots in `docs/screenshots/` (`e2e/readme.shots.ts`, config `e2e/playwright.readme.config.ts`): six phone screens and five desktop ones (two of them, `desktop-search` and `desktop-torrent`, only for the Umbrel App Store, which makes its gallery from screenshots like these), then `docs/cover.png`, the README's cover, from two of them, and `docs/social-preview.png` (`e2e/readme.covers.ts`; the owner uploads the social preview in the repository's settings, since GitHub has no API for it), dark theme, English like the README; a list of torrents waits until every row has its poster. It runs in the same Playwright image, but on the dev server, so titles and posters come from TMDB for real; qBittorrent and Prowlarr answer from the fixtures, and Kinopeer's own login is off, since TMDB goes through the server. TMDB needs no key of your own: the dev server goes through Kinopeer's edge TMDB proxy ([DEVELOPMENT.md](DEVELOPMENT.md) → The TMDB proxy), and a `TMDB_API_KEY` in the environment or `.env.local` goes to TMDB directly instead. They run the checked-out branch, so a branch that adds a TMDB path needs a key until it merges: the edge worker answers 404 for a path it hasn't deployed. Retake them when a screen in the README changes noticeably, check the PNGs and commit them; nothing compares them in CI.

`npm run demo:readme` records the README's demo the same way (`e2e/readme.demo.ts`, config `e2e/playwright.demo.config.ts`, `scripts/readme-demo.sh`): a phone at a person's pace, with the clock running and motion on, from Search to the title, its releases, files left out and the download in Downloads, where the release appears only once the app adds it (`addsTorrent` in `e2e/app.ts`). Playwright records WebM, so the script then installs ffmpeg from Ubuntu's archive in the same image for the run and writes `docs/demo.gif` for the README, and, not committed, `test-results/demo/demo.mp4` for posts elsewhere and `test-results/demo/sheet.png`, a frame every two seconds to look the recording over. GitHub shows a GIF from the repository in the README but drops a `<video>` that names a file in it. Record it again when a screen it passes through changes noticeably, look at the sheet and commit the GIF.

## Smoke journeys

The other half of layer 6: the journeys in `e2e/smoke/*.smoke.ts` (`npm run test:smoke`) drive the
built app in Chromium against the real production server (`server/main.ts` serving `dist/`), with
qBittorrent, Prowlarr and TMDB faked. They cover what no other layer can see: the screenshot tests
mock every server route in the browser and the integration tests run the clients in Node, so
nothing else puts a real browser and the real server together. No pixels are compared, so they
need no Docker: Chromium on the host will do (`npx playwright install chromium`, once).

- **What they check, that nothing else does.** Onboarding on a phone: a wrong password costs the
  server exactly one login attempt, the right one gives the server its own session (the browser
  holds no qBittorrent cookie, and `/qbt/api/v2/auth/*` from the page never reaches qBittorrent),
  the login and the TMDB key land in `settings.json`, TMDB got the key check, a reload rides on
  the server's session without logging in again, and no request the page sent carried a key
  (`page.on('request')`). Search → title → releases → add on desktop, from a deep link the server's
  SPA fallback serves: the `.torrent` travels Prowlarr → server → browser, the browser reads its
  files, and qBittorrent gets the multipart add with the `tmdb:` tag, the category and
  `stopped=true`, then the skipped file's priority, then the start, in that order; Prowlarr's key
  was put back into the download link on the server only; the new torrent shows in Downloads
  with its title. Deleting on desktop, one with its files from the drawer and two at once from
  the list: each `torrents/delete` carries the server's session, the rows go with the next poll
  without a reload, `matches.json` forgets the hashes, and Escape in the native confirmation
  deletes nothing. The service worker: the shell is precached (behind the proxy, so with the
  cookie) and served offline, where the app shows its own "unreachable" screen and comes back on
  Retry alone while the device is offline, then Open again beside it, which loads the page past the worker (#311); the caches hold posters and never `/qbt/`, `/prowlarr/`, `/tmdb/` or `/api/`. The proxy's cookie lapsing under the service worker (#303): a reload is answered from the cache, the app's first requests come back redirected to the proxy's sign-in, and the app loads its screen through the proxy once with `proxy-sign-in`, which the worker leaves to the network, gets the cookie, takes the parameter out of the address and shows its data. Kinopeer's own login, turned on for that journey: the first visitor sets the password and the app swaps the sign-in for Downloads, the session cookie is `HttpOnly` and `SameSite=Strict` for 30 days and outlasts a reload, and once signed out from Settings the server holds back a request until the right password, after which the app is back on Settings. The tabs
  on a phone: each comes back to where it was left once its content is in, the position read as a
  screen goes away being the one the user left rather than the next screen's, clamped; a reload of
  an entry a tab's link opened (the browser keeps its history state) comes back to where the user
  was on it; and the active tab scrolls to the top, which only a real browser's scrolling shows. The
  languages (#492): a page loads only its own language's file, its first render already has that
  language's texts (no keys, no English first), and switching in Settings loads the other's. The
  launch image (#907), `main.tsx`'s `addLaunchImage`, which no unit test runs: with an iPhone's user
  agent the page has it, and the browser reads it as a picture of the screen's size. React's
  scheduling in Safari (#947), which needs `main.tsx`'s order of imports in the built bundle: in a page
  that reads as WebKit, with the channels it had closed, a search still shows what it found. Usage
  statistics (#668), `main.tsx`'s `startUsageStatistics`, which no unit test runs: with them on and
  the install told, opening screens sends nothing, and hiding the page sends the screens opened as
  one batch to Kinopeer's relay, with the project key and under the install's ID, answered in the
  browser (`page.route`, the service worker blocked for it) so nothing leaves the test, on a page
  marked as an official build's (`asOfficialBuild`, #838); one as a checkout builds it sends neither
  that nor an error. Error
  reports (#666), `main.tsx`'s `startErrorReports`, which no unit test runs either: with them on
  and the install told, an error thrown in the page goes as an envelope to Kinopeer's relay, for
  Kinopeer's DSN, under the install's ID and without its message, answered in the browser the same
  way, and the stand has them off for every other journey. Every
  journey also asserts the proxy refused nothing, so every fetch carried its cookie, and, through
  the `test` they import from `e2e/smoke/test.ts`, that the Content-Security-Policy blocked nothing
  the built app loads or runs.
- **What they don't.** Looks (the screenshot tests), and the branches of a flow (an error, an
  empty state, a second qBittorrent version): a journey goes through once; its variations belong
  to the layers above, which run in milliseconds.
- **The stand** (`e2e/smoke/stack.ts`) starts the fakes from `server/test/fakes.ts`, a data
  directory of its own (`mkdtemp`) and the server (`node server/main.ts` with `PORT`,
  `KINOPEER_DIST=dist`, `KINOPEER_DATA_DIR`, the fakes' addresses in `QBITTORRENT_URL`,
  `PROWLARR_URL`, `TMDB_API_URL` and `TMDB_IMAGE_URL`, and no login or key unless asked, Kinopeer's own login off too: `KINOPEER_AUTH`, and both
  telemetry switches off, `KINOPEER_ERROR_REPORTS=off` and `KINOPEER_USAGE_STATISTICS=off`, so no
  journey sends to Kinopeer's Sentry and PostHog projects, the page's batches and errors or the
  server's heartbeat, but for each in the journeys that turn it on, and the update check off,
  `KINOPEER_UPDATE_CHECK=off`, so none asks GitHub for its latest release), and in
  front of it a reverse proxy on the tests' `baseURL` that stands in for Umbrel's app_proxy: a
  page load gets a session cookie, and every other request without it is redirected to a sign-in
  on another origin (marked with a header of its own), as Umbrel's app_proxy does, so a fetch
  without the cookie fails its journey.
  The journeys run in another process, so the stand has a control server (`e2e/smoke/control.ts`):
  `resetStand()` restarts the server with a fresh data directory and fresh fakes in the state a
  journey wants (configured or not, which torrents, which matches, Kinopeer's own login, usage statistics), and `standState()` reads what
  the fakes saw (`seen`, `added`, `deleted`, the login count, the list) and what the server saved
  (`settings.json`, `matches.json`). Playwright starts the stand as the config's `webServer`
  (`e2e/playwright.smoke.config.ts`: `npm run build && node e2e/smoke/stack.ts`, the proxy on 4300,
  the server on 4310 and the control server on 4320, one worker, service workers allowed). Locally
  it reuses a stand already running: for a quick loop, build once, start
  `node e2e/smoke/stack.ts` yourself and run `npx playwright test --config e2e/playwright.smoke.config.ts`.
- **Adding a journey:** a `*.smoke.ts` in `e2e/smoke/` that imports `test` and `expect` from `./test.ts` (oxlint refuses them from `@playwright/test` there), starts with `resetStand(…)`, drives
  the UI by role and name in Russian (the context's locale) and ends on `standState()` and on what
  the page sent. Keep it to what a lower layer can't assert. A fake's new behavior goes into
  `server/test/fakes.ts` as an addition, since the server and integration tests run on it; a
  journey that needs the server's matches gives its torrents real-length hashes, which the
  matches route insists on. The journeys share one stand and run one at a time, so they stay few
  and short: the whole run takes about ten seconds.
- **Typechecking:** the journeys and `control.ts` are under `tsconfig/tsconfig.e2e.json` (DOM types, for
  what runs in the page); the stand is a Node program under `tsconfig/tsconfig.smoke.json`, since the
  fakes it imports send `Buffer`s where the DOM's `fetch` types take none.
- **In CI:** the `smoke` job runs in the Playwright image the screenshot tests run in, pinned by
  the same digest, so its Chromium and system libraries come with the image and nothing is fetched
  from Ubuntu's archive (#502). There the production server runs in a container with a network of
  its own (Docker puts `/.dockerenv` in it and gives it no interface backed by a device or a bridge),
  so `container()`'s hints are on (`server/container.ts`), while on the host they're off; no journey
  depends on them. When it fails, its `playwright-report-smoke` artifact has the
  report and the traces (`trace: 'retain-on-failure'`).

## The WebUI's smoke journeys

The journeys in `e2e/webui/*.smoke.ts` (`npm run test:smoke:webui`, #563) drive the WebUI build
(`npm run build:webui`) in Chromium as a real qBittorrent serves it as its Alternative WebUI, with
no Kinopeer server: what no other layer has is qBittorrent itself, its login, its session cookie,
its `clientdata` store and how it serves the files, while the layers above fake its answers.

- **What they check.** A TMDB key saved on onboarding's step is checked with TMDB and lands in
  `clientdata` as `kinopeer.tmdbKey`, and the title Downloads guesses for the stand's torrent as
  `kinopeer.match.<hash>`; a second browser context (a desktop browser), with nothing of the
  first's in its storage, signs in without being asked for the key, shows the title without
  searching TMDB for it, and asks for the title's details with the key it read, the first device's
  writes waited for before it opens. After each successful login from the page, qBittorrent's
  offer of a permanent password shows once and the journey answers It's permanent already (#800),
  so onboarding goes on. Then, in a journey that runs second: qBittorrent serves the
  build at `/` (Kinopeer's page, not its own interface); a wrong password from the page's form is
  refused as one; onboarding asks for TMDB again, since the reset removed the first journey's key;
  Downloads lists the torrent, so the poll's calls on the page's own origin carry qBittorrent's
  session; and without a key the page asks TMDB nothing. Third, Settings → Sign-in → Change
  password (#800) sets qBittorrent's own password from the page, with the username read from
  qBittorrent's preferences in its hidden field: a poll the page sends after it is answered with the
  same session, and a second browser is refused with the old password and let in with the new.
  When it ends, pass or fail, it puts the password `qBittorrent.conf` sets back from Node and
  signs in with it, so a put-back that failed fails that journey, not the next. Fourth, deleting a torrent's
  unticked files from the disk (#875): on a torrent of real files in the downloads volume, with
  another file of nobody's beside them, the page's own code has qBittorrent delete exactly the
  unticked ones out of its `.unwanted` folder, which the journey turns on, and rechecks the torrent,
  whose ticked file stays byte for byte; the temporary torrent and the recheck's tag are gone after it, and once the torrent is started with a peer that has all its files
  (the stand's second qBittorrent), it downloads the one piece the ticked file shared, and nothing of the deleted ones. Last, Settings' Switch to qBittorrent's
  interface, confirmed, turns qBittorrent's Alternative WebUI off and the page at `/` is
  qBittorrent's own interface, signed in, which the journey turns back on from Node when it ends,
  pass or fail. Through the `test` of `e2e/smoke/test.ts`
  they also fail on anything the build's `<meta>` Content-Security-Policy blocks, in the journey's
  first browser.
- **What they don't.** Prowlarr (no Prowlarr runs there), the service worker (the page is on
  `http://qbittorrent:8080`, not a secure context, as qBittorrent is on a home network), another
  qBittorrent version than 5.2.0, the oldest the build supports, and the branches of a flow, which
  the layers above cover.
- **The stand** is `scripts/test-smoke-webui.sh`, the same locally and in CI, Docker only: a
  network of the run's own; qBittorrent's image (`qbittorrentofficial/qbittorrent-nox`, 5.2.0,
  pinned by digest in the script, moved by hand) on it as `qbittorrent`, its profile a volume
  seeded with `e2e/webui/qBittorrent.conf` (the Alternative WebUI on at `/webui`, the login
  `admin` and the password `e2e/webui/qbittorrent.ts` names, as a PBKDF2 hash, which only a profile
  written before qBittorrent starts can set), `dist-webui/` mounted at `/webui`, and a volume for
  its downloads, which the journeys write files to and read back (`e2e/webui/disk.ts`); a second one
  of the same image as `peer`, on the same volume, which seeds a torrent to the first (`seedFromPeer`, `startWithPeer`); and the
  Playwright image beside it, with the same volume, which installs `node_modules` into the checkout's volume (as the
  screenshot tests do), builds the WebUI with `TMDB_PROXY_URL=` (no proxy, so nothing reaches the
  real one) and runs `e2e/playwright.webui.config.ts`. The journeys reach qBittorrent at its port in
  the container, since its Host header validation refuses another one. The config's global setup
  waits for qBittorrent and adds a stopped magnet link named as a release; each journey starts
  with Kinopeer's keys removed from `clientdata`, a null each, read back gone (`e2e/webui/test.ts`,
  `resetClientData`), then both telemetry switches stored off (`turnTelemetryOff`), so no journey
  sends to Kinopeer's projects through the relay worker, which the Settings journey checks on the
  switch (#668). The journeys run in their file's order, so the second's reset removes the
  first's key and match. TMDB is faked in the browser (`context.route`), accepting any key and
  knowing one series, the torrent's, and any other request leaving
  qBittorrent's origin fails the journey. On failure the script prints qBittorrent's log.
- **Adding a journey:** a `*.smoke.ts` in `e2e/webui/` taking `test` and `expect` from `./test.ts`
  (oxlint refuses them from `@playwright/test` there), driving the page by role and name in
  Russian and reading qBittorrent back through `e2e/webui/qbittorrent.ts`, which calls its Web API
  from Node. They share one qBittorrent and run one at a time, so a journey that changes what
  they all use (qBittorrent's password, its Alternative WebUI) puts it back from Node in a
  `finally`.
- **In CI:** the `webui-smoke` job runs the script on the runner itself, not in a container, since
  the script runs both images; when it fails, its `playwright-report-webui-smoke` artifact has the
  report and the traces.

## The requests test

The third kind of layer-6 test: `e2e/performance/requests.perf.ts` (`npm run test:requests`, after
`npm run build`; config `e2e/playwright.performance.config.ts`) opens each screen afresh by its
address in Chromium, on a phone and on desktop, with the server routes mocked by `e2e/app.ts` as for
the screenshots, and counts the requests it sends by route against `budgets.requests` in
`checks.json`. Beside it, `e2e/performance/journeys.perf.ts` (the same config and command) makes
short journeys between screens the way a person does, and counts each move's requests against
`budgets.journeys`. What they count, why the counts are exact, what a failure says and what to do about
it are in [QUALITY.md](QUALITY.md) → The requests budget.

- **What it checks, that nothing else does.** How many requests a screen's open costs, which only a
  real browser shows: the screens' own requests and their hooks', the lazy images it loads, the
  timers it sets off. A layer-3 test asserts a count only where the count is the behavior of one
  screen or hook; this test counts them all, per route, for every screen. The journeys do the same
  for a move between screens: what a screen asks when it's reached from another, a request for what
  the screen before already had.
- **What they don't.** The next poll, an action that changes something (adding, pausing, deleting),
  a sheet or menu opened, the looks and the flows. A count it shows to be too high is fixed in the app, with a test
  on the lowest layer that sees the duplicate, and the budget lowered in the same PR.
- **Their pure rules** (`scripts/requests/budget.ts`) are layer 1; the browser tests only collect
  the numbers and hand them there, and share what they do with the page (`e2e/performance/page.ts`).
  Each sets its own torrents and runs the clock itself through
  `prepareApp` (`e2e/app.ts`), which `openApp` uses too, with the clock frozen instead.
- **A new screen** opened by its address in the screenshot tests gets a row in its `SCREENS` and a
  budget for each window size, which the guard marks among the changes to existing checks. A screen
  taken out of `SCREENS` takes its budgets with it, which the guard marks as a weakening. A new journey or move gets its place in
  `JOURNEYS_MADE` and a budget for each move in each window size, which the guard marks among the changes to existing
  checks.
- **What it leaves out.** The other states of its screens that the screenshot tests open (other
  torrents' pages, a search that finds nothing, onboarding), whose counts would follow the shared
  fixtures' options more than the app: QUALITY → The requests budget lists them.
- **Locally** it starts its own `vite preview` on port 4174 and fails when the port is taken,
  rather than count another build's requests; it serves what `dist/` has, so build first.
- **In CI:** the `performance` job runs them after the size budget, in the Playwright image the
  screenshot tests run in, pinned by the same digest; it adds the tables of the counts to the job's summary, and when
  it fails, its `playwright-report-performance` artifact has the report and the traces.

## The layout shift test

`e2e/performance/layoutShift.perf.ts` (the same config, command and CI job as the requests test)
opens each screen of `e2e/performance/screens.ts`, the list the requests test opens, by its address
on a phone (390×844) and on desktop (1440×900, the screenshot tests' `DESKTOP`), and sums its layout
shifts as it loads against its budget for that size, `budgets.layoutShift.phone` or `.desktop` in
`checks.json`; a screen may have several cases, states of it whose blocks differ, and its budget
covers them all. A state that moves only in a narrower desktop window is read there too, as a size
of its own with only that screen's budget (`desktop-rail`, 1024×768, the screenshot tests'
`DESKTOP_RAIL`, and `desktop-1280`, 1280×800, a laptop's window with the labeled sidebar); the sizes
are named in the file (`VIEWPORTS`). It began as #387's red test (on a phone a torrent's
page moved by 0.26) and #389's (a guessed title's page moved by 0.1051 as "Is it right?" came in
above the progress card); QUALITY → [The layout shift budget](QUALITY.md#the-layout-shift-budget)
has the budgets' rule.

- **Every answer held.** Which states of a screen paint, and so what can move, depends on the order
  its answers land in, which a run left to the network doesn't choose. `holdAnswers`
  (`e2e/performance/layoutShift.ts`) holds every request the page sends but the document and the
  build's own files, and lets the case's answers land one at a time, each after the one before
  landed whole and the page painted a frame: every state in between is on the screen for a frame
  at least, the worst case, but for the titles in Downloads (What it leaves out). An
  answer's later requests (another poster, the next poll) land as they come once it has. The web
  font's files are the build's and aren't held: every painted frame the test waits for, the first
  before any answer lands, comes after the page's fonts are ready (`document.fonts.ready`), as a
  page the service worker serves has them, so when they arrive doesn't change a reading.
- **The reading waits for the screen complete.** Between answers, the next one's landing holds
  what the one before brought (but for the titles in Downloads, below); after the last, nothing
  does. So once the last answer has landed,
  the test waits for what the case's screen shows when it is complete (`complete` in
  `layoutShift.perf.ts`: its headings and links, every poster loaded and shown, the description on
  More of a torrent without a title, each service's status and the category selects in Settings),
  then for a painted frame, and reads. A condition on the page, not a time: what an answer brings
  can show later than it lands (a title in Downloads with the next show, `SHOW_EVERY_MS` later, a
  poster once its image loads). Each wait was seen red with the screen's last state shown 250 ms
  late, the page moving 130px with it: over the budget with the wait, under it without, in both
  orders. On the title's and the series' pages, in the order where the answers that show nothing there
  land last (the download defaults' own load of the server's settings, until #382 shared it), other answers land after the "In downloads" block, and their
  landing holds it: it took the block 3 s late to get past them, while at 250 ms and 1 s the
  reading was over the budget without the wait too (#395's second review). On desktop every case
  also waits for the sidebar's qBittorrent card to say its free space, which it shows once the
  torrents land: with the card's last state shown 250 ms late and a 130px block in it, browse,
  search, search-year and settings read 0.0071 with the wait and 0.0008 without it in six of their
  eight loads (#402's review).
- **The chain comes from the code.** Each case names its answers and, for each, the answers the
  page waits for before it asks (`after`, all of them, or `afterAny`, one of them), read from the
  screen's code: the table below. The test holds the chain to the page: a request asked before the
  answers its chain waits for were let go fails the load at once, in either order, naming it. An
  answer the chain says is due that the page doesn't ask for in 10 s fails the load too, in the
  order where the page is still waiting for another answer, which may be only one of the two. So a
  chain that's wrong fails rather than reads by chance. The same address asked twice is two answers, in the order
  asked (on desktop, the drawer's lookup of its torrent's title and the list's, at the same address);
  `claimant` in `scripts/layout-shift/answers.ts` decides which a request is.
- **A later visit.** Where the last visit ended connected, the screen opens beside the session's
  checks, whose answers then land under it instead of before it (`setup.md` → A later visit's
  start). The first case of each screen, on a phone and on desktop, is read so too
  (`onLaterVisit`): its chain without the waits for the checks, against the same budget.
- **Two orders, by a rule.** Answers out at the same time land in two orders, each a test: the one
  the page asked for first lands first, or the one it asked for last (`pick`), among those held.
  Before each choice the test waits for every answer the chain says is due once those landed so
  far to have been asked, so what is held when it chooses comes from the chain and the order the
  page asks in, not from how fast it asked: the choice is the same every run. A chain whose every
  answer waits for the one before it can't give two orders, and runs once (`orders`); every chain
  but the phone's releases has a point with two answers out, so that one runs once and the rest
  twice (until #382 shared the server's settings, the download defaults' load of them was out
  beside every screen's first answer). The orders do differ where it matters: before #394's fix a movie's page
  read 0.0002 in CI when the torrents landed before the details and 0.0878 the other way, and the
  fix's first version read 0 one way and 0.0608 the other.
- **Nothing lands unheld.** A request no answer of the case is lands, and fails the test with its
  method and address: a screen that starts asking for more brings its case along. So does a request
  beyond the answers that claim it, the same address again or with another query, unless the last
  of them takes later requests as its own (`later`): the torrents' poll, every 2 s, and the posters
  after the first.
- **What the reading counts.** Every `layout-shift` entry, with the elements that moved and their
  boxes in the viewport before and after (`y/height`), those within 500 ms of a click or a key
  press too, which web-vitals leaves out: the failure marks them "after input", and a screen
  reached by a click is still read. A browser without the entry type fails the reading rather than
  record nothing. A shift comes from an element that was on the screen before and is somewhere
  else after; one that appears doesn't count, so the fix is room kept for what loads later, or the
  same element kept where it was (#387: the loading state's body became the loaded page's header).
- **Reduced motion and the size are the file's own.** It runs under reduced motion, where the
  rule in `src/styles/base.css` cuts every transition out, so an element that moves is read in the
  frame it moves rather than across a transition's frames, and a style change shows in its own
  frame, as it does for everyone with motion on where the element declares no transition. Until
  #390 that rule gave every element a 1 ms transition instead, so an element whose styles changed
  was drawn once more as it was: it made #387's jump and hid most of #405's table (0.0140 read
  against 0.0888 with motion on). Both are set in the test, not taken from the configs it builds
  on: the share of the window that moves is the score, so each size reads its own number.
- **Exact.** Every case in each order read the same number in every run, to the fourth digit: ten
  runs in a row on a Mac and on the plain runner CI used until #502 (#395), and since #502 CI reads
  in the Playwright image, whose runs on #533 read the same as each other to the last digit.
  On a phone the image reads what a Mac reads where #395's table and #533's both have the screen:
  0 on browse, search, search-year and settings, which the runner read as 0.0002, the "Connecting"
  text before any answer moving sideways there as the web font came in. Where a screen moves of its
  own they still part at the fourth digit: Downloads reads 0.0028 on a Mac (#395) and 0.0031 in
  the image (#533). On desktop a Mac and the image haven't been read side by side; the image reads
  up to 0.0001 less than the runner did (#533's table). The budgets come from CI's readings. A reading that varies by more is a race in the test (an answer whose content wasn't
  waited for) to find, not noise to budget, but for a jump planted among the titles in Downloads,
  which can read one of two numbers (What it leaves out).
- **The rules** (the budgets read with their ceiling, the sum, the verdict and its report, the
  screens without a case or a budget, the table of readings; and which answer a request is, which
  are due, which lands next, how many orders a chain gives, what is wrong with a chain) are pure
  functions in `scripts/layout-shift/budget.ts` and `answers.ts`, tested beside them (layer 1);
  coverage measures the folder and Stryker mutates it. One test checks that every screen of the
  list has a case on a phone and on desktop, that a narrower size reads only screens of the list,
  and that every screen read has a budget at its size and every budget a screen read there. The reporter
  (`e2e/performance/summary.ts`) adds a table of every load's reading to the job's summary.
- **A screen opened from another, or again.** A case with `reopened` first goes through the app as a
  person would, every answer landing as it comes, and ends on another screen; then the date moves past
  the minute the page takes the settings' answers for fresh, the screen's answers are held and its tab
  or a link to it is pressed (`open`), and only the shifts since are read. The poll that goes on meanwhile isn't held: it comes by the clock.
- **A new screen** in `screens.ts` gets a case here, with its chain from its code, and a budget,
  which the guard marks among the changes to existing checks. A new late block on a screen (one that appears after the screen's
  first paint because an answer landed) goes into the table below and into a case that shows it.

| Screen | Answers, in their chain | Late blocks | Cases |
| --- | --- | --- | --- |
| Every screen | qBittorrent's version; then the server's settings (whether onboarding asks for a TMDB key or Prowlarr, or offers qBittorrent's password in the WebUI build, `useSetupSteps`), after which the screen paints; the download defaults take that answer (#382) | The screen itself, in place of "Connecting" | |
| `downloads` | The torrents and the server's matches; `p1`'s and `p2`'s titles by their tags' ids once the torrents are in, `p3`'s guess by TMDB's search once both are; the posters once one title is; the guess saved a second after it | The rows in place of the skeleton, the totals, the chips' counts, the speed limits switch; each row's title and poster. In the grid each card's title, in place of the release name, both in two lines of room, so the card keeps its height whatever the lookup finds (#403) | Titles found, in the list; titles found, in the grid; in the grid, titles of one line and of two and none found, a two-line title and none found in the first row |
| `torrent` | The torrents and the matches; the title by its tag's id, or the search for a guess once both are in; the poster; the guess saved | The page in place of its skeleton; the title, its poster; More's dot when no title is found | Tagged and finished (`p2`); title guessed from its name (`p3`, cold cache); no title found (`p4`) |
| `browse` | Three Discover queries at once, with qBittorrent's torrents asked once and the server's matches (no screen polls on Search); the posters once all three queries are in | The three rows, together, in place of the skeleton; their posters; the "In downloads" badge over a poster, out of the flow (#460) | Rows of titles |
| `search` | TMDB's search, with the torrents asked once and the matches; the posters | The results with their count and Show more, in place of the skeleton; their posters; the "In downloads" badge, as in `browse` | Titles found |
| `search-year` | TMDB's search for movies and for series, at once, with the torrents asked once and the matches; the posters once both searches are in | The results, together, in place of the skeleton; their posters (none of the year's titles is among the tests' torrents, so no "In downloads" badge) | Titles found |
| `title` | The details, the torrents and the matches at once; the poster and the recommendations once the details are in, their posters after them; the guess of the untagged torrent's title, since the tagged ones' titles are known without TMDB (#381) | The page in place of its skeleton; the poster; the "In downloads" badge, above the title out of the flow, once the details and the torrents are both in; the recommendations row, with the "In downloads" badge over a poster once the torrents are in (#460); the "In downloads" block under it once both it and the torrents are in | A movie in downloads, with recommendations |
| `title`, opened from a link in the app (`reopened`, #900) | The details and, where the link showed a poster of another size, the page's own; the recommendations, then their posters | The genres and the runtime, and from Downloads the rating and the overview, each in its room; the page's poster over the link's; the recommendations row | From its card in Search; from its torrent's menu in Downloads |
| `series` | As `title`; similar titles once the recommendations come back empty | As `title`, with the series hint and similar titles in place of recommendations | A series in downloads, with similar titles |
| `releases` | The series' details; Prowlarr's search; which indexers failed during it | The title and year under the heading; the chips and the releases in place of their skeletons, or the empty state with the chips' row emptied in place; how many indexers didn't answer, in the count's line, or with nothing found in a note under the empty state's action (#401) | Every indexer answered; one indexer didn't answer; nothing found; nothing found, one indexer didn't answer |
| `settings` | The checks of Prowlarr and TMDB and the categories at once: the server's settings and qBittorrent's check are the session's answers, which the page shares (#382) | None: every row is there from the first paint, and the answers change only what the rows say and the category selects' options | Every service answers, with Kinopeer's own login and with its own TMDB key, whose answer takes two lines on a phone; opened again, with long answers |
| `settings`, opened again from its tab two minutes later (`reopened`) | qBittorrent's version, the server's settings, the checks of Prowlarr, TMDB and Telegram at once, then the categories | None: each card says its last answer while it's checked again, and the rows the server's settings bring stay (#828: 0.3577 on a phone and 0.0746 on desktop before) | A long state in every card but TMDB's: no incoming connections, Prowlarr down, Telegram's chat refused, no push without HTTPS, Notify!'s token refused |

On desktop each screen has the same chain, with what the desktop layout adds or does otherwise:

| Screen | What differs on desktop | Late blocks it adds | Cases |
| --- | --- | --- | --- |
| Every screen | The sidebar's torrents (its downloading count and qBittorrent card read the shared poll) once the server's settings are in; a screen that shows torrents asks for them itself | None: the sidebar's qBittorrent card keeps its room from the first paint, `—` for the speeds and the free space and its switch disabled until the poll answers (#404) | |
| `downloads` | None in the chain. The layout: the grid of cards by default (the list on a phone), the status as a `StatusMenu` in place of the chips, and the table of rows as the other view | The status button's count and the totals' speeds coming in, which move the type filter and the next total sideways; in the table, the rows' names wrapping as the titles come in. The header's tools stay at the row's end and the table is an element of its own, not the loading rows' made over (#405) | Titles found, in the grid; titles found, as a table; in the grid, titles of one line and of two and none found, with a second row under the first |
| `torrent` | The drawer over Downloads: the list's lookups three at a time (`p4`'s, among the torrents, once one of the first three is in) and the drawer's own lookup of its torrent, the same address as the list's; the posters and the guess saved once one title is | As `downloads`, under the drawer; in the drawer, as on a phone | Tagged and finished (`p2`); title guessed from its name (`p3`); no title found (`p4`) |
| `browse`, `search`, `search-year` | The sidebar's poll has the torrents, so none are asked for once | None | As on a phone |
| `title`, `series` | The hero's poster, a larger size | None: the hero's backdrop fade is an element of its own, not the loading state's head made over, so it moves nothing (#406) | As on a phone |
| `releases` | The series' title page with its releases under the hero, searched as it opens at their address: the title page's answers, and Prowlarr's search and which indexers failed once the details are in | The filter bar's skeleton chips replaced by the filters, the sort beside the heading rather than in the bar, so the bar stays one line at every desktop width (#400); the table in place of its skeleton, or the empty state under the bar's room kept, empty, with the note under its action as on a phone | Every indexer answered; one indexer didn't answer; nothing found; nothing found, one indexer didn't answer; each also at `desktop-rail` and `desktop-1280`, the narrowest windows for the heading's row and the bar |

- **What it leaves out.** Moves between screens by a click: the screens are opened by their address. The app with motion on.
  Empty and "not answering" states but the releases' "nothing found", with every indexer answering
  and with one that didn't, and the other states the screenshot tests open (other
  torrents' pages beside these three, a search that finds nothing, onboarding). The desktop widths
  between those read: each screen at 1440px, the releases also at 1024px and 1280px, where the
  heading's row and the filter bar have the least room (#400's bar wrapped at 1024–1099px and about
  1162–1340px), so a jump that shows only at another width isn't caught. A title the server's matches already hold (the user's choice, or a
  guess another device saved), which is asked for by its id as `p2`'s is. A title's page whose
  torrent is matched by a guess rather than a tag, where "In downloads" comes in with TMDB's search,
  a later answer than either case lands it with (at the page's end, with nothing under it to move). The web font landing after the content: the
  releases then read 0.199 on a Mac and 0.066 on the Playwright Linux image, as the names wrap again
  in the fallback font, so the test has the fonts in before the first answer: what a late font moves
  depends on the machine's fallback font, and a budget on it would be the runner's, not the app's.
  The jump itself is left as it is (decided on 2026-11-13, SPEC's decision log): it can show only on
  the very first open of Kinopeer on a device, and only when that open is the releases by a direct
  link, since Downloads is the usual first screen and after it the service worker keeps the font, so
  a fix isn't worth its code now. It comes back if a real phone shows the jump, or first opens by a
  link become common. The states between the titles' answers in Downloads: the app shows the
  titles that came in a batch every `SHOW_EVERY_MS` (250 ms, `src/torrents/useTitleMatches.ts`), and
  the next title's lookup is asked without waiting for it, so whether two titles show in one frame
  or in two goes by the clock. Today's reading (0.0028 on a Mac, 0.0031 in CI) doesn't depend on
  it; a jump planted in a row reads one of two numbers by how the batches fall, in the order where
  the first asked lands first (#395's review: a 30px block read 0.0507 or 0.0395 there, and 0.0450
  in the other order, all over the budget), so the jump is still caught, but its number may differ
  from run to run. Left so, since the alternative is three more waits in one
  case, one per title, that would have to be kept in step with the app's batching.
