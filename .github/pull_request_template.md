<!-- Everything here is in English. Delete the sections and hints that don't apply.
     Contributing from outside? Fill in what you can; the maintainer completes the rest (CONTRIBUTING.md). -->

By opening this pull request, I agree to [CONTRIBUTING.md → Licensing of contributions](https://github.com/kinopeer/kinopeer/blob/main/CONTRIBUTING.md#licensing-of-contributions).

## What

<!-- What changes for the user or in the code, and why. Link the issue (Closes #…) when there is one. -->

## Tests

<!-- One row per new or changed test. Layer: its number and name from docs/TESTING.md → Layers,
     the lowest that sees it: 1 Pure logic, 2 Components and generic hooks, 3 Screens, stores and
     clients, 4 Server, 5 Integration, 6 Browser ("3, screens, stores and clients"). A screen test
     that re-checks a sort's order or a component's own behavior is a duplicate. Seen red: what you
     broke and watched it fail, one break per claim of its title and of each comment on its
     assertions (docs/TESTING.md → A test that can fail). The review (/test-review) reads this first. -->

| Test (file › it) | Layer | What it says | Seen red (one break per claim) |
| --- | --- | --- | --- |
|  |  |  |  |

Not covered: <!-- each part of the diff without a test: the part — an accepted reason
     (docs/TESTING.md → Saying why something is uncovered) — the specifics: what was looked at on
     the stand or measured, the blind spot and every environment it runs in, the `it` that covers
     it. Or "nothing". -->

Neighbours: <!-- docs/TESTING.md → Choosing a layer, and for a mechanism's scope CLAUDE.md →
     Conventions. Answer each with the `it` that covers it and
     what you broke for exactly that case to see it red, a reason from Not covered, or "doesn't
     apply" and why. A test that stays green with that case broken doesn't answer it. Another
     place: what a grep for the changed function, text key, component or route finds, not for its
     words; a place left as it is, with a reason that holds against the code. The edges of a
     pattern that reads outside text: what else it catches (a title's word, the same letters
     meaning something else, another way of writing it). A check that reads code, config, a workflow or
     CSS: first the check in place that already catches the same defect (the type check, a CI job
     that runs it, a lint rule), which then answers it, or which ones you looked at; then the format's parser, not a regex, the whole marked where its parts are hard to compare,
     and its table of spellings caught and let through; with no parser it can use (the shell in a
     `run:`), what it reads and the spellings it leaves unread as
     classes, each with what in the check leaves it out, named here before the first round. -->

- Another place:
- Later:
- Meanwhile:
- The next poll:
- The edges:
- A mechanism's scope: <!-- a mechanism whose cases interact (CLAUDE.md → Conventions): a guess
     from indirect signs, a rule over the order of events, a reader of text it doesn't control,
     state saved from several places or kept past the view that asked for it (a request in flight,
     an answer shown on the next visit). The cases it handles, each with its `it`, and what it leaves
     out and what happens then (a heuristic says nothing in a doubtful case); or "none". -->

Mutants: <!-- npm run test:mutants at the commit you mark ready: the count, then each survivor (where
     the deputy named the report as one that can't come, the run's output with the commit it ran at) —
     test added | an accepted reason | equivalent: the inputs or sequences of events tried and what
     each gave, its result and every effect, on the original and on the mutant, another path (a
     status code, a list asked again, an entry evicted) counting as a difference.
     Or "nothing to mutate". -->

Broken by hand: <!-- what Stryker leaves alone in the changed lines (docs/TESTING.md → A test that
     can fail): each dependency dropped from an effect or memo, each operand of a condition, each
     alternative in a selector, which value a guard reads, a prop passed down, each text key the
     diff adds or moves (Stryker leaves strings alone) — and the `it` that failed. Or "none in the
     diff". -->

Code review: <!-- /code-review on the branch before you mark it ready, in a subagent that hasn't
     seen the work (docs/TESTING.md → Reviewing a PR's tests): the commit it ran at, the count, then
     each finding you declined and why. Its fixes come after that commit. Or "no findings". Run it
     again on a round's fixes that change production code, and add its commit, count and declined
     findings here. -->

Baselines: <!-- each changed or new PNG — what changed and why, intended or a side effect — diff
     looked at | re-rendered with --update-snapshots=all | new, opened. Or "none". A side effect
     visible to the eye goes to the coordinator as a question in For the coordinator below. -->

## Docs

<!-- What changed in the docs, or "none". The docs are every file that describes what the diff
     changes: CLAUDE.md and the files in its docs table (README, the guides in docs/install/, CONTRIBUTING, SECURITY, SPEC,
     ARCHITECTURE, the rules in .claude/rules/, COORDINATOR, DEVELOPMENT, TESTING, QUALITY, CHANGELOG), the release and review skills
     in .claude/skills/, and this template, the workflows and the config, whose comments are docs
     too, with .env.example. Search them for what the diff moved or renamed: which test owns a
     statement, what a sheet or a toast does. Grep the whole tree for each number or name the diff
     changes, by its old value and each word of an old name on its own (`git grep -n -I '380px'
     -- ':!package-lock.json'`, `git grep -ni kinoseed`, not only `kinoseed-tmdb`). Read their paragraphs
     about what the diff changes: a claim by meaning ("as in Downloads, on both layouts") has no
     name to grep. Check each claim against what it describes: the code, the service's own docs
     (opened, not remembered), the UI's words, the doc it points at, and list in this section each
     statement the diff makes about another system (Docker, a platform, qBittorrent, a catalog)
     with where it was checked: the run, or the page opened; a checklist step's pointer
     resolves and its check can pass as written. A list the change adds to gains the new item:
     SPEC's decision log (newest first), the blind spots. The changelog's entry names every change a user sees (each text, label and screen the
     diff changes) and claims no more than the code does. A doc about how things are now says
     where a count or a list the code or CI holds lives, not the count or the list; a dated record
     keeps its numbers. Bring this section, What and Tests to
     the head after each round's fixes. -->

## For the coordinator

<!-- Questions the coordinator answers before the merge, such as a side effect visible in a screenshot,
     with the screen and its before and after images (docs/TESTING.md → Screenshot tests).
     Delete the section when there are none. -->

## Why tests missed it

<!-- fix: PRs and fixes of a flaky test; delete the section otherwise. docs/TESTING.md → When we find a bug. -->

Class: `test-gap:<uncovered | wrong-layer | implementation | fake-drift | environment | silent-test | flaky>`, also the label on the issue.

What changes so this class is caught:
