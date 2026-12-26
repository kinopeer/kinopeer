---
name: test-review
description: Review a pull request's tests against docs/TESTING.md before it merges — the PR's own account of what is covered and why something isn't, the layer of every new or changed test, removed assertions, fakes against the real services, the record a bug fix must carry. Use as `/test-review <PR number>` or `/test-review` for the current branch; also when asked whether a PR's tests are "in order" or follow the rules.
---

# Test review

This review asks one question: do the PR's tests follow `docs/TESTING.md`? It does not hunt for
bugs in the code (`/code-review` does) and it does not re-run the suite (CI does). Read
`docs/TESTING.md` once per session before the first review; the rules live there, this file is the
procedure. The comment on the PR is in English, like everything on GitHub; a summary in the chat
follows the conversation's language. Code, file paths and quotes stay as they are.

## 1. Start from the PR's description, not from the diff

- With a number: read the PR with `gh api repos/{owner}/{repo}/pulls/<n>` (title, body, labels,
  `head.ref`) and its comments with `gh api repos/{owner}/{repo}/issues/<n>/comments`, or the
  GitHub MCP tools where there is no `gh`. Use the REST API: `gh pr view` goes through GraphQL,
  which Claude Code cloud sessions are refused. Then `git fetch origin <head.ref>` and diff
  `origin/main...origin/<head.ref>`, leaving PNGs out.
  Without a number: the current branch, `git diff origin/main...HEAD` plus uncommitted changes.
- From the **Tests** section take six lists: the tests the author added or changed, with the
  layer named for each and whether it was seen red; **what is declared uncovered and the reason
  given**; the answer to each neighbour (`Neighbours`); the `Mutants` line and what it says of each
  survivor; what was broken by hand (`Broken by hand`); which screenshot baselines changed, why, and
  how each was checked. From a `fix:` PR or the fix of a flaky test
  also take the **Why tests missed it** section (class and action), the linked issue
  (`Closes #n`) and that issue's `test-gap:*` label.
