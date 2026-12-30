# The release's checks

What to check before a release (`SKILL.md` → 2. The checks). The ones under Every release, and the Umbrel package after it updates, are for every release; each other one runs when the diff since the last tag touches what its **When** names, and when in doubt. A **When** names the modules the check's steps run and the files that call them on that path. Callers change between releases, so before skipping a check, find its modules' callers again (`git grep -l <the module's export>`): a caller the diff touches, on the path the steps run, calls for the check and goes into its **When** in the release PR; a caller on another path (a button the steps never press) doesn't. The release PR's description notes what each found, and each check skipped with why. A check here is for what no test layer sees (`docs/TESTING.md` → Known blind spots).

## Every release

### The suite

New duplicates between layers (a statement checked twice without a comment saying what the second layer sees); the coverage totals against the threshold (`npm run test:coverage`; raise the threshold when the totals have grown, `docs/TESTING.md` → Coverage); `npm test` still under its limit on the owner's Mac (`docs/TESTING.md` → Layers, which says where that time goes), and if not, run it again on an idle machine and against the last tag before looking for what got slow; the `visual` job's time over the last ten runs of `main` at the release PR's base against the last measurement, or find what got slow (233–324 s at 8e6cfde0 on 2026-12-25, with 223 screenshots; 207–275 s with 177 on 2026-12-18); no `flaky` in those runs' logs.

### BuildKit's image

`release.yml`, `edge.yml` and `ci.yml` pin `moby/buildkit` by digest in `setup-buildx-action`'s `driver-opts`, where Dependabot doesn't look. Take the newest release that isn't an rc from <https://github.com/moby/buildkit/releases>, with its date; when it isn't the pinned version and came out a week ago or more, check that `docker buildx imagetools inspect moby/buildkit:vX.Y.Z` names the same `Digest` as `docker buildx imagetools inspect moby/buildkit:buildx-stable-1` (the image Docker's actions use by default), then put that version and digest into all three in a PR of its own before the release PR, so its `docker` check and the next Edge run try it first. When the two digests differ, Docker hasn't moved `buildx-stable-1` to that release yet: leave the pin as it is until they agree.

### The README, its pictures and the install guides

No check in CI compares them with the app (the posters come from TMDB for real, so a picture can change with no change in the app), and they fall behind quietly. On an up-to-date `main`:

1. Run `npm run screenshots:readme` and compare the pictures with the committed ones (`git diff --stat -- docs`, then open each). Other posters in Search aren't a reason to commit; a screen that changed is.
2. When a screen the demo passes through changed, run `npm run demo:readme` and look over its sheet of frames (`docs/TESTING.md` → README screenshots).
3. Read `README.md` and `docs/install/` against the version's section of the changelog: no step that's out of date, and nothing major the version brings that the README doesn't mention. Small things stay out of the README.
4. When `docs/social-preview.png` changed, ask the owner to upload it in the repository's settings.

What changes goes in a PR of its own before the release PR.

## By the diff

### `docker-compose.yml`'s note

**When:** `docker-compose.yml` changed (`git diff v<last>..origin/main -- docker-compose.yml`).

The changelog's section says what changed and that a Compose install downloads the file again (`docs/install/docker-compose.md` → Updating).

### The Docker Compose install (#358)

**When:** `docker-compose.yml`, `scripts/docker-compose.build.yml`, the `Dockerfile`, `server/main.ts`, `server/qbittorrent.ts` or `server/prowlarr.ts`.

From the checkout in Docker Desktop on the Mac, with no other install of the file running (it would hold the ports and the network's range): `docker compose -p kinopeer-check -f docker-compose.yml -f scripts/docker-compose.build.yml up -d --build` (`docs/DEVELOPMENT.md` → Docker), then at `http://localhost:8797` set a password and see Downloads open with no qBittorrent login asked, and Settings show qBittorrent and Prowlarr connected (Prowlarr with no indexers is enough), and Prowlarr's Settings → Indexers show the FlareSolverr proxy with the `flaresolverr` tag, its Test passing (#711); `docker compose -p kinopeer-check exec prowlarr curl -s http://qbittorrent:8080/api/v2/app/version` answers `Forbidden`, since only Kinopeer's address gets in without a password. Then `docker compose -p kinopeer-check down --volumes`.

### The image next to a qBittorrent and a Prowlarr of the user's own (#507)

**When:** `server/find.ts`, `server/container.ts`, `server/address.ts`, `server/settings.ts` (the addresses, qBittorrent's login and Prowlarr's key saved), `server/qbittorrent.ts` (`checkQbittorrent`), `server/prowlarr.ts`, `src/releases/prowlarrResults.ts` (`checkProwlarrKey`), `src/api/settings/**`, the connect and onboarding screens, the `Dockerfile`, or the steps in `docs/install/own-services.md` or `casaos.md`.

With qBittorrent and Prowlarr installed outside Docker on the Mac (qBittorrent's and Prowlarr's macOS apps, with qBittorrent's Web UI on and a password of its own set): `docker run -d --pull always --name kinopeer-check -p 8797:8080 -v kinopeer-check-data:/data ghcr.io/kinopeer/kinopeer:edge` (Kinopeer Edge's arm64 image, built from `main` as the release PR starts from it), then at `http://localhost:8797` set a password and enter `http://host.docker.internal:8080` with qBittorrent's login and `http://host.docker.internal:9696` with Prowlarr's key, as `docs/install/own-services.md` says, and see Downloads open and Settings show both connected. Before typing each address, press Find (#511) under its field and see `http://host.docker.internal:8080` and `:9696` offered; in a release that changes Find, also start a qBittorrent container on a network Kinopeer's joins (`docker network create kinopeer-check`, both containers with `--network kinopeer-check`, the qBittorrent one named `qbittorrent`) and see `http://qbittorrent:8080` offered. Then `docker rm -f kinopeer-check` and `docker volume rm kinopeer-check-data`. The CasaOS steps (`docs/install/casaos.md`) are checked again only when they change.

### Allowed addresses and the host check (#745, #356)

**When:** `server/hostCheck.ts`, `server/settings.ts`, `server/main.ts`, `server/locales/**` (the refusal's text), `src/screens/AllowedHostsSettings*` or `src/api/settings/**`.

On Kinopeer Edge next to a throwaway qBittorrent, published on `127.0.0.1`: a name outside the check's defaults (`curl -H 'Host: …'`) gets the 403 page, explained in English and Russian; asked for as a page (`Sec-Fetch-Dest: document`), the name shows in Settings → Allowed addresses, whose Allow puts it in with its toast, after which it answers 200 while another name is still refused; a shared domain alone (`.ts.net`) is refused with its explanation, and a domain of your own (`.tail1234.ts.net`) lets a name under it in and leaves `other.ts.net` refused.

### Sheets and the phone's layout

**When:** `src/components/**`, `src/screens/**`, `src/styles/**` or `src/lib/{holdPage,keyboardInset,inputModality,slide,useSlidingLocation,useScrollRestoration}*`.

In Chromium's phone emulation (375×812) on Kinopeer Edge, with a made-up magnet link added: a sheet opened from a torrent's More menu (Speed limits, Move files) opens over it, the menu steps back, a tap above the top sheet comes back to the menu, and a tall sheet rises as it scrolls.

On the owner's phone, in Safari on iOS, against Kinopeer Edge built from `main` as the release PR starts from it, which changes no code (the production image, since `dev-lan` has no manifest): open Downloads, a title and its releases; swipe a sheet closed from its content and swipe behind an open sheet (the page doesn't move); raise a tall sheet (Filters in a title's releases) by scrolling it up, swipe it back down (it scrolls back, doesn't close), then swipe it closed; in the file picker of a release larger than the free space, scrolled up to the top, open Free up space and close it (the picker steps back, then comes forward with its footer, no jump at the end: #773); swipe a menu row in a short way so the sheet springs back, then tap the row (it acts); tap a field in Speed limits and in Move files with Downloads scrolled down by a swipe, which collapses Safari's toolbar (the sheet rises above the keyboard, Save visible, the filters and the dimmed backdrop stay); create a category from the add sheet's Options (its toast shows whole at the top of the screen, over the sheet: #868); add a release, pause and resume a torrent and change its category; in Downloads' list, and again in the app added to the Home Screen (#904), swipe a running torrent and a stopped one to the left (the row follows the finger and stops with both buttons in view), two rows quickly one after the other (only the second stays open), back from the screen's left edge over a row and beside an open one (the page goes back, no row is swiped), scroll a long list fast (no blank rows, no stutter), then open a torrent from far down it, a title and its releases, and come back by the page's Back and by the swipe from the edge (#902: the screens slide smoothly, the tab bar stays, the list is where it was, and nothing slides after a swipe); and, in the app added to the Home Screen, where #203 shows, the first tap on the field in Move files with Downloads scrolled down doesn't make the page or the sheet jump, and that toast shows whole, below the status bar.

### The installed app on an iPhone

**When:** `src/pwa/**`, `src/sw*.ts`, `public/**`, `index.html`, `server/securityHeaders.ts` or `vite.config*.ts`.

Over HTTPS, Share → Add to Home Screen previews Kinopeer's icon rather than a generic tile (#304) and the installed app still opens: with the system in the light theme, closed in the app switcher and opened again, it starts on a dark screen with no white before the app (#907; iOS takes that image as the app is added, so on an app added anew). With Safari's Web Inspector open (the phone through the Mac's Develop menu): no "Content Security Policy" error in the console (Safari's own "Refused to apply a stylesheet", one per `<select>` on a page, is expected: SPEC's decision log). A desktop Chromium over plain `http://` also says it ignored the `Cross-Origin-Opener-Policy` header, which applies only over HTTPS: expected too.

### The installed app's icon menu on a Mac

**When:** the manifest in `vite.config*.ts`, `public/icons/**` or the routes in `src/App.tsx` or `src/lib/appRouter.ts`.

Install Kinopeer from Chrome (Install page as app) and from Safari (File → Add to Dock), and, with the app running, right-click its Dock icon in each: Search and Settings are there by name, and each opens its screen (#911). macOS draws no icons in that menu ([web.dev's guide](https://web.dev/articles/app-shortcuts)), so their absence is expected.

### The shortcut to Search (#909)

**When:** `src/screens/useSearchShortcut.ts`, `src/screens/SearchScreen.tsx` or `src/App.tsx`.

On the owner's Mac, in Safari and in Firefox, each with a Russian layout on and then an English one: press ⌘K on Downloads, then on Settings. Search opens with the cursor in its field, and the browser's address or search bar doesn't take the focus. In Firefox this stands in for Ctrl+K on Windows and Linux, which knowingly isn't checked: ⌘K on a Mac and Ctrl+K elsewhere are one key of Firefox's own, `key_search`, for its search ([its source](https://github.com/mozilla-firefox/firefox/blob/main/browser/base/content/browser-sets.inc.xhtml)).

### A right click on a download (#908)

**When:** `src/screens/useRightClickMenu.ts`, `src/screens/DownloadRow.tsx`, `src/screens/DownloadCard.tsx` or `src/components/Popover/**`.

On the owner's Mac, in Safari and in Firefox, in Downloads' table and then its grid: right-click a download, then Ctrl+click another. Each time its More menu opens at the pointer, alone: no browser's menu over it, no word of the row selected, and the torrent's details don't open. Then Ctrl+click a download's Pause and another's More: the menu opens and stays, and the torrent isn't paused; Safari ends a Ctrl+click with a `click`, which the row drops on a Mac. With Shift held, the browser's own menu opens instead.

### qBittorrent's Alternative WebUI (#564)

**When:** the paths in `.claude/rules/architecture/webui.md`, `src/api/**` or `vite.config*.ts`.

From the checkout in Docker Desktop on the Mac, with Prowlarr's macOS app running, an indexer in it that returns releases for a title you'll search, among them one whose download Prowlarr answers with a redirect rather than a `.torrent` (the indexer's own link, or a magnet link Prowlarr gives only that way), which qBittorrent then fetches itself, and its API key at hand: make the zip as `release.yml` does, but with the edge worker, since the release worker runs the last release until the tag deploys this one (`docs/DEVELOPMENT.md` → The Alternative WebUI): `TMDB_PROXY_URL=https://tmdb-edge.kinopeer.com/3 npm run build:webui && rm -rf kinopeer-webui && mv dist-webui kinopeer-webui && zip -qrX kinopeer-webui.zip kinopeer-webui`. Unpack it into an empty folder and follow `docs/install/alternative-webui.md` with `docker run -d --name kinopeer-webui-check -p 8080:8080 -e QBT_LEGAL_NOTICE=confirm -v <that folder>:/webui:ro qbittorrentofficial/qbittorrent-nox:5.2.0-1`, its temporary password in `docker logs kinopeer-webui-check`: set Files location to `/webui/kinopeer-webui` in qBittorrent's own web UI at `http://localhost:8080` and Save. Then open `http://localhost:8080` in a private window, which has no qBittorrent session, so Kinopeer's form for qBittorrent's login shows: sign in with qBittorrent's username, `admin`, and its temporary password, set a permanent password at the step that follows (#800), then go through onboarding: no TMDB step, since `localhost` gets Kinopeer's key; Find under Prowlarr's address offers `http://localhost:9696`, but enter the Mac's LAN address, `http://<the Mac's IP>:9696`, since qBittorrent fetches some releases' links from inside its container, where `localhost` is the container itself. Search, add that release (its add sheet says its files come as a magnet link's do) and see it in Downloads, then Settings → About → Switch to qBittorrent's interface and confirm, which on `localhost` also has the service worker step aside. It passes when each step works and qBittorrent's own page is back at the end, at once and after a reload. Then `docker rm -f kinopeer-webui-check` and the same with the newest image (`qbittorrentofficial/qbittorrent-nox:latest`), `docker rm -f kinopeer-webui-check` again, and remove `kinopeer-webui/` and the zip from the checkout. Without an indexer at hand, the rest is checked with a made-up magnet link added through qBittorrent's API, and the search and the add are noted as unchecked.

### The TMDB proxy's cache (#617)

**When:** `tmdb-proxy/**`. On the edge worker once the Edge run that deployed the change has passed, and on `tmdb.kinopeer.com`, which 1.3.0 and later call, right after the tag's run. Nothing to wait out: each version of a worker starts with an empty cache (`docs/DEVELOPMENT.md` → The TMDB proxy).

`curl -s -o /dev/null -D - https://tmdb-edge.kinopeer.com/3/configuration` and the same with `-H 'Origin: http://192.168.1.10:8080'`. Only a `cf-cache-status: HIT` shows a kept answer, so ask each again after a `MISS` or `EXPIRED` (the worker's own answer), or a `BYPASS` (the deploy is still reaching Cloudflare's locations), until it's a `HIT`. It passes when the first's `HIT` has `vary: Origin`, an `etag` of the worker's own (`W/"` and a short code, not TMDB's long hash) and no `last-modified`, the second's `HIT` has `access-control-allow-origin: http://192.168.1.10:8080` and `access-control-expose-headers: Retry-After`, and each `HIT`'s `age` is less than the seconds since the deploy (the `Deploy with the key` step of the run's proxy job), so this version made it: an older answer means the version didn't start with an empty cache.

### The release workflow's actions

**When:** Dependabot moved a `docker/*` action in `release.yml` since the last tag.

They run only at a tag, so the moved version first runs there: watch the tag's run, and fix it before the store PR if it fails.

### TrueNAS's catalog entry

**When:** the release changes anything the entry relies on (the list and how a change reaches the entry: `docs/DEVELOPMENT.md` → Docker), such as the image's variables, ports, volume or healthcheck.

TrueNAS's Renovate PR takes each release to the entry. Change the entry in that PR, or keep the old setting working for one version. The steps in `docs/install/truenas.md` knowingly aren't checked by hand: no session has a TrueNAS, and the entry's steps can change upstream with no PR here (`docs/TESTING.md` → Known blind spots); this check stands in for them.

## Behind Umbrel

These need an Umbrel running Kinopeer Edge from the edge store (`docs/DEVELOPMENT.md` → Edge builds). Without one, each is noted as unchecked in the release PR, and what stands in for it is named there.

- **Calls through Umbrel's app_proxy.** **When:** `src/api/**` or `server/qbittorrent.ts`. Add a release, pause and resume a torrent and change its category: every call to qBittorrent carries the `X-Kinopeer` header through Umbrel's app_proxy, which no layer runs.
- **Umbrel's sign-in lapsing under the installed app (#303).** **When:** `src/pwa/**`, `src/sw*.ts`, `src/main.tsx`, `src/api/fetchKinopeer.ts` or `src/api/qbittorrent/errors.ts` (which tell the proxy's sign-in from a failure). In Web Inspector on Kinopeer Edge opened from the Home Screen, delete the `__Host-UMBREL_APP_SESSION_HTTPS` cookie (Storage → Cookies) on a screen other than Downloads and reload; Umbrel's sign-in opens over the app (with its password if Umbrel's own session is gone too), and the app comes back to that screen, working, with the cookie set for a week.
- **The update under the installed app.** **When:** `src/pwa/**`, `src/sw*.ts`, `src/main.tsx` (which starts the update checks), `src/App.tsx` (which shows the "updated" toast), `src/api/fetchKinopeer.ts` (which asks for `version.json`), `src/i18n/language.ts` (which the check runs again on when a language's texts can't load), `vite.config*.ts` (which writes the `version.json` the open app compares) or `server/static.ts` (which serves `sw.js` uncached), none of which a test layer runs together. After Umbrel updates Kinopeer, the app resumed from the background (not closed from the app switcher) reloads into the new version with the "updated" toast (the page being replaced must already have the update check, which came after 0.6.1: on the first update from an older build, close the app once and check on the next one).
- **The app opening from Umbrel's home screen.** **When:** `server/securityHeaders.ts`, `index.html` or `vite.config*.ts`. Umbrel's home screen opens the app, which a `frame-ancestors 'none'` or another header that keeps the app out of a frame would stop.
- **The host check behind Umbrel's gateway (#356).** **When:** `server/hostCheck.ts`. Point a name outside the check's defaults at the Umbrel (a line `<the Umbrel's IP> umbrel-edge.test` in the Mac's `/etc/hosts`), open `http://umbrel-edge.test:8798`, and see Umbrel's sign-in and then the app rather than "Kinopeer doesn't answer at umbrel-edge.test". It fails when the package's `KINOPEER_ALLOWED_HOSTS: "*"` doesn't reach the server through the gateway. Remove the line afterwards. Stands in without an Umbrel: the package's `KINOPEER_ALLOWED_HOSTS: "*"` and `hostCheck`'s tests of `*`.
- **The package after it updates.** **When:** every release. Go through onboarding, a search and adding a release through Umbrel's app_proxy and HTTPS; add a release over plain `http://` on the LAN, where the info hash from the SHA-1 fallback must match qBittorrent's. Without an Umbrel, the store PR says it wasn't checked on a device.
