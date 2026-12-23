# Changelog

Kinopeer follows [semantic versioning](https://semver.org). Before 1.0, minor versions could change behavior and settings.

## Unreleased

### Added

- Kinopeer says when other peers can't connect to qBittorrent, which makes downloads slower and leaves a rare torrent with fewer peers to download from: qBittorrent's card in Settings → Connections warns, What to do under it names the port to forward on your router, and a dot leads to Settings until you've seen it, once in each browser. It waits for an hour and 1 GiB of traffic without a peer connecting before it says so. In Docker Desktop and rootless Docker, which hide from qBittorrent where peers come from, and in a Docker that maps user IDs, it stays silent. ([#799](https://github.com/kinopeer/kinopeer/issues/799))
- As qBittorrent's Alternative WebUI, Settings → Sign-in has Sign out when idle: how long qBittorrent keeps a browser signed in without a request, an hour, a day, a week or a month, for every browser and program that signs in to it, so a phone no longer asks for the login most times Kinopeer is opened, and qBittorrent's own interface isn't needed to change it ([#802](https://github.com/kinopeer/kinopeer/issues/802)).
- Settings → qBittorrent folders has Keep incomplete downloads apart: qBittorrent keeps downloads in a folder of their own until they're complete, so a media server sees only finished files, and the folder is a row of the list while it's on. A new Docker Compose install has it off, so each download is written where it stays; an existing one keeps its settings. The torrent page names that folder as Until complete while the download is in it. ([#808](https://github.com/kinopeer/kinopeer/issues/808))
- The add sheet creates a category: New category, last among the categories, opens the same form as Settings and picks the category it creates. While qBittorrent has no categories, both places offer one for movies and one for series in one step, with their names and folders shown first ([#793](https://github.com/kinopeer/kinopeer/issues/793)).
- Settings has Speed and queue, under qBittorrent folders, with qBittorrent's regular download and upload limits and the alternative ones the turtle switch puts in force, in MB/s, empty for no limit, and its queue: on or off, and how many torrents download, seed and are active at once ([#797](https://github.com/kinopeer/kinopeer/issues/797)). qBittorrent's default for the alternative ones is 10 KiB/s each way, which all but stops a download, so turning them on now says the limits in force in a toast ([#796](https://github.com/kinopeer/kinopeer/issues/796)).
- Set qBittorrent's permanent password from Kinopeer. qBittorrent 4.6.1 and later make up a temporary password on every start until one is set: sign in with the one from qBittorrent's log, and Kinopeer offers right after, until you answer once in each browser, to set your own and keeps it as its login, so the connection survives qBittorrent's next restart. It's also in Settings → Connections → qBittorrent, and as qBittorrent's Alternative WebUI in Settings → Sign-in → Change password, where it's the password you sign in with and your browser's password manager is offered it. There the first setup offers it too when the browser is already signed in to qBittorrent, and the login says after a wrong password where to find the temporary one. Anything else that signs in to qBittorrent with the old password needs the new one. ([#800](https://github.com/kinopeer/kinopeer/issues/800), [#830](https://github.com/kinopeer/kinopeer/issues/830))
- The torrent page's Download section has Keep in the category's folder, a switch under the category: qBittorrent's automatic management, which Move files turns off. Turned on, qBittorrent moves the files to the category's folder and keeps them there; Kinopeer says which folder and asks before it does. ([#795](https://github.com/kinopeer/kinopeer/issues/795))
- Download now in the More menu of a queued torrent starts it right away, past the queue; Seed now does the same for a finished one. Such a torrent is marked Past the queue next to its status and also seeds past the seeding limits, until Back to the queue in the same menu puts it under the queue again. ([#798](https://github.com/kinopeer/kinopeer/issues/798))
- A category's folder now takes effect: Settings → qBittorrent folders has Save to the category's folder, which turns on qBittorrent's automatic management for new downloads; while it's off, it says new downloads go to the default folder instead. A new Docker Compose install has it on from the start; an existing one keeps its settings. Downloads already there stay where they are. ([#794](https://github.com/kinopeer/kinopeer/issues/794))
- Settings → qBittorrent folders creates and deletes categories: New category takes a name and, if you want, a folder of its own, and a category's folder ends with Delete category, which says first what happens to its downloads. A download default that named a deleted category goes back to Automatic. ([#792](https://github.com/kinopeer/kinopeer/issues/792))

### Changed

- A sheet whose content changes while it's open, such as Name for a media server once its list of files has loaded, glides to its new height instead of jumping, on a phone and on desktop. With reduced motion turned on in your system, it still changes at once. ([#789](https://github.com/kinopeer/kinopeer/pull/789))
- A Kinopeer built from its source, rather than a released one, sends no error reports or usage statistics ([#838](https://github.com/kinopeer/kinopeer/issues/838)).

### Fixed

- The Docker Compose install's steps for having qBittorrent ask Kinopeer for a password work: they published qBittorrent's own web UI at port 8081, where qBittorrent answers only "Unauthorized". The file and the README now use 8080, its own port, and the README says what to do when 8080 is taken. If you uncommented the `8081:8080` line, make it `8080:8080`. ([#801](https://github.com/kinopeer/kinopeer/issues/801))
- Two texts no longer send you to qBittorrent for what Kinopeer does: when qBittorrent asks for a login, the connect screen says the temporary password from its log will do, that it's a new one at every start, and where to set your own, and the add sheet says a magnet link's files can be skipped on the torrent's page. ([#801](https://github.com/kinopeer/kinopeer/issues/801))
- A torrent's speed limit is shown as the number you typed, 5 MB/s or 1.25 MB/s, rather than rounded like a measured speed (5.0 MB/s, 1.3 MB/s), in its details and in its More menu. ([#831](https://github.com/kinopeer/kinopeer/issues/831))
- On a torrent's page, a category too long for its row is cut with an ellipsis, and the Category label beside it stays whole, rather than the name being drawn over it. ([#803](https://github.com/kinopeer/kinopeer/issues/803))

## 1.5.0 - 2026-12-18

On a phone, sheets are made for one hand and open over the sheet they came from, which a cancel comes back to. Kinopeer opens at a name of your own, such as a Tailscale name or a reverse proxy's domain, allowed from Settings → Allowed addresses.

### Added

- Settings → Allowed addresses: open Kinopeer at a name of your own, such as a Tailscale name or a reverse proxy's domain, without editing the server's environment. Open Kinopeer at your server's IP address, and the section offers the names Kinopeer refused in the last day with an Allow button, or Add address takes one you type; a domain starting with a dot, such as `.tail1234.ts.net`, allows every name under it. Names from `KINOPEER_ALLOWED_HOSTS` are shown there too. The page Kinopeer shows at a name it doesn't open at now says how to allow it, in English or Russian. Not on Umbrel, which lets every address in, nor as qBittorrent's Alternative WebUI. ([#745](https://github.com/kinopeer/kinopeer/issues/745))

### Changed

- Usage statistics: a screen opened also says whether it showed the phone's layout or the desktop's, so the maintainers know how many installs are used on each. Nothing else about the device is sent.
- On a phone, a sheet opened from a torrent's More menu (Move files, Speed limits, Fix match, Name for a media server, Recheck, Delete) opens over the menu, which steps back behind it: cancel it and you're back in the menu, finish the action and both close. The add sheet's file picker and Free up space open over the add sheet the same way (Free up space over the file picker too, when opened from there), and closing them comes back to it; they no longer have a Back button, and on desktop they're a window over the add sheet's. Every sheet slides up from the bottom as it opens and back down as it closes, the page behind it a little dimmer under each sheet, and pulled up at its top a sheet gives a little and springs back.
- On a phone, sheets are made for one hand. A tall one opens at 60% of the screen, within a thumb's reach, and rises as you scroll it, its title staying at the top and its button at the bottom; a swipe down anywhere on it closes it (on a sheet you've scrolled, the first swipe scrolls it back). A sheet with a field opens without the keyboard, which comes up once you tap the field. The close button and the grabber are gone from phone sheets, where a screen reader still finds the close button, and a tap above the sheet still closes it. Menu rows no longer stay lit under your finger. ([#743](https://github.com/kinopeer/kinopeer/issues/743))

### Fixed

- Choosing files of a release that doesn't fit: the count of selected files stays on one line, with Not enough free space under it when the two don't fit beside Free up space, which now looks like a button. In Free up space, the count of what's selected is no longer squeezed: the free space moves under it when the two don't fit on a line. ([#762](https://github.com/kinopeer/kinopeer/issues/762))

## 1.4.0 - 2026-12-10

Kinopeer tells its maintainers what goes wrong and how it's used: error reports through Sentry and usage statistics, on by default with a switch each in Settings → Privacy, and never with titles, searches, release names, file paths, addresses or keys ([PRIVACY.md](PRIVACY.md)). Run as the image on its own, with Docker Compose or as qBittorrent's Alternative WebUI, it also says when a new version is out. It shows a download's progress on an iPhone's Lock Screen as a Live Activity through Notify! and is in TrueNAS's apps catalog, and the Docker Compose install runs FlareSolverr for indexers behind Cloudflare's challenge.

### Added

- As qBittorrent's Alternative WebUI, Kinopeer says when a new version is out too: once a day for the install the page asks GitHub for the latest release, and Settings → About then names the version and says to unpack the release's `kinopeer-webui.zip` over the old folder, with the same dot on Settings and the same switch, Settings → Privacy → Check for new versions. GitHub sees your browser's IP address, the address you open qBittorrent at, and what a browser tells any site (its name, version, system and language); what it found is kept in qBittorrent, for every browser. ([#716](https://github.com/kinopeer/kinopeer/issues/716))
- Kinopeer says when a new version is out: run as the image on its own or with Docker Compose, its server asks GitHub for the latest release once a day, and Settings → About then names the version, says how to update and links What's new, with a dot on Settings in the tab bar and the sidebar. Settings → Privacy → Check for new versions turns it off, as does `KINOPEER_UPDATE_CHECK=off`; GitHub sees only your server's IP address and that a Kinopeer asks (`User-Agent: Kinopeer`, without the version). Umbrel and Unraid offer updates themselves and don't check, nor will TrueNAS once its catalog entry tells Kinopeer it runs there. A Compose install takes `KINOPEER_UPDATE_CHECK` by downloading `docker-compose.yml` again (README → Install with Docker Compose → Updating). ([#715](https://github.com/kinopeer/kinopeer/issues/715))
- The Docker Compose install runs FlareSolverr beside Prowlarr and adds it to Prowlarr as an indexer proxy with the `flaresolverr` tag, as Umbrel's Prowlarr app does: an indexer behind Cloudflare's challenge needs only that tag. It's added once, also to an install that updates: a proxy deleted in Prowlarr stays deleted. Download `docker-compose.yml` again to get it (README → Install with Docker Compose → Indexers behind Cloudflare). ([#711](https://github.com/kinopeer/kinopeer/issues/711))
- Settings has a Privacy section with two switches, Error reports and Usage statistics, each with an (i) saying what it sends: never titles, searches, release names, file paths, addresses or keys. Both are on by default and kept for every device, on Kinopeer's server, or in qBittorrent as its Alternative WebUI; `KINOPEER_ERROR_REPORTS=off` and `KINOPEER_USAGE_STATISTICS=off` turn them off for good on the server, in `.env` with the Compose file and as advanced fields in Unraid's template. The sign-in and connect screens say so in a line with a link to the privacy policy. A Compose install takes the two variables by downloading `docker-compose.yml` again (README → Install with Docker Compose → Updating). ([#641](https://github.com/kinopeer/kinopeer/issues/641))
- Downloads says once, in a sheet over it (a centered window on desktop), that Kinopeer sends error reports and usage statistics, with links to the switches in Settings and to what's sent, on each visit until it's closed, which hides it for every browser of the install, also after an update from an earlier version, unless the sign-in or connect screen already said so. Nothing will be sent before either was shown, and nothing made before is sent later. ([#641](https://github.com/kinopeer/kinopeer/issues/641), [#679](https://github.com/kinopeer/kinopeer/issues/679), [#723](https://github.com/kinopeer/kinopeer/issues/723))
- Settings → Privacy → See the data sent shows the random install ID the error reports and statistics are sent with, kept on Kinopeer's server or in qBittorrent, and Reset install ID there makes a new one. ([#642](https://github.com/kinopeer/kinopeer/issues/642), [#685](https://github.com/kinopeer/kinopeer/issues/685))
- A download with Notify when finished on shows its progress on an iPhone's Lock Screen and in its Dynamic Island as a Live Activity while it runs: its title, the progress, the speed and the time left, then "Download finished" for half an hour. iOS shows Live Activities only for native apps, so Kinopeer's server sends them to the free Notify! app (iOS 18.5 or later), which draws them: install it, open it, and enter its device ID and token in Settings → Connections → Live Activity, where a test shows one for a minute. The downloads' titles go to Notify!'s servers. Not as qBittorrent's Alternative WebUI, which has no server to follow the downloads. ([#628](https://github.com/kinopeer/kinopeer/issues/628))
- As qBittorrent's Alternative WebUI, Kinopeer switches to qBittorrent's own interface from Settings → About, and from the screen saying qBittorrent is too old: after a confirmation it turns off qBittorrent's Use alternative WebUI, so qBittorrent's address opens its own interface on every device, until it's turned on again in qBittorrent's options. Before, the way back was a command in the browser's console. ([#615](https://github.com/kinopeer/kinopeer/issues/615))
- Request tracing, with the error reports and under their switch: for a tenth of the screens opened, how long each request takes and where it fails, from the browser through Kinopeer's server to qBittorrent, Prowlarr and TMDB, each named only by the route it called (`GET /tmdb/movie/:id`), never an address, a search or a title. ([#645](https://github.com/kinopeer/kinopeer/issues/645))
- Speed metrics, with request tracing and under the Error reports switch: for the same tenth of screens, how quickly each drew and answered taps (Web Vitals), how long the first list of torrents and a release search took, with how many indexers returned results or failed, and on Kinopeer's server its memory and how long it took to start; numbers only. ([#646](https://github.com/kinopeer/kinopeer/issues/646))
- Error reports: with the Error reports switch on, an error in the app or on Kinopeer's server goes to Kinopeer's maintainers through Sentry, with its stack trace in Kinopeer's own code (files and lines only), the screens and requests just before it as their routes, and the browser and version it happened in; never the error's own text unless it's a browser's or Node's message about the code, and never a title, search, address or file name. ([#643](https://github.com/kinopeer/kinopeer/issues/643), [#666](https://github.com/kinopeer/kinopeer/issues/666))
- Kinopeer is in TrueNAS's apps catalog: Apps → Discover Apps → Kinopeer installs it with its password and qBittorrent's and Prowlarr's addresses in the install form, and TrueNAS offers each new release as an update. The README's TrueNAS section says how; installing the Compose file as a custom app still works.
- Usage statistics: which screens are opened, as their routes (`/title/:type/:id`, never which title), with Kinopeer's version and build, under the install ID, and every field they may carry listed in README's privacy section. They go in one batch when the page is hidden or closed, or every five minutes, so opening a screen sends no request; nothing is kept in the browser. ([#647](https://github.com/kinopeer/kinopeer/issues/647))
- Usage statistics also send, once a day from Kinopeer's server (in the Alternative WebUI from the page, once a day for every browser together), how the install is set up: how it was installed, qBittorrent's and Prowlarr's versions, how many torrents and indexers as ranges (such as 11–100), and the settings as yes or no (a TMDB key of your own, Telegram, push, Live Activities, the login, the download defaults), never a key, an address or a category's name; a screen opened also says the interface's language, the theme and whether Kinopeer runs as the installed app. Every field is listed in README's privacy section. ([#648](https://github.com/kinopeer/kinopeer/issues/648))
- Usage statistics' daily summary also says whether Prowlarr has a FlareSolverr proxy and, as ranges, how many indexers Prowlarr marks as needing FlareSolverr, how many of those don't have its tag, so Prowlarr reaches them without it, and how many of those Prowlarr holds off after failures when it's sent: never which indexers. ([#713](https://github.com/kinopeer/kinopeer/issues/713))
- Usage statistics also send how far a title gets: a search sent (its type, whether a year narrows it), a title opened (a movie or a series, and from which screen), a release search answered (how many as a range, or why not) and a Download pressed (added or why not, and the options chosen), never a query, a title, a release or an indexer. Every field is listed in README's privacy section. ([#650](https://github.com/kinopeer/kinopeer/issues/650))
- Usage statistics also send which features are used: Pause, Resume or Delete for a selection in Downloads (with how many as a range), space freed while adding, files named for a media server from a torrent's menu, a way of notifying set up (Telegram, push, Live Activities), and the sorts and filters picked in Downloads and on a title's releases (a resolution, a voice-over, a source, a minimum of seeds; an indexer only as used, never which), never a torrent, a title, a file or an indexer's name. Every field is listed in README's privacy section. ([#650](https://github.com/kinopeer/kinopeer/issues/650))
- Settings → Privacy → See the data sent shows the latest usage statistics exactly as they went out: the daily summary of how the install is set up (or, before the first went, what it would say) and the latest usage events of the page, those still waiting first, and an example error report, cleaned exactly as a real one is before it goes. Nothing of it is stored: a reload starts the list afresh. ([#652](https://github.com/kinopeer/kinopeer/issues/652))
- A privacy policy, [PRIVACY.md](PRIVACY.md): what error reports and usage statistics send, to whom, how long they're kept, how to turn them off, your rights, and how to reach Kinopeer's maintainers. The links about telemetry in onboarding, Downloads and Settings open it. ([#654](https://github.com/kinopeer/kinopeer/issues/654))

### Changed

- `docker-compose.yml` says Kinopeer was installed with Compose (`KINOPEER_INSTALL: compose`), and the Unraid template says Unraid (`unraid`, under Show more settings), for the usage statistics and the update check. The image on its own leaves the variable unset; the server warns at startup about a value it doesn't know. A Compose install takes the variable by downloading the file again (README → Install with Docker Compose → Updating). ([#649](https://github.com/kinopeer/kinopeer/issues/649))
- Kinopeer's server names itself and its version to TMDB and to Kinopeer's TMDB proxy (`User-Agent: Kinopeer/1.4.0`, say), so Cloudflare's request counts for the proxy show which versions still call it; nothing about your install goes with it. ([#627](https://github.com/kinopeer/kinopeer/pull/627))

### Fixed

- Settings comes back to where it was left, from its tab or with Back, also when it asks Kinopeer's server for its settings again (a minute after they were last asked): it now waits for the answer, since the rows and switches it brings (Telegram, push, Live Activity, Notify when finished) come above that place and pushed the page down after it was put back. ([#667](https://github.com/kinopeer/kinopeer/issues/667))
- On a computer, a row of Settings' cards (qBittorrent folders, Sign-in's, About's and See the data sent's rows) highlights inside the card's rounded edge on hover, rather than with square corners over it. ([#706](https://github.com/kinopeer/kinopeer/issues/706))
- Find no longer misses qBittorrent or Prowlarr on `localhost` when Kinopeer runs outside a container on a machine slow to say a name doesn't exist, as macOS is: the time a probe waits for a connection now starts once the name has resolved. ([#625](https://github.com/kinopeer/kinopeer/issues/625))
- As qBittorrent's Alternative WebUI, Settings' TMDB row no longer says TMDB isn't answering when Kinopeer's TMDB key is used: an answer Kinopeer's TMDB proxy had kept since before 1.3.0 stayed without the headers that let the page read it. The fix is in the proxy, so it needs no update of Kinopeer: the row works again within two days of this release. ([#617](https://github.com/kinopeer/kinopeer/issues/617))
- When TMDB itself asks Kinopeer's TMDB proxy to slow down and says for how many seconds, title lookups in Downloads wait that long, up to ten minutes, rather than 10 seconds whatever it said. The fix and the cap are both in the proxy, so it needs no update of Kinopeer; with a TMDB key of your own, this version takes TMDB's wait for ten minutes at most too. ([#619](https://github.com/kinopeer/kinopeer/issues/619))
- When Kinopeer's own server doesn't answer, the torrent actions say so rather than that qBittorrent didn't: pausing and resuming, deleting, force recheck, reannouncing, changing the category, sequential download and first and last pieces first, Notify when finished, saving speed limits, and naming for a media server, its files' load and its renames. Search's banner for a next page TMDB didn't answer says "Couldn't load from TMDB" rather than "Couldn't load more". ([#611](https://github.com/kinopeer/kinopeer/issues/611))
- When Kinopeer's own server doesn't answer, Move files and Settings → qBittorrent folders say so, as the rest of the app does, rather than that qBittorrent didn't answer. ([#610](https://github.com/kinopeer/kinopeer/issues/610))
- Naming a movie for a media server no longer nests a subtitle in the movie's folder when an earlier naming stopped partway and left the torrent's files split between the movie's folder and another: it says nothing, as for a series. ([#597](https://github.com/kinopeer/kinopeer/issues/597))

## 1.3.0 - 2026-11-24

Kinopeer installs as qBittorrent's Alternative WebUI, with no Docker and no server of its own: qBittorrent serves it at its own address. It names a movie's or a series' files for a media server such as Jellyfin, frees up space from the add sheet when a download doesn't fit, and its releases can be searched by an edited query, by a title's English name too, with each filter showing how many releases it would leave.

### Added

- A torrent's Speed limits sheet has Remove limits, which drops its download and upload limits in one tap, shown while it has one. ([#579](https://github.com/kinopeer/kinopeer/issues/579))
- Kinopeer installs as qBittorrent's Alternative WebUI, with no Docker and no server of its own: unpack `kinopeer-webui.zip` from the release and point qBittorrent 5.2.0 or later at it, and qBittorrent serves Kinopeer at its own address. Kinopeer signs in with qBittorrent's login, keeps its settings and the torrents' titles in qBittorrent for every browser that signs in, and calls TMDB and Prowlarr from the browser. It has no notifications (qBittorrent's e-mail is the advice) and no login of its own. The README's Install as qBittorrent's Alternative WebUI says how, what to set in qBittorrent first and what to check when it doesn't open or connect, and its Ways to install compares the installs; the bug form asks for this install. ([#360](https://github.com/kinopeer/kinopeer/issues/360), [#564](https://github.com/kinopeer/kinopeer/issues/564))
- When a download doesn't fit, Free up space in the add sheet's warning (and in the file picker) lists qBittorrent's torrents with what each has on disk, to pick and delete with their files, with a counter of the space picked against the space needed. Torrents outside qBittorrent's default folder are listed apart, as they may be on another disk, and don't count. The free space after a delete shows as an estimate ("≈") until qBittorrent measures it again, within 30 seconds. The list's sort is remembered in this browser, apart from Downloads'. ([#580](https://github.com/kinopeer/kinopeer/issues/580))
- The release filters show how many releases each value would leave, the other filters as they are, and dim a value that would leave none, on the phone's filters sheet and in the desktop popovers. ([#583](https://github.com/kinopeer/kinopeer/issues/583))
- A title whose original name isn't in Latin or Cyrillic script (Korean, Japanese, Chinese, Thai…) is searched for releases by its English name too, since many indexers list it that way, and the two searches show as one list, each release once. ([#581](https://github.com/kinopeer/kinopeer/issues/581))
- The releases' search query can be edited: a field above the filters shows the query Kinopeer built, a submitted edit searches by that text, the address keeps it, and Reset query brings the built one back. ([#582](https://github.com/kinopeer/kinopeer/issues/582))
- A movie's files can be named for a media server such as Jellyfin: the torrent's folder becomes `Title (Year)` and its main video `Title (Year).mkv`, with subtitles named after the video keeping their language. By hand from the torrent's More menu, Name for a media server, with a preview of the names, and Restore original names to undo it from the torrent's own metadata; or when adding, with a switch from a download default, off by default. qBittorrent renames the files where they are and keeps seeding them. A torrent with several large videos, none or a disc's folders isn't named, and the sheet says why. ([#584](https://github.com/kinopeer/kinopeer/issues/584))
- A series' episodes can be named for a media server the same way, from the same menu item and switch: the show's folder becomes `Show (Year)`, each season `Season 01` and each episode `Show (Year) S01E01.mkv` (`S01E01-E02` for a file of several), read from names like `S01E01`, `1x01` or `Episode 1` in a season's folder, with their subtitles. Seasons downloaded apart share the show's folder. A video whose episode can't be read keeps its name, and the preview lists it. ([#585](https://github.com/kinopeer/kinopeer/issues/585))
- Settings → Add the TMDB id to folder names, off by default, puts the title's TMDB id in the folders naming for a media server gives (`Arrival (2016) {tmdb-329865}`), which Plex and Jellyfin both read to match a title more surely: on a movie's folder and its video, and on a series' show folder. ([#586](https://github.com/kinopeer/kinopeer/issues/586))

### Changed

- Kinopeer is in Unraid's Community Applications: install it from the Apps tab by searching for Kinopeer. The README's Unraid section no longer adds the template by hand. ([#512](https://github.com/kinopeer/kinopeer/issues/512))
- Every sheet has the same close button at the end of its title row, on a phone and on desktop: Speed limits, the torrent's More menu on a phone, the releases' filters, the file picker, Prowlarr's setup, the install sheet and Settings' sheets had none, the others called it Cancel or Close, and the sort sheet's Done, which only closed it, gives way to it. Move files and Fix match open on their field, as the other form sheets do. ([#578](https://github.com/kinopeer/kinopeer/issues/578))
- In Settings, saving qBittorrent's folders, setting up Telegram notifications, changing qBittorrent's or Prowlarr's address, login or key, and turning push notifications on or off or testing them go on when the sheet is closed or Settings is left: the sheet or card shown again shows the request on its way, and a toast says how it went, the failure included, which Telegram's, the connections' and push's used to lose. ([#500](https://github.com/kinopeer/kinopeer/issues/500))

### Fixed

- On a phone, a title's releases no longer say Prowlarr isn't answering when it's TMDB that didn't answer for the title's details: they say Kinopeer couldn't load from TMDB, as the title page does. ([#517](https://github.com/kinopeer/kinopeer/issues/517))
- On a phone, a title's releases opened by their address with no TMDB key say TMDB isn't set up and offer Enter key, as the title page does, rather than that Kinopeer couldn't load from TMDB. ([#535](https://github.com/kinopeer/kinopeer/issues/535))
- The title page, Search and a title's releases on a phone say Kinopeer isn't answering when Kinopeer's own server didn't (it's stopped, the network is gone, or a sign-in in front of it), rather than that Kinopeer couldn't load from TMDB, and offer Open again where it may help, as Downloads does. ([#537](https://github.com/kinopeer/kinopeer/issues/537))
- When Kinopeer's own server didn't answer, Fix match's search says Kinopeer isn't answering, as the title page does, and Search's banner for a next page that didn't load says to check that this device is online and Kinopeer is running, rather than to check the connection to TMDB; both offer Open again where it may help. Fix match without a TMDB key says TMDB isn't set up and offers Enter key. ([#553](https://github.com/kinopeer/kinopeer/issues/553))
- When Kinopeer's own server didn't answer, Settings' Prowlarr, TMDB and Telegram rows, the releases' error and the add sheet's failure to get the torrent say Kinopeer isn't answering, as the qBittorrent row does, rather than blaming the service, and the releases offer Open again where it may help. ([#566](https://github.com/kinopeer/kinopeer/issues/566))

## 1.2.0 - 2026-11-22

Kinopeer installs anywhere: its image runs next to a qBittorrent and a Prowlarr you already have, in Docker, on the machine, on another computer or a seedbox, with steps for TrueNAS, CasaOS and ZimaOS, and a template for Unraid. It finds their addresses itself, says why a connection failed and what to check, and gives hints for Kinopeer in a container.

### Added

- Kinopeer's image installs on its own next to a qBittorrent and a Prowlarr you already run, in Docker, installed on the machine, on another computer or on a seedbox: run it with `docker run` or a Compose file with Kinopeer alone, set its password and enter their addresses in the app. The README's Install next to your own qBittorrent and Prowlarr says which address a container reaches them at and what to check when one doesn't connect, and installs it the same way on TrueNAS (24.10 and later) and CasaOS or ZimaOS, with their own qBittorrent and Prowlarr apps. The bug form asks for this install and Docker Compose's. ([#507](https://github.com/kinopeer/kinopeer/issues/507))
- Hints for Kinopeer in a container with a network of its own: an address on `localhost` there leads into the container, not to the computer it runs on, so when it doesn't answer as qBittorrent or Prowlarr the form says so and offers the host's address with one tap; and when qBittorrent asks for a login, the connect screen says to set a password in qBittorrent, or else names the address and subnet qBittorrent sees Kinopeer at for its auth bypass, and what else that lets in. Under host networking neither hint is given. ([#509](https://github.com/kinopeer/kinopeer/issues/509))
- Find, under qBittorrent's and Prowlarr's address fields: Kinopeer's server looks at the names their containers usually have, the computer it runs on and its own network, on their default ports, and offers each address that answered as the service, one tap to put it in. It needs Kinopeer's own login, as saving an address from the app does. ([#511](https://github.com/kinopeer/kinopeer/issues/511))
- Unraid: a Community Applications template installs Kinopeer next to the qBittorrent and Prowlarr containers you run there. It goes to Community Applications after this release, and until Kinopeer shows up in the Apps tab, the README's Unraid section adds the template by hand. It opens at port 8797, keeps its data in `/mnt/user/appdata/kinopeer` and asks for qBittorrent's and Prowlarr's addresses on its first start, with Find looking on Unraid's Docker network. The same section says what to enter, and the bug form asks for this install. ([#512](https://github.com/kinopeer/kinopeer/issues/512))

### Changed

- When Kinopeer's server can't reach qBittorrent or Prowlarr, the app says why and what to check: a host name that doesn't resolve, a port nothing listens on (for qBittorrent, its Web UI off or listening on 127.0.0.1 only), no answer in time, an https address on a plain HTTP port, a certificate the server doesn't trust, or a connection closed with no answer. A qBittorrent that refuses the address (its Host header validation, when its Web UI is published on another port or the name is missing from its Server domains) is no longer taken for a wrong login. It's said on the connect screen and onboarding's forms, in Settings → Connections and on a title's releases. A check of an address, a login or a key now gives up after 15 seconds. ([#508](https://github.com/kinopeer/kinopeer/issues/508))

### Fixed

- The connect screen checks again with the login left empty, so a qBittorrent you've changed to let Kinopeer in without a login (its auth bypass) is let in with no reload, which the iOS Home Screen app hasn't got. ([#519](https://github.com/kinopeer/kinopeer/issues/519))
- When Prowlarr isn't set up, a title's releases say so and open the form to enter its address (where the app can set it) and API key, as Settings → Connections does, then search again; they no longer send you to the server's `PROWLARR_URL` where the app can set the address. A key Prowlarr rejected is named as such, with the form to change it. ([#510](https://github.com/kinopeer/kinopeer/issues/510))

## 1.1.0 - 2026-11-21

Kinopeer goes beyond Umbrel: it installs with Docker Compose beside qBittorrent and Prowlarr, has a password of its own, asks for their addresses itself and answers only at the addresses it's meant to be reached at. It tells you when a download finishes, in Telegram or with a push notification, changes qBittorrent's folders from Settings, and marks what you already have in Search, a title's releases and the add sheet. Screens no longer move as their data comes in.

### Added

- Kinopeer can also tell you a download finished with a push notification on your phone or computer. Turn them on for the device in Settings → Connections → Push notifications and send a test; then Notify when finished on a torrent's page tells every device that turned them on, and Telegram if it's set up. A tap on the notification opens the torrent. Push needs Kinopeer over HTTPS with a certificate the device trusts (on Umbrel, its own certificate trusted on the device), and on an iPhone or iPad, Kinopeer added to the Home Screen; where a device can't get them, the card says why. ([#481](https://github.com/kinopeer/kinopeer/issues/481))
- Settings → qBittorrent folders changes where qBittorrent saves downloads: its default folder and each category's, a full path typed or picked from the folders it knows, with a category's able to go back to the default. Kinopeer has qBittorrent create the folder first and says when it can't, and says what qBittorrent's settings make it do with the torrents already in the folder. A read-only folder that exists isn't caught, since qBittorrent doesn't check it. Kinopeer's server lets through no other qBittorrent setting. ([#480](https://github.com/kinopeer/kinopeer/issues/480))
- Kinopeer installs with Docker Compose beside qBittorrent and Prowlarr: download `docker-compose.yml`, run `docker compose up -d` and set Kinopeer's password. qBittorrent lets Kinopeer in without a password, and Kinopeer reads Prowlarr's key itself. The README's Install with Docker Compose says how, with the settings, updating and an example of HTTPS through a reverse proxy. ([#358](https://github.com/kinopeer/kinopeer/issues/358))
- Kinopeer can tell you in Telegram when a download finishes. Set up a bot of your own in Settings → Connections → Telegram: paste the token @BotFather gives you, send the bot /start from the chat the messages should go to, confirm the chat Kinopeer found, and send a test message. Then turn on Notify when finished when adding a release, on a torrent's page, or for every new download in Settings → Downloads: the message names the film or series and the release, and comes once. Kinopeer's server keeps the token and needs to reach api.telegram.org. ([#371](https://github.com/kinopeer/kinopeer/issues/371))
- Kinopeer asks for qBittorrent's and Prowlarr's addresses when its server has none, so it runs without setting them on the server: the connect screen asks for qBittorrent's address with its login, which can stay empty when qBittorrent lets Kinopeer in without one, and a new step after it asks for Prowlarr's address and API key, which you can skip. The server checks each address before keeping it, and an address set on the server wins. When a saved address stops answering or leads to a qBittorrent too old, the connect screen offers to change it, and Settings → Connections changes either address any time: qBittorrent's with its login, Prowlarr's with its key. This needs Kinopeer's own login: with it off, the addresses are set on the server, as on Umbrel, where nothing changes. ([#357](https://github.com/kinopeer/kinopeer/issues/357))
- Kinopeer has a password of its own for installs without a login in front of it: the first person to open it sets the password, or the server's `KINOPEER_PASSWORD` sets it, and each browser then signs in once and stays signed in for 30 days from its last visit. Until then the server shows nothing of qBittorrent, Prowlarr or your settings. Settings → Sign-in has Change password, which keeps this browser signed in and signs the others out (a password from `KINOPEER_PASSWORD` is changed on the server instead), and Sign out, for this browser. After five wrong passwords from one address Kinopeer waits a quarter of an hour, and longer each time after. On Umbrel nothing changes: Umbrel's own login stays in front, and the package turns this one off with `KINOPEER_AUTH=off`. ([#355](https://github.com/kinopeer/kinopeer/issues/355))
- Kinopeer's server answers only at the addresses it's meant to be reached at, so a website can't reach it by pointing its own name at Kinopeer's address (DNS rebinding). Its IP address, `localhost`, `.local` names such as `umbrel.local`, Tor and names of one label on the home network work as before, and on Umbrel every address does; behind a reverse proxy with a domain of your own, add the domain to `KINOPEER_ALLOWED_HOSTS`, as the page Kinopeer shows there says. ([#356](https://github.com/kinopeer/kinopeer/issues/356))
- Kinopeer says which qBittorrent it works with: 4.6.0 or later. An older qBittorrent gets a screen that names its version and asks to update it, in place of an app that would fail in odd ways. ([#359](https://github.com/kinopeer/kinopeer/issues/359))
- A title already in downloads says so on its card in Search, before and after a query, and in a title's recommendations or similar titles: a download icon with one torrent's progress or the count of several, as the title's own page counts them. It counts the torrents whose title Kinopeer knows already (sent from Kinopeer, matched by hand or guessed before). ([#460](https://github.com/kinopeer/kinopeer/issues/460))
- Adding a release you already have in qBittorrent no longer leads to Download and an error: once the release is fetched, the add sheet checks your downloads, then says "Already in downloads" and opens the torrent in place of Download. When qBittorrent refuses a torrent, the sheet says whether it's already there, rather than that it may be, unless it can't tell. ([#375](https://github.com/kinopeer/kinopeer/issues/375))
- The releases list marks the releases you already have in qBittorrent, by the info hash the indexer gives: in place of Add, "In downloads" opens the torrent. A release of the same title with another hash stays addable. ([#375](https://github.com/kinopeer/kinopeer/issues/375))

### Changed

- The app starts with only the texts of the language it shows, about 5 kB less to load before it appears in Russian and 8 kB in English; switching the language in Settings loads the other language's texts then, and says so when they can't be loaded. ([#492](https://github.com/kinopeer/kinopeer/issues/492))
- Opening the app asks Kinopeer's server for its settings once rather than twice, and Settings, opened as the app opens or a tab away, shows the connection to qBittorrent and the server's settings the app just got rather than asking again; opened later, or with Test, it checks anew. ([#382](https://github.com/kinopeer/kinopeer/issues/382))
- On a phone, moving from a title's page to its releases and back no longer asks TMDB again for the title's details and its recommendations: the app keeps what it showed for an hour. ([#384](https://github.com/kinopeer/kinopeer/issues/384))
- A torrent whose title TMDB couldn't find is remembered by Kinopeer's server, so no device looks it up again, where each browser used to ask again every day. ([#461](https://github.com/kinopeer/kinopeer/issues/461))
- On a phone, coming back to Downloads or a title's page no longer asks qBittorrent again when it answered less than 2 seconds ago: the next refresh comes on its usual beat, and Downloads' refresh ring starts part-filled, by how old what's on screen is. ([#385](https://github.com/kinopeer/kinopeer/issues/385))
- On a phone, the ring that shows Downloads' refresh sits right after the title rather than among the buttons on the right. ([#374](https://github.com/kinopeer/kinopeer/issues/374))
- Kinopeer no longer asks whether a title matched from the release name is right: the "Is it right?" card is gone from a torrent's page, panel and menu, and the menu's one item for the title, Fix match (Match title for a torrent with none), corrects it. When no title was found, the "No title found" card gives way to a small dot on the More button of the torrent's page and panel, with Match title highlighted in its menu. The title search it opens is headed Title match whether the torrent has a title or not (it was Change title or Pick title), and saving a pick says Match saved (it was Title changed). A torrent's page no longer moves down when either card used to arrive. ([#389](https://github.com/kinopeer/kinopeer/issues/389))

### Fixed

- On a computer, the last column of a title's releases is as wide as its buttons, so Add and In downloads no longer spill over the space before them toward the release's age; the release's name column is a little narrower for it. ([#471](https://github.com/kinopeer/kinopeer/issues/471))
- On qBittorrent 5.2 and later, when qBittorrent refuses a torrent, the add sheet says whether it's already in downloads and opens it, as with earlier versions, rather than that qBittorrent failed. ([#473](https://github.com/kinopeer/kinopeer/issues/473))
- On qBittorrent 5.2 and later, the add and Move files sheets show a subcategory without a folder of its own under its parent's folder, where qBittorrent puts it, rather than under the default folder; on qBittorrent 4.6 they show it under the default folder by its whole name, as 4.6 does. ([#472](https://github.com/kinopeer/kinopeer/issues/472))
- On a computer, a title's releases no longer move down as the search answers in narrower windows (about 1024–1100px, and 1160–1340px with the full sidebar): the sort now sits beside the "Releases" heading, so the row of filters stays one line. ([#400](https://github.com/kinopeer/kinopeer/issues/400))
- When a release search finds nothing and some indexers didn't answer, "No releases found" no longer moves down as the note naming them comes in: the note is now under it, below Try again. ([#401](https://github.com/kinopeer/kinopeer/issues/401))
- Downloads' poster grid no longer moves as the torrents' titles come in: a card keeps room for two lines of its title, so a row of short titles is a line taller than before. ([#403](https://github.com/kinopeer/kinopeer/issues/403))
- Screen readers and voice control name two controls by the words they show: Downloads' status button on a computer is All statuses, 9 (it was Status: All, 9), and each torrent under a title's "In downloads" reads its parts in the order it shows them, its speed and size included. ([#407](https://github.com/kinopeer/kinopeer/issues/407))
- Secondary text is easier to read on a selected torrent, on a phone and in the table on a computer: the year, the release name, the size and the time left are a shade lighter in the dark theme (darker in the light one). A skipped file on a torrent's page is dimmed by its name and its progress bar, and its progress and size are as readable as any other file's. ([#408](https://github.com/kinopeer/kinopeer/issues/408))
- In the light theme, the green of a completed torrent's status and progress, of a working connection and of a release's seeders count is a shade darker, so the Completed status is easier to read in the table and the torrent's panel on a computer. ([#432](https://github.com/kinopeer/kinopeer/issues/432))
- On a computer, the sidebar's qBittorrent card no longer grows up from the bottom of the sidebar when it first hears from qBittorrent: the speeds and the free space show `—` until then, and the alternative speed limits switch is there but can't be pressed yet. When qBittorrent can't tell the free space, the card says `—` rather than leaving the line out. ([#404](https://github.com/kinopeer/kinopeer/issues/404))
- Search's field no longer loses a key typed fast, and the caret stays where you edit the query or the year rather than jumping to the end. ([#386](https://github.com/kinopeer/kinopeer/issues/386))
- A title's page no longer moves down as its torrents in Downloads are found: "In downloads" is at the end of the page, under the recommendations, and the "In downloads" badge in the header, which now scrolls down to it on a tap, comes in above the title without moving it. On a computer the title sits level with the poster's top. ([#394](https://github.com/kinopeer/kinopeer/issues/394))
- The releases of a title no longer move down as the search answers: the row of filters is there from the start, with placeholders while the search runs, and when indexers didn't answer, the count of releases says so ("24 of 24 releases · 1 indexer didn't answer", a tap names them) instead of a note that came in above the list after it. ([#393](https://github.com/kinopeer/kinopeer/issues/393))
- A title's page no longer asks TMDB for the titles of torrents Kinopeer already knows (tagged when sent from Kinopeer, matched by hand or matched before) to find which of them are this title's: with hundreds of torrents and an empty cache it sent hundreds of requests, which could hit the shared TMDB key's limit and hold up the titles in Downloads. ([#381](https://github.com/kinopeer/kinopeer/issues/381))
- With reduced motion turned on, a torrent's page on a phone, and its panel on a computer, no longer jump up and back down for a moment as the torrent's details arrive. ([#387](https://github.com/kinopeer/kinopeer/issues/387))

## 1.0.0 - 2026-11-10

The first stable version, the one for the official Umbrel App Store. Downloads' torrents on a phone and the install card are spaced evenly under the header, the Downloads table's column names on a computer sit close under it in the installed app too, and a theater rip named with a space where its hyphen goes shows as CAM.

### Changed

- On a phone or a tablet, the torrents in Downloads' list sit as far from each other as the first one sits from the header, and the poster grid starts as close under the header. The install card, when it shows, sits as far from the torrents below it as from the header above it, on a computer too.

### Fixed

- On a computer, the Downloads table's column names sit as close under the header in the installed app and in browsers that can't install Kinopeer as anywhere else, rather than twice as far. If Kinopeer gets installed while the install card's Home Screen steps are open, the steps close along with the card. ([#349](https://github.com/kinopeer/kinopeer/issues/349))
- A theater rip named with a space where a hyphen usually goes, as some indexers' names reach Kinopeer (`HD CAM`, `CAM Rip`), shows as CAM rather than "Source not stated", and a broadcast capture named `MPEG 2 TS` no longer shows as one. ([#341](https://github.com/kinopeer/kinopeer/issues/341))

## 0.8.0 - 2026-11-09

Releases read better: more of the ways indexers name them are understood, theater rips show as their own source, and the filters can show releases whose name doesn't say. On a computer the releases table sorts by a click on a column's name, and Downloads can be reversed anywhere. Behind Umbrel's HTTPS, the installed app goes through Umbrel's sign-in again when it lapses, offers to open again when Umbrel renews its certificate, and says when it's Kinopeer itself that doesn't answer.

### Added

- On desktop, the releases table sorts by a click on the Size, Seeds or Age column's name, and the next click reverses the order, as the Downloads table does. Downloads gets a direction button beside its sort, on a phone too, so the list and the poster grid can be reversed anywhere. ([#329](https://github.com/kinopeer/kinopeer/issues/329))
- Theater rips (CAMRip, HDCAM, TS, TC) show as their own source, CAM («Экранка» in Russian), on the release and in the source filter, instead of "Source not stated". ([#331](https://github.com/kinopeer/kinopeer/issues/331))
- The release filters for resolution, source and audio offer Not stated when some release's name doesn't say, so releases the other values hide can be shown beside them. ([#316](https://github.com/kinopeer/kinopeer/issues/316))

### Changed

- Picking another sort for the releases shows it in its usual direction (most seeds, largest, newest) instead of keeping a reversed one, as in Downloads; the direction button reverses it. In desktop Downloads the sort button no longer shows the direction, which its new direction button does. On a phone, the releases' sort chip comes first, after Filters, and a tap reverses the sort before the next tap moves to the next one. ([#329](https://github.com/kinopeer/kinopeer/issues/329))
- Releases show their quality and voice-over badges, and match the release filters, for more of the ways indexers name them as Prowlarr passes them on: a single-voice voice-over written as VO, a full Blu-ray disc written as BR-DISK, two voice-over studios written in Latin letters, and English subtitles written as ESub or Subtitles. A torrent in a title's In downloads shows the episodes of a name like `S02E01-S02E05` (S02 E01–05, not S02 E01) or with the season and episode apart, `S02.E01-05` or `S02 E04` (not just S02). ([#317](https://github.com/kinopeer/kinopeer/issues/317))
- The same thing is worded the same way everywhere: when qBittorrent, Kinopeer, Prowlarr or TMDB doesn't answer, every screen says it "isn't answering"; the folder a torrent's files go to is called Folder; the free space reads "40 GB free"; the file picker's button that clears the choice says Deselect all; the speed limits sheet saves with Save, as the other sheets do; and the Downloads table's title column is called Name, as its sort is.

### Fixed

- A series release whose name gives an episode range within one season, such as `S01E01-10`, shows that season (S01) rather than a range of seasons (S01–S10). Prowlarr writes the episodes of many Russian indexers' series releases this way. ([#330](https://github.com/kinopeer/kinopeer/issues/330))
- On a phone, pressing Select in Downloads no longer swaps the header's rows: the selection's count, Select all and Cancel take the title's place on top, and the speeds and free space hide until the selection ends, as on desktop. ([#324](https://github.com/kinopeer/kinopeer/issues/324))
- Kinopeer's server stops waiting for qBittorrent, Prowlarr or TMDB as soon as the app has stopped waiting for its answer (a screen left, a search replaced by the next one, the app closed while a key or a login was being checked), and gives TMDB 15 seconds to start answering, so a service that hangs no longer holds the server's connections for minutes. ([#321](https://github.com/kinopeer/kinopeer/issues/321))
- Kinopeer's server passes on to TMDB only the calls under TMDB's API and image paths: a request whose path could lead out of them, with dots, a backslash or an encoded slash, is refused rather than sent with the TMDB key. ([#305](https://github.com/kinopeer/kinopeer/issues/305))
- Over Umbrel's HTTPS, where the browser accepted Umbrel's certificate through its warning, Kinopeer installed as an app no longer gets stuck when Umbrel renews the certificate each month: where nothing answers for Kinopeer while the device is online, **Open again** beside Retry loads it from the network, so the browser can ask to accept the new certificate. When Kinopeer or qBittorrent doesn't answer at all, the connect screen says so in place of the login form. ([#311](https://github.com/kinopeer/kinopeer/issues/311))
- On Umbrel over HTTPS, Kinopeer installed as an app no longer says qBittorrent is unreachable once Umbrel's sign-in for it lapses, which it does a week after the app last loaded through it: Kinopeer loads the screen it's on through Umbrel's sign-in, which asks for the Umbrel password if Umbrel's own session is gone too, and comes back to it. The same happens over plain HTTP when the app is resumed from the background. ([#303](https://github.com/kinopeer/kinopeer/issues/303))
- On an iPhone or iPad, Add to Home Screen over Umbrel's HTTPS shows Kinopeer's icon rather than a generic tile. ([#304](https://github.com/kinopeer/kinopeer/issues/304))
- When it's Kinopeer itself that doesn't answer (the network, Umbrel's sign-in, or the app stopped on Umbrel), Kinopeer says so instead of calling qBittorrent unreachable, on the connect screen, in Downloads, on a torrent's page, in the sidebar, in Settings and when adding a release. ([#303](https://github.com/kinopeer/kinopeer/issues/303))

## 0.7.2 - 2026-11-07

A security release before Kinopeer's code goes public: its server passes on to qBittorrent only Kinopeer's own requests, and the browser runs only Kinopeer's own code.

### Changed

- Kinopeer is free software under the GNU General Public License, version 3 or later.

### Fixed

- Kinopeer runs only its own code: a script slipped into a page, or a link to one, is blocked by the browser.
- Kinopeer can't be shown inside another site's frame, and its server keeps qBittorrent's answers out of every cache on the way.
- Kinopeer's server passes requests on to qBittorrent only from Kinopeer itself and only for what Kinopeer does with torrents, so a page on another site can no longer make your browser change your torrents or qBittorrent's settings through Kinopeer. ([#270](https://github.com/kinopeer/kinopeer/issues/270))
- The indexer's name on a release links to the release's page only when the indexer gives a web address (http or https), so a crafted address from an indexer can't run code in Kinopeer when clicked. ([#292](https://github.com/kinopeer/kinopeer/issues/292))

## 0.7.1 - 2026-11-06

Kinoseed is now Kinopeer, with a new icon. On Umbrel it's a new app in the Homelab store, beside Kinoseed until you move over. On a computer, Downloads keeps its whole header at the top again.

### Changed

- Kinoseed is now Kinopeer: another app called Kinoseed appeared in 2026. On Umbrel, Kinopeer is a new app in the Homelab store: install it, and Kinoseed's settings and title matches can be moved over (`settings.json` and `matches.json` in the app's data folder). Theme, language, sort and filters are chosen again, once per browser. Kinoseed keeps working until it's removed, with TMDB only through a key of your own (Settings → Connections → Use your own TMDB key).
- A new icon: a film frame with a download arrow, in place of the seed with a sprout and a Play button, since Kinopeer finds and downloads films and doesn't play them.
- Desktop Downloads: the whole header stays at the top again, as before 0.7.0, with the name filter and the select button beside the title. The name filter still stays while selecting. Search keeps its title scrolling away.

## 0.7.0 - 2026-11-05

TMDB works without a key of your own, through Kinoseed's. Downloads sort by status and, on a computer, by a click on a column's name; a torrent's own speed limits show in the list; the torrent page changes the category and the download order and sets a folder's priority at once. Search loads more results page by page, each tab comes back where it was left, and the titles scroll away to leave more room for the list. A long list of torrents stays responsive on a phone.

### Added

- TMDB works without a key of your own: search, posters and title pages use Kinoseed's key, so the first launch no longer asks for one. Settings → Connections says when Kinoseed's key is used and lets you enter your own, which then goes to TMDB directly. The key's sheet offers to go back to Kinoseed's key, which forgets yours.
- Downloads: a torrent with a speed limit of its own shows a small gauge, with an arrow for the download limit, the upload limit or both: next to its speed in the list and the table, and next to its status in the poster grid. The More menu shows the limits under Speed limits. ([#216](https://github.com/kinopeer/kinopeer/issues/216))
- Desktop Downloads: a click on a column's name in the table sorts by it, and a second click reverses the order. The sort button shows which way the list is sorted, and the direction is remembered with the sort. ([#217](https://github.com/kinopeer/kinopeer/issues/217))
- Downloads: sort by status, with what needs attention first: errors, then downloading, checking, queued, paused, seeding and completed torrents. On a computer a click on the Status column's name sorts by it, and a second click reverses the order. ([#234](https://github.com/kinopeer/kinopeer/issues/234))
- Torrent details: a folder in the file list has a priority too, which sets Skip, Normal or High for every file under it at once and shows Mixed while they differ. ([#215](https://github.com/kinopeer/kinopeer/issues/215))
- Torrent details: a Download section, always open under Pause and Delete, changes the category and, until the torrent is complete, switches sequential download and first and last pieces first. The Category sheet shows the folder each category would move the files to and says what changing it does: qBittorrent moves the files of a torrent under automatic management, or switches it to manual mode if its settings say so. The category moved there from Details. ([#213](https://github.com/kinopeer/kinopeer/issues/213))
- Search: Show more under the results loads the next page of them, and Back from a title brings back every page loaded, at the same scroll position. The count above the results is now TMDB's estimate for the whole search, not the number on the first page. The Movies and Series tabs search for their type instead of filtering what's loaded. ([#219](https://github.com/kinopeer/kinopeer/issues/219))
- Downloads, Search and Settings each come back where they were left when you switch tabs, and Search with its last query and the results it had loaded. Pressing the tab you're on scrolls to the top; on a torrent's page on a phone, the Downloads tab goes back to the list where it was first. Any other screen opens at the top, rather than wherever the last one was scrolled to. ([#211](https://github.com/kinopeer/kinopeer/issues/211))

### Changed

- Torrent details: Files is a section that opens and closes like Details, closed at first, with the number of files next to its title once it has been opened. The file list isn't updated while it's closed. ([#214](https://github.com/kinopeer/kinopeer/issues/214))
- Downloads with hundreds of torrents: an update of qBittorrent's state redraws only the torrents that changed, not every row, so the list stays responsive on a phone. ([#220](https://github.com/kinopeer/kinopeer/issues/220))
- Search on a phone: the title scrolls away with the page, as in Downloads, and only the search field and the filters stay at the top, so more results fit on the screen. ([#212](https://github.com/kinopeer/kinopeer/issues/212))
- Desktop Search and Downloads: the title scrolls away with the page, as on a phone, and only what's acted on stays at the top: the search field and the filters in Search; in Downloads one row with the name filter, the status, the type, the sort, the view and the select button, with the table's column names right under it. In Downloads the totals and the no-connection banner scroll away with the title, the name filter stays while selecting, and where the row is narrow the sort button shows only its icon. ([#242](https://github.com/kinopeer/kinopeer/issues/242))
- Downloads on a phone and the desktop sidebar: a small ring fills until the next update of qBittorrent's state and pulses while waiting for its answer, so it's clear the app is up to date; it's red while qBittorrent doesn't answer, and says when the data was last updated on hover and to screen readers. In the sidebar it takes the place of the connection dot. Its animation doesn't redraw the page, so it doesn't keep a phone busy between updates with a long list. ([#218](https://github.com/kinopeer/kinopeer/issues/218), [#220](https://github.com/kinopeer/kinopeer/issues/220))
- Desktop Downloads: scrolling the poster grid with hundreds of torrents takes far less of the computer's work, since a card's Pause/Resume button blurs the poster behind it only while it shows. ([#220](https://github.com/kinopeer/kinopeer/issues/220))
- Settings: the Connections cards say only whether each service is connected, and Prowlarr's warns when it has no indexers, since search finds nothing then. The qBittorrent and Prowlarr versions and the number of indexers are in About now, next to Kinoseed's version, for a bug report; qBittorrent's API version is gone, and its version is written without a "v" (5.3.0), like the others, in About and in the desktop sidebar. On desktop About spans the width, its two cards side by side. ([#221](https://github.com/kinopeer/kinopeer/issues/221))

### Fixed

- Downloads with hundreds of torrents, on the first visit or after Settings → Clear cache: each torrent's title is looked up in TMDB once, about a third of the requests it took before, and the list redraws a few times a second while the titles come in rather than once per title, so a phone stays responsive meanwhile. A title TMDB doesn't give for now is asked again after a while, and when TMDB asks to slow down, Kinoseed waits as long as it asks. ([#239](https://github.com/kinopeer/kinopeer/issues/239))
- An update of qBittorrent's state that gets no answer gives up after 10 seconds and shows the "No connection to qBittorrent" banner, instead of leaving older and older data on screen without a word and stopping the updates. One still waiting when the device comes back online or the app comes back to the foreground is sent again at once. ([#218](https://github.com/kinopeer/kinopeer/issues/218))
- Pause and resume: the torrent's new status shows as soon as qBittorrent takes it and stays, instead of showing only after the next update, up to a few seconds later. ([#209](https://github.com/kinopeer/kinopeer/issues/209))
- The app on the Home Screen or a tab left open moves to a new version after an update when it comes back to the foreground, with a toast that says so, instead of staying on the old one until it's closed completely. ([#210](https://github.com/kinopeer/kinopeer/issues/210))

## 0.6.1 - 2026-11-02

Fixes: sheets on a phone stay above the keyboard and keep the page behind them still in Safari on iOS, an action on a torrent can't go out twice from different places and says when it fails, and toasts stack instead of hiding each other.

### Fixed

- Add to downloads, Move files: a category's relative path with a backslash in a folder's name no longer shows as two folders when qBittorrent runs on Linux or macOS. ([#147](https://github.com/kinopeer/kinopeer/issues/147))
- Downloads on a phone: the list no longer shows through above the pinned filters, behind the clock and the battery. ([#197](https://github.com/kinopeer/kinopeer/issues/197))
- Desktop: Move files or Speed limits opened in a torrent's drawer while a move or save sent from Downloads is still on its way shows it busy, with what's being sent, instead of letting it be sent twice; then it closes, or says why it failed, in the drawer.
- Pause and resume: one on its way for a torrent shows busy in every place that pauses or resumes it (a row's button, the More menu, the torrent's details or drawer, the selection's bar), instead of letting it be sent twice. ([#182](https://github.com/kinopeer/kinopeer/issues/182))
- Reannounce and force recheck: one on its way for a torrent shows busy in its More menu and recheck confirmation, on any screen, instead of letting it be sent twice after the menu or the confirmation was closed and opened again; a failure then is said in a toast instead of nowhere. ([#184](https://github.com/kinopeer/kinopeer/issues/184))
- Delete: one on its way for a torrent shows busy in every delete confirmation for it (a row's, the selection's, the torrent's details or drawer), instead of letting it be sent twice after the confirmation was closed and opened again; a failure then is said in a toast instead of nowhere. Once qBittorrent took it, the torrents are gone from Downloads right away instead of after the next update. On a phone, a delete that finishes after you left the torrent's page no longer takes you to Downloads. ([#186](https://github.com/kinopeer/kinopeer/issues/186))
- Change title and "Yes, right": a title save on its way for a torrent shows busy in Change title opened again and in every "Yes, right" for it (the More menu, the torrent's details or drawer), instead of letting another one be sent; a failure after the sheet or menu was closed is said in a toast instead of nowhere. While a torrent is being deleted, its menu and details no longer let anything else be sent for it. ([#188](https://github.com/kinopeer/kinopeer/issues/188))
- File priorities: a change on its way for a file shows what's being sent and can't be sent again, also after leaving the torrent's page and coming back, instead of letting a second change race it; the list no longer shows the old priority again when an update sent before qBittorrent answered comes in; a failure after leaving the page is said in a toast instead of nowhere. ([#192](https://github.com/kinopeer/kinopeer/issues/192))
- Toasts no longer hide each other: up to three show at once, stacked, each for its own 4 seconds. A toast from the page behind an open sheet, dialog or torrent drawer now shows on top of it instead of behind its backdrop, so a move or a speed limits save that failed after its sheet was closed is no longer missed on desktop.
- Phone: the on-screen keyboard no longer covers a sheet's fields (Speed limits, Move files, Change title), as it did in Safari on iOS: the sheet moves up with the keyboard and fits in what it leaves visible, and Save in Speed limits stays pinned at its bottom, as Move does in Move files.
- Move files: opened again while a move is still being sent, the sheet shows the folder being sent, not the torrent's current one, so trying again after a failure sends that folder.
- Move files, Speed limits: the fields can't be changed while a move or save is being sent; what was typed then was lost when the sheet closed.
- Downloads, torrent details: after an action (pause, speed limits, moving files and others) Kinoseed asks qBittorrent for an update again even when it was already asking for one, instead of waiting up to 2 seconds for the next.
- A torrent's menu, its delete and recheck confirmations and Change title close when the torrent is deleted and added again between two updates, as the Speed limits and Move files sheets do, instead of staying open for the new one. Confirming a delete then could delete the torrent added again.
- Phone: the title page's Find releases bar sits right on the tab bar; the page no longer shows through a thin strip between them as it scrolls. ([#194](https://github.com/kinopeer/kinopeer/issues/194))
- Phone: with the keyboard open, swiping a sheet or moving between its fields no longer scrolls the page behind it in Safari on iOS, so the sheet doesn't jerk either; the sheet also keeps a small gap above the keyboard.
- Adding a release: opening the sheet no longer asks qBittorrent for the whole list of torrents, twice over, just for the free space. The free space and the warning about it now stay current while the sheet is open.
- Phone: tapping a field in a sheet (Move files, Speed limits and others) with the list scrolled down no longer makes the filters disappear behind it, cuts its dimmed backdrop short or brings back a collapsed toolbar in Safari on iOS. ([#175](https://github.com/kinopeer/kinopeer/issues/175))
- Phone: the first tap on a field in a sheet no longer makes the page and the sheet jump for a moment. ([#203](https://github.com/kinopeer/kinopeer/issues/203))

## 0.6.0 - 2026-10-29

More control over torrents and an easier way to find what to download: per-torrent speed limits, moving files, reannounce and recheck, and the alternative speed limits switch; Search rows of what's likely on torrents already, a year filter and recommendations on the title page; releases that remember your filters and name the indexers that failed. Sheets on a phone close with a swipe down, and a long list of fixes.

### Added

- Releases: the filters and the sort are remembered in the browser, so the next title's releases start with the resolution, audio, source and seeds you usually pick (the indexer starts unpicked each time). A remembered filter a title's releases don't meet is skipped for that title instead of hiding everything, and named above the list with Forget. Clear all forgets the filters.
- Downloads: speed limits per torrent. "Speed limits" in a torrent's More menu sets its download and upload limits in MB/s (an empty field removes a limit), and the torrent's details list the limits that are set.
- Downloads: "Move files…" in a torrent's More menu moves its files to another folder through qBittorrent, with the folders qBittorrent already knows one tap away.
- Settings → About: links to suggest an idea, report a bug (with the version filled in) and the source code on GitHub, and TMDB's logo with the notice that Kinoseed uses the TMDB API but isn't endorsed or certified by TMDB, as TMDB's terms ask.
- Settings: the interface language has a System option, like the theme: Kinoseed follows the browser's languages (Russian or English, else English) and switches when they change. It's on for new browsers, and for existing ones whose saved language is the browser's own; a different language picked before stays.
- Title page: a row of posters at the end of the page with what to watch next, TMDB's recommendations for the movie or series, or similar titles when TMDB has no recommendations. Each poster opens its title page.
- Adding a release: a warning when the selected files are larger than the free space on qBittorrent's disk, with how much is missing. The release can still be added.
- Downloads: a turtle button switches qBittorrent's alternative speed limits on and off, and is highlighted while they apply. On a phone it's in the Downloads title row; on desktop in the sidebar's qBittorrent card (an icon in the narrow sidebar).
- Downloads and the torrent screen: "Reannounce" and "Force recheck" in a torrent's More menu. Reannounce asks the trackers for peers right away; force recheck, after a confirmation, has qBittorrent check the downloaded data again and download any broken pieces.
- Settings: the Prowlarr API key can be entered on the Prowlarr connection (the key button). Kinoseed checks it with Prowlarr, keeps it on its server, and uses it instead of the key it reads from Prowlarr's own files, for when that key can't be read. "Use the server's key" in the same sheet goes back to reading it from Prowlarr.
- Search: a year field beside Movies and Series, shown while searching, finds only titles that came out that year (for a series, the year it started), so a remake or an old film with a popular namesake is easy to find. The year stays in the address with the query, so Back from a title keeps it.
- Adding a release: "First and last pieces first" next to "Sequential download", in the add sheet's options and as a download default in Settings, which fetches the start and end of each file early; together with sequential download, a player can open a file before it's fully downloaded.
- Releases: the indexer's name on a release (the card on a phone, the table on desktop and the add sheet) links to the release's page on the tracker, in a new tab, for what Kinoseed doesn't show.
- Releases: when indexers fail during a search (blocked, timed out, or put on hold by Prowlarr after failures), a quiet note above the results names them, so missing releases aren't a mystery.

### Changed

- Search: before a search the rows show what's likely on torrents already: "New on digital" (movies out on digital or disc in the last two months), "New episodes" (series with an episode in the last two weeks) and "Best of the year" (the best rated movies out on digital or disc in the last year). Before, they showed TMDB's trending and popular titles, often still in cinemas and not on torrents yet. A row TMDB has nothing for, or that fails to load, is hidden; when the type picked has no rows left, Search says so (or shows the error) with Try again.
- Desktop: on the title page the poster stays at the top of the hero, by the title, however long the overview is, and an overview longer than five lines is cut with "Show more" that opens the rest in place, the blurred background staying put. Before, a long overview left the poster at the bottom with empty space above it.
- Downloads: the filters, the sort and the view stay at the top while the list scrolls (on a phone the title and the totals scroll away; on desktop the whole header stays, with the table's column names under it), and so do the count, "Select all" and "Cancel" while selecting.
- Downloads: while selecting, the count stands on the left, where the title was, and "Select all" and "Cancel" sit together on the right, where the Select button is, so the pointer is already there.

### Fixed

- Desktop: clicking a disabled item in a menu, such as Reannounce on a paused torrent, no longer closes the menu in a torrent's drawer, and the arrow keys keep working in it afterwards. ([#159](https://github.com/kinopeer/kinopeer/issues/159))
- Settings: when qBittorrent was unreachable as Settings opened, Test on its card now also loads the categories, so the Movies and Series category selects work without reopening Settings. ([#132](https://github.com/kinopeer/kinopeer/issues/132))
- Preferences changed in one tab are no longer undone by a change in another tab open since before: each tab reads them again when another saves them. ([#154](https://github.com/kinopeer/kinopeer/issues/154))
- Adding a release: the save path field no longer zooms the page in on an iPhone, and the folder shown under the options is the one qBittorrent will use: a category's folder only when qBittorrent puts new torrents there (automatic management, or category paths in manual mode), placed as qBittorrent places it.
- Desktop: "Find releases" on a title page no longer reloads the whole page: the hero, an opened overview and the rest stay as they were, and the page scrolls smoothly down to the releases. ([#138](https://github.com/kinopeer/kinopeer/issues/138))
- When qBittorrent can't tell its free space (it reports 0), Downloads, the sidebar and the add sheet's files row no longer say "0 B free", and the file picker no longer says "Not enough free space". ([#137](https://github.com/kinopeer/kinopeer/issues/137))
- Phone: a sheet (sort and filters, adding a release, a torrent's actions…) closes when dragged down by its grabber or title, as the grabber suggests, and the screen behind it no longer scrolls under the finger. ([#114](https://github.com/kinopeer/kinopeer/issues/114))
- Phone: a sheet also follows a drag that starts while it is still sliding up. ([#150](https://github.com/kinopeer/kinopeer/issues/150))
- In a narrow window, a sheet follows a mouse drag that starts on the poster at its top, instead of springing back. ([#150](https://github.com/kinopeer/kinopeer/issues/150))
- Desktop: a release name no longer looks clickable on hover (a click did nothing when the name fit in two lines); the whole name is a tooltip on hover instead. On a phone a tap still shows the whole name.
- Desktop: Escape in the delete confirmation or the title search opened from a torrent's details closes only that, not the details too. ([#107](https://github.com/kinopeer/kinopeer/issues/107))
- Desktop: a link to a title's releases (or a reload of their address) opens the title page at the releases, instead of at the top with the hero. ([#72](https://github.com/kinopeer/kinopeer/issues/72))
- Releases: a resolution written in the name wins over a UHD or 4K marker, so "UHD BDRip 1080p" shows as 1080p, not 2160p. HDRip is a source of its own, with its own filter, instead of showing as BDRip.
- Search: going back from a title brings the results back at the same scroll position. Before, the list started from the top, because the results load again after the browser has already restored the scroll.
- Settings: Test on a connection checks only that service, and saving a new TMDB key checks only TMDB. Before, every connection was checked again. ([#113](https://github.com/kinopeer/kinopeer/issues/113))
- Settings: switching the language while a connection is being checked no longer leaves it on "Testing…" when the earlier check answers last. ([#139](https://github.com/kinopeer/kinopeer/issues/139))
- Search: typing and then clearing the field while the rows load no longer shows only the rows that had loaded, as if loading were done. ([#139](https://github.com/kinopeer/kinopeer/issues/139))

## 0.4.2 - 2026-10-26

Polish: spacing, corner radii and text sizes follow the design system across the app, the theme follows the system on every screen, and download cards on a phone lay out their speed and time left on a row of their own.

### Changed

- Spacing and corner radii across the app follow the design system's scale (a 4px grid, six radii), so like things sit alike. Most gaps and paddings grew by a pixel or two; buttons, inputs, chips and cards are a little rounder.
- Text sizes follow the design system's type roles, so text of the same kind reads the same everywhere. Small meta text (release names, sizes, speeds, percentages) is a pixel larger; badges and the tab bar's labels half a pixel smaller; the title's name on a wide screen and the torrent's big percentage are a step smaller.

### Fixed

- With the theme set to follow the system, Kinoseed switches between light and dark as soon as the system does, on every screen. Before, an open page kept its theme until it was reloaded, unless Settings was open.
- Download cards on a phone: a download's speed and time left have their own row under the status and the "done / total" size, which no longer wraps onto a line of its own. The progress bar and these rows now use the card's full width, under the More button.

## 0.4.1 - 2026-10-25

A fix for adding releases over plain HTTP.

### Fixed

- Adding a `.torrent` over plain HTTP, Kinoseed's usual address on a home network: the file is read again, so picking files works there too. Browsers have no Web Crypto outside HTTPS, so the torrent's hash is now computed by Kinoseed itself when it has to.

## 0.4.0 - 2026-10-25

Desktop: on a computer Kinoseed uses the whole window, with a sidebar, Downloads as a table or a poster grid, torrent details in a side drawer and a title's releases on its page.

### Added

- On a computer (a window 1024px wide or more), a sidebar on the left replaces the tab bar: Downloads, Search and Settings with labels, or icons only in a narrower window. Screens use the rest of the window.
- Downloads on a computer: a poster grid by default, or a table with columns for progress, status, speed, time left and size. The queue position column shows only when a torrent in the list has one. Pause or resume right from a row or a poster, filter by name and type from the header, and filter by status, sort or open a torrent's actions from menus.
- Torrent details on a computer open in a drawer over the page you opened them from, Downloads or a title's page, instead of a page of their own.
- The sidebar counts the torrents downloading and shows qBittorrent's version, speeds and free space. In a narrower window, where it shows icons only, the count is a badge on Downloads and the speeds and free space are stacked at the bottom.
- On a computer, the title page has a wide header with the poster, and its releases appear right under it after you press Find releases: filters in drop-downs over a table of releases, which stay at the top while you scroll. Opening a title no longer waits for anything from Prowlarr.
- Search and Settings on a computer: search fills the window with larger posters and a wider results grid; settings show the connections side by side and the other sections in two columns. The first-launch steps show their form in a centered card.
- On a computer, sheets open as windows in the middle of the screen: adding a release, picking its files, changing a title, deleting torrents and the rest.

## 0.3.0 - 2026-10-25

Managing downloads: sort the list, show only movies or series, and pause, resume or delete several torrents at once.

### Added

- Downloads: sort by priority (queue order), date added, name, progress, size, speed or time left. The browser remembers the choice.
- Downloads: show only movies or only series, picked in the same sheet as the sort. Torrents without a matched title count as series when their name has season markers.
- Downloads: select several torrents (Select in the header, in the list or the poster grid) and pause, resume or delete them at once.

## 0.2.0 - 2026-10-24

The title as the center: torrents are matched to their movie or series on the Kinoseed server, and the title page shows what's downloading.

### Added

- Title page: an "In downloads" block with a card for each of the title's torrents (season and episodes, resolution, progress, status), each opening its torrent screen, and a badge in the header. The torrent menu links back with "Movie page" or "Series page".
- Change a torrent's title: search TMDB from the row menu or the torrent screen's More button and pick the right movie or series. A title guessed from the release name asks whether it's right; "Yes, right" keeps it. The choice is saved on the Kinoseed server and shows on every device.
- Downloads: a poster grid as a second view next to the list, with status and progress over each poster. The browser remembers the choice.

### Changed

- Titles guessed from release names are saved on the Kinoseed server, so every device shows the same title and poster and each torrent is guessed once. Clear cache in Settings has them guessed again.
- Download defaults in Settings (categories, start paused, sequential) are saved on the Kinoseed server and are the same on every device. Defaults already set in a browser are taken over the first time it opens the new version.
- The saved title of a deleted torrent is forgotten: right away when it is deleted from Kinoseed, or after a week when it is deleted in qBittorrent itself.
- On a computer or tablet, every screen, Search included, sits in the same centered column, and the tab bar's tabs stay over it instead of spreading across the window.

## 0.1.0 - 2026-10-23

The first release, for private testing on an Umbrel home server.

### Added

- Downloads: live list of qBittorrent torrents with TMDB titles and posters, status, progress, speeds and ETA; pause, resume and delete.
- Torrent details: files as a folder tree with priorities, speeds, seeds and peers, ratio, trackers and save path.
- Search: movies and series from TMDB, title pages with overview, rating and seasons.
- Releases: search through Prowlarr, quality filters (resolution, source, HDR, voice-over, seasons) and sorting; adding a release to qBittorrent with category, save path and file selection.
- Settings: connection checks, download defaults, theme, language, TMDB language, cache reset.
- Offline and error states: last known state under an offline banner, crash screen with Reload.
- Installable PWA with an app shell that works offline.
- Production server and Docker image (`linux/amd64`, `linux/arm64`).
- The TMDB key and the qBittorrent login are entered in the app and kept on the server; Prowlarr's API key can be read from its `config.xml`.