- A declared-uncovered part is reviewed for its reason, not asked for a test. The accepted
  reasons are listed in `docs/TESTING.md` → Choosing a layer → Saying why something is uncovered.
  A reason holds when it names the accepted case and matches the diff: "layout, checked on the
  stand" is fine for a CSS-only change and not for a new branch in a hook; a blind spot is an
  environment no layer can start, not a server a Node test can (Vite's dev server, #271). A part
  of the diff with no test and no reason, or with a reason that doesn't hold, is a finding.
- A PR whose description has no Tests section at all gets that as its first finding; keep
  reviewing the diff anyway.
- Look for earlier rounds among the deputy's reviews of the PR, as the `deputy` skill → Ground
  rules says which they are. If there are any, this is round n+1 (section 4), and it starts from the author's `Fixes for round <n>`
  comment after it (each finding fixed or declined, the tests for the fixes, a merge of `main`).

## 2. Sort the diff

Group the changed files: production code (the folders `scripts/mutants.mjs` mutates,
`checks.json` → `mutants.folders`, outside tests), tests
(`*.test.ts(x)`, `e2e/`), shared test data (`src/test/`, `server/test/`), baselines, config
(`vite.config.ts`, `checks.json`, `playwright*.config.ts`, `.oxlintrc.json`, `tsconfig*.json`, CI) and docs. Each
group has its own checks below; a PR without production changes skips A, except for a branch in a
script or a workflow (whether to install, whether to deploy, which targets a matrix reaches), which
is behavior (`docs/TESTING.md` → Saying why something is uncovered → No behavior): a run that stops
before it changes anything (a dry run, a read-only command, a bogus credential refused after the
target is resolved) answers it, and a missing credential alone doesn't (#258). A run that can only
come later (the next tag, a day with steps of its own) is named as the check of the change, with
what stays in place until it's green (#291). What GitHub Actions does with what a workflow hands it
is the platform's own behavior: the group two runs compute (#289), how an `&&`/`||` expression picks
a side once each input that chooses one was run (#298), a secret passed by name (#291); the PR names
the hand-off it checked and the documentation page.

## 3. Checks

Every finding names the file and line, quotes the rule from `docs/TESTING.md` it breaks, and says
what to change. Open the files you cite; a test named in the PR as covering something is read, not
trusted.

- **A. Every change is covered or explained.** For each new behavior, changed branch or new error
  path in production code, find the test in the diff that asserts it (grep the test files for the
  symbol or the user-visible text), on the lowest layer that sees it (the table in Choosing a
  layer). Error paths are changes too: a status mapped to a message, a `.catch`, an action
  disabled offline or while busy, a fallback for older stored data. Each place that wires a shared
  component needs its own step; "same code as in X" isn't *covered already*. A new or changed
  route that a client in `src/api/*` calls needs a test in `server/integration/`, and its service's
  fake the new request, in the same PR; a route no client calls needs its layer-4 test. Ask the
  neighbours of the change too (`docs/TESTING.md` → Choosing a layer: another place, later,
  meanwhile, the next poll, the edges; and a mechanism's scope, `CLAUDE.md` → Conventions), and check the PR's `Neighbours` lines against them: one left
  blank, or answered with a test that doesn't run that case, is a finding. Another place is checked
  by a grep for what the diff changes (the function, the text's key, the component, the route), not
  for its words (#310), and a place the PR leaves as it is needs a reason that holds against the
  code (#323). A pattern that reads text from outside is tried on what it shouldn't catch: the token
  as a title's word, the same letters meaning something else, another way of writing the same thing
  (#332, #333, #334), each with a row in the token's table of names it doesn't read. A check that
  reads code, config, a workflow or CSS reads it with the format's own parser, not regular
  expressions, marks the whole where comparing parts gets intricate, and keeps a table of the
  spellings it must catch and let through (`docs/TESTING.md` → Choosing a layer; #367–#370, #410,
  #411, #414, #415, #412); where the format has no parser it can use, the PR names before its
  first round what it reads and the spellings it leaves unread as classes, each class judged
  against what the check protects (one too wide for it is a finding); a spelling the scope
  claims and the check misses is a finding against the check, one in no named class a finding
  against the classes, and one inside a named class none (#456). A new reader of code for a
  defect the type check, a CI job or a lint rule already catches, or one whose PR doesn't say which
  of them it looked at, is a finding: rely on the check in place (#655, #669, #620). Where you can, break the
  code for exactly that case and see whether the named test fails: a green one doesn't answer it
  (#237, #244, #248, #250). Missing → check the Tests
  section's reasons (step 1) → otherwise a finding. A bug `/code-review` finds in the PR's own change
  is a finding here too, in the same round, as one finding with the bug: the test that should have
  caught it was missing. Don't leave it to the next round.
- **B. Nothing is lost.** For every deleted `it(...)` or deleted assertion, name the test on the
  same or a lower layer that still asserts it, and open it to see that it does. None → finding,
  unless the behavior was removed on purpose and the PR's What and SPEC's decision log name it. In
  Playwright, an assertion that also waited for a state the screenshot needs (a text that appears
  after its own request, such as the sidebar's qBittorrent card) is a step, not a duplicate:
  removing it makes the screenshot flaky → finding.
- **C. The right layer.** A screen test that re-asserts a component's own behavior (a menu's
  Escape and focus, a popover's click outside), a pure function's rules (the sort's order, parsing)
  or a client–server contract (shapes and status codes, which belong in `server/integration/`) →
  finding: keep one step, drop the assertions. A jsdom assertion about layout (`parentElement`,
  the order of sections, "stays at the top") → wrong layer, it belongs to a screenshot. A layer
  named in the PR that isn't the table's number and name (a sheet in `src/screens/` called layer
  2, "unit", "integration" for a jsdom test, "5, screenshot") → finding. A check that reads a
  source file as text (a stylesheet's tokens, an animation's keyframes) is layer 1 wherever it sits.
- **D. Behavior, not implementation.** A test that breaks `docs/TESTING.md` → Choosing a layer →
  What a mock may be asked, What a test may count, besides mocks (pending timers, `parentElement`
  for an attribute), or Roles and names, not classes → finding.
- **E. Fakes and fixtures stay true.** A new or changed answer in `server/test/fakes.ts` is
  compared with the middleware it imitates (`server/*.ts`: status codes, `error` codes, body
  shapes) and with what the real service does; a mismatch is `fake-drift` in the making. Shared
  fakes change by addition unless the PR says why; a fake that gains behavior names the service
  version in its comment. A literal that copies a fixture instead of importing it, and a fixture
  the baselines render from changed without re-rendering them → findings.
- **F. Hygiene.** Real timers or sleeps in a Vitest test, a real-time wait in a browser test for
  anything but an absence nothing signals or without a comment and a deadline (`docs/TESTING.md` →
  A test that can fail → The clock), `waitFor` with a `timeout` above the default, a listener
  on `document` or `window` or fake timers removed at the end of `it` instead of in `afterEach` or
  `onTestFinished`, a spy, a global or an env stub made at the top of a file or in `beforeAll`
  (Vitest puts them back before each test, so the tests run without it: `docs/TESTING.md` → What a
  test puts in place; a stub only the file's load needs, as `sw.test.ts`'s `self`, is the
  exception), a new cleanup `mockRestore()` (oxlint stops `vi.restoreAllMocks()` and `unstubAll…()`),
  a second
  copy of a literal or a wrapper in one file, an index-based query
  for an element that has a name of its own (`getAllByRole('button')[1]`; an index is fine when the
  position is what the test says, as the first row after a sort or the current title first),
  an absence asserted by counting the others instead of by name, test data with a behavior the test
  isn't about (a `recheck` given a hold it never has in the app), a step with no effect on the test
  (a pointer move, a wait nothing needs) without a comment saying why it's there (#287), a block
  of assertions repeated for another case instead of a row in its `it.each` (#293), a flush through
  `setTimeout(resolve)` (a real timer, even at no delay),
  `getByText` where a role and name exist, and an error or confirmation found by text or by a bare
  `findByRole('alert'|'status')` with `toHaveTextContent` instead of `{ name: saying(text) }` from
  `src/test/render.tsx`, a class selector for a decorative image whose `src` alone finds it, `{
  force: true }` on a hidden control, `.skip`/`.only`/`.todo`/`fixme`, `retries` above 0, a test
  title or a comment on an assertion that says more than the body checks → findings.
- **G. Baselines.** Each changed or new PNG is listed in the PR with what changed, why, and how it
  was checked: the diff in `test-results/` looked at, re-rendered with `--update-snapshots=all`
  (a change under the threshold), or new and opened. The listed reason matches the screen. Open
  each new baseline yourself: it shows the state its test name promises. A new screen, sheet,
  dialog or a state with its own layout that has no baseline, only "checked on the stand" → finding.
  A change in a PNG the PR calls a consequence or a side effect rather than its goal is looked at
  in the image: one visible to the eye with no question in the PR's For the coordinator section → the
  question itself goes under the round's **For the coordinator**, with the screen and its before
  and after images. Unlike other items there, it holds the approval until the coordinator answers
  it.
- **H. Docs match what they describe.** A claim the PR adds to any doc (a comment that exists, a
  command, a number, a file, a product claim, a step) is checked against what it describes, and so
  is one the diff makes stale, a sentence saying which test owns a statement above all. The docs
  are every file that describes what the diff changes: `CLAUDE.md` and the files in its docs table
  (`README.md`, the guides in `docs/install/`, `CONTRIBUTING.md`, `SECURITY.md`, SPEC, ARCHITECTURE, the rules in `.claude/rules/`, COORDINATOR, DEVELOPMENT,
  TESTING, QUALITY, the changelog), the release skill, this skill, and the PR template, the workflows
  and the config, whose comments are docs too, with `.env.example`, not only the three or four a
  rule names (#287's README, #296's changelog, #300's runbook). Grep the whole tree for each number
  or name the diff changes (a width, a version, a count), by its old value and each word of an old
  name on its own (`git grep -n -I '380px' -- ':!package-lock.json'`), and read those files'
  paragraphs about what the diff changes for claims by meaning no grep finds. What a claim is checked against: the code and
  the tree; the service's own documentation page, opened rather than remembered (#299, #300); the
  words the UI shows (#287's alt text); the doc it points at (README against SPEC); for a step in a
  checklist, that its pointer resolves and its check can pass as written (#300). A doc about how
  things are now that copies a count or a list the code or CI holds, instead of saying what it is
  and where it lives, is a finding; a dated record keeps its numbers (`docs/TESTING.md` → Reviewing
  a PR's tests, step 1).
  A list in the docs that the change adds to gains the new item (SPEC's decision log, newest first, the blind
  spots: any PR that meets a blind
  spot the table doesn't name adds its row), and a manual check the PR adds says what has to be in
  place for it to pass. How a paragraph wraps is not a finding.
- **I. A `fix:` PR carries its record.** So does the fix of a flaky test. The issue is linked and
  labelled `test-gap:<class>`; a bug's fix says the new test was red before the fix, and a flaky
  test's fix says how often the test failed and how many runs it now passes; the class fits the
  story in the PR; "what changes so this class is caught" names a concrete change, not a wish.
  Missing or vague → finding.
- **K. Each test can fail.** The Tests table says what was broken to see each new or changed test
  red, once per claim of its title and of each comment on its assertions, and the
  `Mutants` line accounts for each survivor in CI's `Mutants report` check on the commit the round
  reviews (`gh api 'repos/{owner}/{repo}/commits/<sha>/check-runs?check_name=Mutants%20report'
  --jq '.check_runs | max_by(.completed_at) | .output.summary // "no report yet"'`), an
  `equivalent` with the inputs tried and a reason you agree with, after trying one input of your
  own that reaches the mutated line by another path (a status code, a list asked again, an entry
  evicted: `docs/TESTING.md` → A test that can fail); missing either, or a test you can see would stay green
  with its behavior removed, → finding. CI mutates every push to a ready PR's head, so its report is
  at the commit the round reviews (a survivor new since the `Mutants` line is accounted for in the
  author's `Fixes for round <n>`): while the run is going, check the rest first and judge the
  survivors once it's there, since the round is posted only with it (the `deputy` skill → 2. Wait
  for CI). When a report the round waits for doesn't come, that section says what
  is posted and what the round reads instead (the author's run quoted in the `Mutants` line with
  the commit it ran at, once a `CI at` review named the report as one that can't come); on a branch with no PR, run `npm run test:mutants`
  locally. An `equivalent` that only a test's own reset keeps alive isn't one. The
  `Broken by hand` line covers what the changed lines hold of the list in `docs/TESTING.md` → A test
  that can fail (a dependency array, one operand of a condition, `&&` chains included, a selector's
  alternatives, which value a guard reads, a prop passed down, a text's key, which Stryker never
  swaps: #314, #327); one of them left out, where you can see a test would
  stay green with it broken, → finding. A wiring step that a sibling handler would pass too (one
  press that `cycleSort` and `reverseSort` both answer, #336) doesn't prove the wiring → finding.
  Read each new test for the shapes in `docs/TESTING.md` → A test that can fail.

## 4. Report

Findings first, most severe first: blocking (B, D, E with a drift, I missing, K but for an
account alone that you checked yourself, A without a reason), then should-fix (C, F, G, H), then
nits. A finding of H or F holds the merge only when something would go wrong had nobody found it,
since each one that holds it costs a round of fixes, and one where nothing would is a nit; so is a
finding of C or K about the PR's account alone where you checked the claim yourself; the other
checks keep the severity above:
- **H:** show what would go wrong by naming who would read the text and the wrong step or belief
  they'd take from it. It stays should-fix, wherever else the right fact is, for a text that is
  followed without checking it: a step of a setup, an install, a manual check or a release, a
  variable to set, a review rule, a comment that other code is written against, a claim about
  security, what the privacy policy or README says leaves the device, a setting offered to users,
  the stated cause or reach of a known limit, a behavior SPEC gives that the code doesn't have, a
  changelog entry that claims more than the code does. Any other text is a nit where the right fact
  is already in front of whoever would act on it (in the same paragraph, in the code or the file
  they'd be editing, in the types or a search for the callers, on the other system's page): a
  leftover sentence, a precision, a prose list that lacks one user, file, screen or journey (a
  release check's list of paths is should-fix only when you show a change it lets skip the check).
  Wording, a comment's place and the phrasing of the description are nits too.
- **F:** should-fix when the finding names a break the whole suite lets through: the change to the
  code behind what the test claims (its title, a comment on an assertion) that leaves every test
  green, not only this one (a break in behavior the PR itself adds or changes is A's or K's finding
  instead, and blocking); when it says how the test would fail with nothing broken (a race, a
  real-time wait a slow machine outlasts); and for `.skip`, `.only`, `.todo`, `fixme` and `retries`
  above 0, always. Everything else of F is a nit: duplication and structure, a disfavoured query,
  wait or cleanup that still tells right from wrong or fails loudly, a title or a comment that says
  more than its body where another test or the same line of code covers the rest.
- **C:** a layer the Tests table names wrong (its number or name) for a test that sits on the
  right layer is a nit; a test on the wrong layer (a jsdom assertion about layout, a screen test
  re-checking a component's own behavior) stays should-fix.
- **K:** what the `Tests`, `Mutants` and `Broken by hand` lines say is K's, not H's. When only
  that account is wrong and you checked the claim yourself (the test does go red with the code
  broken, the survivor is equivalent), it's a nit: the PR may merge with the account as it is,
  which nobody acts on after the merge. A survivor or a claim with no break that leaves behavior
  untested stays blocking, and so does an account you couldn't check.

Why, with the samples behind it: the rows of the retros of 2026-11-24, 2026-12-07 and 2026-12-25
in `docs/QUALITY.md`.

Each defect is one finding under one check:
a new sheet or state without a baseline is G, not also A. One line per finding: `file:line`, the defect,
the rule (a few words from `docs/TESTING.md`), the fix, and the tag `[<check> · <rule>]`, or
`[<check> · gap: <reason>]` with what the missing rule would say: the
check's letter (there is no J: coverage left the checks on 2026-11-03, and its rule stays in
`docs/TESTING.md` → Coverage), and `clear` when the rule says it plainly, `gap` when no rule covers it or the rule
reads both ways, `conflict` when `docs/TESTING.md` and this skill (or the PR template, or
`CLAUDE.md`) disagree. Say in one line what a `conflict` is between, so the next docs PR can settle
it. The tags feed the retro (`docs/TESTING.md` → Improving the system, `docs/QUALITY.md` → The retro); tag honestly, a `gap` is
not the author's fault.

Add "retro due" when fifty or more merged PRs are missing from the retro table in
`docs/QUALITY.md` → The retro, counted with the command its When gives, not by hand. Nothing
else: no summary of the PR, no praise, no repeat of what the PR description already says. The
deputy puts the report into its round, beside the `/code-review` result and its verdict, and posts
it as a review (the `deputy` skill → Posting the round); run outside a round, by an author before
marking a PR ready, the report stays in the chat. A PR that grows past what it set out to do (each
round finds bugs in the same new mechanism, workarounds pile up) gets that said under **For the
coordinator**, for the coordinator to weigh, not as one more fix to ask for. It has no tag and no
severity.

**Round 2 and later**, once the author posts `Fixes for round <n>`: start from that comment, check every line flagged in the previous round, check the description's What, Tests and Docs against the head as you check the docs (a `Fixes for round <n>` brings them to it: #273, #298, #291), and run all the checks on every
test the PR's own diff (`origin/main...HEAD`) adds or changes since then, since a test written to
answer a finding is a new test. Tests a merge of `main` brought were reviewed in their own PRs; the merge is reviewed for what it
changes in the PR's own diff (the `deputy` skill → The round). New
findings are tagged like the first round's; one
still open from an earlier round is listed as `still open (round <n>)` with no tag, so the retro
counts it once. Repeat until no blocking or should-fix finding is open.
