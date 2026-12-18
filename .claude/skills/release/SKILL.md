---
name: release
description: Release a new version of Kinopeer, from what has merged since the last tag to the tag, the GitHub Release and the stores. Use only when the owner asks to release a version.
---

# Releasing

A release goes in the steps below, in order. The manual checks are in [checks.md](checks.md). How the Umbrel package and the TMDB proxy are set up is in `docs/DEVELOPMENT.md` → Umbrel package and The TMDB proxy, which these steps follow. The owner's own notes on the project (in ai-workspace's `projects/<repository>.md`, `CLAUDE.md` → What to remember and where in the owner's global instructions) say what's done differently on the owner's machine.

## 0. What has merged

Show the owner the PRs merged since the last tag (`git log --first-parent v<last>..origin/main`), grouped by who notices them:

- what a user sees;
- what the one running the install sees;
- what no one outside sees (tests, CI, refactors, dependencies).

Propose the version by semver and ask what else should go in. When the version has an open [milestone](https://github.com/kinopeer/kinopeer/milestones), its issues are what it waits for.

## 1. The texts

Three texts, for three readers:

- **`CHANGELOG.md`**, for the one who installs and runs Kinopeer: every change a user or the one running the install notices, with the steps an update takes, new variables and what the usage statistics send. Not tests, CI, refactors or dependencies: `git log` covers those. The version's section opens with a summary paragraph.
- **`release-notes/<version>.md`**, the GitHub Release's text: what the version brings for a user, in a few short paragraphs. Not the telemetry, not what only the one running the install needs (update steps, variables), not the internals. Small visual fixes go in one line, as "a few small visual improvements".
- **Each store's notes** start from the release notes. For each platform, take out what it doesn't have or makes moot (an address of your own on Umbrel, whose gateway lets every address in) and add what only it needs.

For all three:

- A fix of a bug that came after the last release is in none of them, since no user met it. Tell by `git log v<last>..` that the PR that brought the bug came after the tag.
- Each claim is checked against the code and the changelog's entry. A simplification is for the release notes only, and only with the owner's agreement.
- The owner approves the release notes and the stores' notes before the release PR.

## 2. The checks

Go through [checks.md](checks.md): the suite and BuildKit for every release, the rest when `git diff --stat v<last>..origin/main` touches the paths a check names. When in doubt, check.

The manual checks run on throwaway stands in Docker: Kinopeer Edge, built from `main` as the release will ship it, with a throwaway qBittorrent and made-up test data. Remove every container, network and volume afterwards. Before them, ask the owner which checks they look at themselves (their phone, their own services). What isn't checked goes into the release PR as unchecked, with why.

Two things a check in the Browser pane meets that aren't the app's:

- The service worker doesn't register there ("unknown error fetching the script"). The `offline` smoke journey registers it in CI.
- A hidden pane slows a page's timers and Web Animations. An oddity that depends on timing is tried again with the pane shown, or reported as unconfirmed.

## 3. The release PR

A draft PR with:

- `npm version <version> --no-git-tag-version`, which sets `package.json` and `package-lock.json`;
- `## <version> - YYYY-MM-DD` in `CHANGELOG.md`, in place of `## Unreleased`;
- `release-notes/<version>.md`. `release.test.ts` fails a changelog section without its notes for any version after 1.4.0, the last released without them, a patch of an older version too, as the release workflow does at the tag;
- the "as of version" line at the top of `docs/SPEC.md`.

Its description records what the checks found: what passed, what was skipped and why, and any oddity left unconfirmed. Then the author's checks as for any PR (`CLAUDE.md` → Conventions), and ready with auto-merge. The deputy approves a release PR only once the owner has decided (the `deputy` skill → The owner's approval).

## 4. The tag

After the release PR merges, and with the owner's go-ahead: `git tag v<version> <its merge commit> && git push origin v<version>`, from the owner's machine, since the cloud git proxy refuses tag pushes. Only the repository's admins can create `v*` tags (`.claude/rules/ci.md`).

The `Release` workflow (`.github/workflows/release.yml`) then:

- fails if the tag doesn't match `package.json`, the changelog has no section for the version, or it has no release notes;
- builds `ghcr.io/kinopeer/kinopeer` for `linux/amd64` and `linux/arm64` (for 1.1.0 the tags `1.1.0`, `1.1`, `1` and `latest`), without the GitHub Actions cache (any job on `main` can write to it, and the release image goes to every install) and without QEMU, since the `Dockerfile`'s runtime stage runs nothing on the target platform;
- builds `kinopeer-webui.zip`, the Alternative WebUI, in a read-only job of its own (`.claude/rules/architecture/webui.md` → Shipping it);
- creates the GitHub Release: the release notes, the changelog's section folded under them (Settings' What's new opens the Release, and an update's steps are in that section), the image's digest, `docker-compose.yml` (which the README's Compose install downloads from the latest release) and the zip;
- deploys the `kinopeer-tmdb` worker from the tag (`docs/DEVELOPMENT.md` → The TMDB proxy).

## 5. After the tag

- Wait for the `Release` run to pass, all three jobs (`webui`, `release`, `proxy / deploy`). A failure is fixed before the stores.
- `https://tmdb.kinopeer.com/3/configuration` answers 200: the release image calls that worker, and nothing before the tag tries it, since Kinopeer Edge calls the edge worker.
- The GitHub Release has the notes, the folded section, the image with its digest, `docker-compose.yml` and `kinopeer-webui.zip`.
- The image's manifest downloads without a login (Umbrel pulls it so) and lists `linux/amd64` and `linux/arm64`.
- Close the version's milestone. An issue still open in it moves to the next milestone or is closed as not planned, with the reason.

## 6. The stores

- **Umbrel:** a PR to the store with `version` and `releaseNotes` in `umbrel-app.yml` and the image by tag and digest (from the GitHub Release) in `docker-compose.yml`; what else the package sets is in `docs/DEVELOPMENT.md` → Umbrel package. It merges with the owner's go-ahead, and Umbrel then offers the update.
- **TrueNAS:** TrueNAS's Renovate PR takes the release to its catalog. When the release changes anything the entry relies on, change the entry in that PR, or keep the old setting working for one version ([checks.md](checks.md) → TrueNAS's catalog entry).
- **Unraid:** Community Applications reads the template from `main` and its `:1` tag moves with each release, so there's no step. A template change kept as a draft until this release's `:1` is out can now be marked ready (`docs/DEVELOPMENT.md` → Docker).
- A store's fields for release notes (length, markup) are checked against that store's own docs each time the text changes, not from memory.

## 7. At the end

Pull the main clone (`git pull --ff-only`), do what the owner's notes on the project ask after a release, and report: what shipped, what was checked and what wasn't.
