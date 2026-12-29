# Privacy policy

What Kinopeer sends its maintainers, why, and what you can do about it. Kinopeer sends it from version 1.4.0; earlier releases send none.

## Who is responsible

**The Kinopeer maintainers** decide on this data and are its controller. Write to them at **privacy@kinopeer.com** about anything in this policy. The maintainers are established outside the EU.

The person who runs Kinopeer doesn't receive this data and isn't its controller.

## What is sent

Two kinds of telemetry, each with a switch of its own in Settings → Privacy:

- **Error reports:** errors with their stack traces, the pages and requests just before them (which screen or call, not what was searched or opened), the browser and system they happened in, the path of a request through Kinopeer to qBittorrent, Prowlarr and TMDB, and how long screens and requests take, for a tenth of the screens opened, with how quickly those screens drew and answered taps (Web Vitals), how long the first list of torrents and a release search took, with how many indexers returned results or failed (counts, not names), and the server's memory and start time on its side, each request named only by the route it called, such as `GET /tmdb/movie/:id`. They go to [Sentry](https://sentry.io). Settings → Privacy → See the data sent shows an example, cleaned exactly as a real one is before it goes.
- **Usage statistics:** a daily heartbeat with the versions of Kinopeer, qBittorrent and Prowlarr and how it's installed and set up (its settings as choices and yes or no, counts as ranges, such as how many of Prowlarr's indexers need FlareSolverr and how many of those don't have its tag, never which), and which features are used, such as which screens are opened. They go to [PostHog](https://posthog.com). Every field they may carry, and the values it may take, is listed at the end of this policy: [Every field usage statistics may send](#every-field-usage-statistics-may-send). Settings → Privacy → See the data sent shows the latest of them exactly as they went out, before [the country is added](#from-where-and-through-what).

Each carries a random **install ID**, kept on your Kinopeer server (as qBittorrent's Alternative WebUI, in your qBittorrent), never stored in the browser. Where it can't be kept, error reports go without one, and usage statistics with a random ID for that visit or the server's run, kept nowhere, which ties together only what's sent in it. Settings → Privacy → See the data sent shows the install ID, where one is kept, so you can name it when asking for your data, and Reset install ID there replaces it, so what's sent afterwards can't be tied to what was sent before.

**Never sent:** titles, TMDB ids, searches, release names, torrent hashes, indexer or tracker names, qBittorrent's and Prowlarr's addresses, file paths, keys or IP addresses.

## From where, and through what

Telemetry is sent by Kinopeer's server and by the page in your browser, and always goes through Kinopeer's own relay, which passes on no browser's IP address:

- **With Kinopeer's server**, the relay is that server, so Sentry and PostHog are called from your server's public IP address. PostHog adds the country of that address to usage statistics.
- **As qBittorrent's Alternative WebUI**, the relay is a Cloudflare Worker run by the maintainers. It sees your browser's IP address, and adds the country Cloudflare knows it by to usage statistics, never the address itself. The Worker keeps no logs or traces; Cloudflare's metrics for it keep counts, errors and response times for three months, without any request's address or path, and Cloudflare's analytics for its domain keep each request's IP address, country, path (Sentry's or PostHog's, nothing more), answer and `User-Agent` for 31 days. Only the maintainers can read them.

Sentry and PostHog keep no IP address and no location finer than the country.

## When

Nothing is sent, or kept to send later, until Kinopeer has told you about it once: a line on the first screens you see when setting it up, or a window over Downloads, shown until you close it. An install whose interface is never opened sends nothing, and neither does a Kinopeer you build from its source yourself.

## How long it's kept

- Error reports: 30 days, at Sentry.
- Usage statistics: a year, at PostHog.
- What Cloudflare keeps for the Alternative WebUI's relay: as above.

## Why, and on what basis

So the maintainers know how many installs there are, how they're set up and used, which errors they hit and how fast the app is, to fix and develop a free app.

The legal basis is the maintainers' **legitimate interests** (GDPR Article 6(1)(f)) in exactly that. They are balanced against yours by what is never sent, by the random install ID and its reset, and by switches that stop sending at once. Both switches are on by default, so that the statistics represent more than the few who would turn them on, and turning them off takes a switch in Settings → Privacy.

Sending it isn't required by law or contract, and Kinopeer works the same with both switches off. No decision about you is made automatically from this data.

## Turning it off

- In **Settings → Privacy**, turn off **Error reports**, **Usage statistics** or both. Each takes effect at once.
- In an automated install of Kinopeer's server, `KINOPEER_ERROR_REPORTS=off` and `KINOPEER_USAGE_STATISTICS=off` turn them off for good (with Docker Compose, in `.env`; in Unraid's template, under its advanced fields), and Settings shows them as set on the server.

## Your rights

**You can object** to this processing at any time: the switches above are the quickest way, and writing to privacy@kinopeer.com works too.

You can also ask the maintainers for **access** to the data sent under your install ID, for its **rectification** or **erasure**, or to **restrict** its processing. Write to privacy@kinopeer.com with the install ID Settings → Privacy → See the data sent shows (where none is kept, each `distinct_id` of the usage statistics shown there, as each reaches only what was sent in its own visit or run).

You can **complain to a supervisory authority**, in particular in the EU country where you live or work.

## Who processes it for the maintainers

- **Sentry** stores error reports in its EU data region in Frankfurt. The maintainers' account data, the organization's settings and usage data stay in the US; transfers there rest on the EU-U.S. Data Privacy Framework, with the Standard Contractual Clauses as the fallback.
- **PostHog** stores usage statistics in PostHog Cloud EU, in Frankfurt. Some of it may be processed outside the EU, under PostHog's data processing agreement: by its support staff, in traffic routed through Cloudflare, and by the third-party AI providers its AI features use (Anthropic, OpenAI, Alphabet and Microsoft's Azure), which the maintainers have turned on.
- **Cloudflare** runs the Alternative WebUI's relay. A request is handled by the Cloudflare data center that receives it, which may be outside the EU; Cloudflare's data processing terms include the EU Standard Contractual Clauses and the Data Privacy Framework.

## The update check

This isn't telemetry: nothing of it reaches the maintainers. Where Kinopeer's server runs as the image on its own or with Docker Compose, it asks [GitHub](https://github.com)'s API once a day for Kinopeer's latest release, to say in Settings when a new version is out. GitHub sees your server's IP address and that a Kinopeer asks (its `User-Agent`, without the version), as when Docker pulls Kinopeer's image from GitHub; nothing else is sent, and the answer is compared with the running version on your server. What GitHub keeps is told in [GitHub's privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement). Turn it off in **Settings → Privacy → Check for new versions**, or for good with `KINOPEER_UPDATE_CHECK=off`. As qBittorrent's Alternative WebUI, the page in your browser asks instead, once a day for the install (a check that failed is tried again by the next page opened): GitHub then sees your browser's IP address, the address you open qBittorrent at (the `Origin` browsers send with such a request) and what your browser tells any site it asks (its `User-Agent`, its language and, in Chromium-based browsers, its name, version and system as client hints), and what it found, with when, is kept in qBittorrent; the same switch turns it off. Umbrel and Unraid make no such check, nor does TrueNAS once its apps catalog's entry tells Kinopeer it runs there; until then a TrueNAS install checks as the image on its own does.

## Kinopeer's TMDB proxy

This policy is about telemetry. Without a TMDB key of your own, Kinopeer's calls to TMDB go through the maintainers' TMDB proxy on Cloudflare, which sees your server's IP address (the browser's, as the Alternative WebUI). The proxy adds Kinopeer's key and also sees what you search for.

- The proxy keeps no logs or traces of its requests.
- Cloudflare's metrics for it keep counts, errors and response times for three months, without any request's address, path or search.
- Cloudflare's analytics for its domain keep each request's IP address, country, path (a title's number when one is looked up, not a search's words), answer and `User-Agent` for 31 days.

Only Kinopeer's maintainers can read either. With your own key in Settings, the calls go to TMDB directly.

Kinopeer's server names its version in each of its calls to TMDB, the proxy and TMDB's image server (`User-Agent: Kinopeer/1.4.0`, say), and nothing about your install; the Alternative WebUI's calls carry the browser's own. Counted by it, the proxy's requests tell Kinopeer's maintainers when no one runs an old version any more and the paths only it calls can go.

## Other services Kinopeer talks to

None of this reaches the maintainers. Besides your qBittorrent and Prowlarr, and GitHub for [the update check](#the-update-check), Kinopeer talks to:

- **TMDB's API**, for titles and search, once you enter a key of your own; without one, [Kinopeer's TMDB proxy](#kinopeers-tmdb-proxy) stands in between.
- **TMDB's image server**, for posters and backdrops, with or without a key of your own. The server loads them itself, or as the Alternative WebUI the browser, so TMDB sees that IP address and the titles opened.
- **Telegram**, once you set up its notifications: the server sends it the finished download's title and release name.
- **Notify!'s servers**, once you set up Live Activities: each marked download's title, progress, speed and time left while it runs.
- **The push service of each device's browser** (Google's, Mozilla's, Apple's or Microsoft's), with push notifications on: encrypted so that only the device can read them. The service sees when one is sent and to which device.

## Changes

This policy changes with the telemetry, in this file; its history is on GitHub.

## Every field usage statistics may send

The list is written from the code that sends them, which drops anything not in it. A field takes one of a few named values, a yes or no, or a version number, never free text. The country isn't in the list, since it's added after they are sent: [From where, and through what](#from-where-and-through-what).

<details>
<summary>Show the list</summary>

<!-- usage-fields:start: written by usageFieldsMarkdown in src/logic/usageEvents.ts, which a test holds this to -->
Every event carries the install ID (where none could be kept, a random ID for the visit or the server's run, kept nowhere), the time it happened, PostHog's `$process_person_profile: false`, which keeps no profile of whoever sent it, and:

| Field | What it says | Values |
| --- | --- | --- |
| `version` | Kinopeer's version | a version number |
| `build` | Which build sends it: Kinopeer with its server, or the qBittorrent Alternative WebUI | `server`, `webui` |

`$pageview`: A screen is opened.

| Field | What it says | Values |
| --- | --- | --- |
| `$pathname` | The screen's route as a template, such as `/title/:type/:id`, never its address | `/`, `/search`, `/torrent/:hash`, `/title/:type/:id`, `/title/:type/:id/releases`, `/settings` |
| `language` | The interface's language | `en`, `ru` |
| `theme` | The theme chosen, or following the system | `system`, `dark`, `light` |
| `display` | Opened in a browser tab, or as the app installed to the Home Screen or the Dock | `browser`, `app` |
| `layout` | The layout the screen is counted in: the phone's, or the desktop's in a window at least 1024px wide | `phone`, `desktop` |

`heartbeat`: Once a day per install, by Kinopeer's server, or in the Alternative WebUI by the page: how many installs are active and how they're set up.

| Field | What it says | Values |
| --- | --- | --- |
| `install_method` | How Kinopeer was installed, as its package says | `docker`, `compose`, `umbrel`, `truenas`, `unraid`, `webui`, `other` |
| `qbittorrent_version` | qBittorrent's version | a version number |
| `prowlarr_version` | Prowlarr's version | a version number |
| `indexers` | How many indexers Prowlarr has enabled, as a range | `0`, `1`, `2-5`, `6-10`, `11+` |
| `flaresolverr_proxy` | Prowlarr has a FlareSolverr proxy | yes or no |
| `flaresolverr_indexers` | How many enabled indexers Prowlarr's definitions mark as needing FlareSolverr, as a range (never which) | `0`, `1`, `2-5`, `6-10`, `11+` |
| `flaresolverr_untagged` | How many of those share no tag with a FlareSolverr proxy, so Prowlarr reaches them without it, as a range | `0`, `1`, `2-5`, `6-10`, `11+` |
| `flaresolverr_untagged_on_hold` | How many of those untagged ones Prowlarr holds off now after failures, for whatever reason, as a range | `0`, `1`, `2-5`, `6-10`, `11+` |
| `torrents` | How many torrents qBittorrent has, as a range | `0`, `1-10`, `11-100`, `101+` |
| `own_tmdb_key` | A TMDB key of the user's own is set, not Kinopeer's shared one (never the key) | yes or no |
| `telegram` | Telegram notifications are set up, whether or not Telegram still takes them (never the bot or the chat) | yes or no |
| `push` | Some device gets push notifications | yes or no |
| `live_activities` | Live Activities are set up for an iPhone, whether or not it still takes them | yes or no |
| `kinopeer_login` | Kinopeer's own login is on | yes or no |
| `error_reports` | Error reports are on | yes or no |
| `start_paused` | New downloads start stopped | yes or no |
| `sequential` | New downloads fetch pieces in order | yes or no |
| `first_last_pieces` | New downloads fetch each file's first and last pieces first | yes or no |
| `notify_by_default` | New downloads tell when they finish | yes or no |
| `media_names` | New downloads get their files named for a media server | yes or no |
| `tmdb_ids` | Naming for a media server adds the title's TMDB id to the folder (never the id) | yes or no |

`search_submitted`: A search for titles goes to TMDB, once the typing pauses (never the query).

| Field | What it says | Values |
| --- | --- | --- |
| `type` | The type searched for | `all`, `movie`, `tv` |
| `with_year` | A year narrows it (never the year) | yes or no |

`title_opened`: A title's page or its releases is opened (never the title or its TMDB id).

| Field | What it says | Values |
| --- | --- | --- |
| `type` | A movie or a series | `movie`, `tv` |
| `from` | The screen it was opened from: Search's results or its suggestions, Downloads or a torrent, another title, another screen, or none (a link, a reload) | `search`, `browse`, `downloads`, `related`, `direct`, `other` |

`releases_listed`: A search for a title's releases answers (never the query, a release or an indexer).

| Field | What it says | Values |
| --- | --- | --- |
| `outcome` | Releases found, none, Prowlarr not set up, its key refused, Prowlarr failing, Kinopeer's server not answering, or (the Alternative WebUI) Prowlarr's address and key not read from qBittorrent | `found`, `none`, `setup`, `rejected`, `error`, `unreachable`, `unread` |
| `results` | How many releases, as a range | `0`, `1-10`, `11-50`, `51+` |
| `edited_query` | Searched by a query the user edited (never the query) | yes or no |

`release_added`: Download is pressed in the add sheet and qBittorrent answers (never the release, its hash or its size).

| Field | What it says | Values |
| --- | --- | --- |
| `outcome` | Added; added but its files not named for a media server; qBittorrent has it already; refused, and it doesn't have it or couldn't read the torrent file; refused, and it may have it; Kinopeer's server or qBittorrent not answering | `added`, `added_unnamed`, `already_there`, `refused`, `maybe_there`, `kinopeer_unreachable`, `qbittorrent_failed` |
| `source` | Sent as a .torrent file, a magnet link, or a link qBittorrent fetches | `torrent`, `magnet`, `link` |
| `media_names` | Its files to be named for a media server | yes or no |
| `notify` | To tell when it finishes | yes or no |
| `start_paused` | To start stopped | yes or no |
| `files_skipped` | Some of its files left out | yes or no |

`selection_action`: Pause, Resume or Delete is pressed for the torrents selected in Downloads (never which).

| Field | What it says | Values |
| --- | --- | --- |
| `action` | The action pressed | `pause`, `resume`, `delete` |
| `selected` | How many torrents are selected, as a range | `1`, `2-5`, `6-20`, `21+` |

`space_freed`: Torrents deleted from the add sheet's Free up space are gone (never which, or how much space).

| Field | What it says | Values |
| --- | --- | --- |
| `from` | Opened from the warning that space is short, or from the list of files | `warning`, `files` |

`files_renamed`: A torrent's files are named for a media server, or given back their names, from its More menu, and qBittorrent answers (never the torrent or a name).

| Field | What it says | Values |
| --- | --- | --- |
| `mode` | Named for a media server, or given back the names the torrent came with | `name`, `restore` |
| `type` | A movie or a series | `movie`, `tv` |
| `outcome` | qBittorrent took every rename, or not | `renamed`, `failed` |

`notifications_set_up`: A way to tell when a download finishes is set up in Settings, or set up again for another chat or device (never the bot, the chat, the device or a key).

| Field | What it says | Values |
| --- | --- | --- |
| `channel` | Telegram (a chat chosen), this device's push notifications, or Live Activities | `telegram`, `push`, `live_activities` |

`downloads_sorted`: A sort or its direction is picked in Downloads.

| Field | What it says | Values |
| --- | --- | --- |
| `sort` | What the downloads are sorted by | `priority`, `added`, `name`, `progress`, `status`, `size`, `speed`, `eta` |
| `descending` | Sorted in descending order | yes or no |

`downloads_filtered`: A status or a type is picked in Downloads, each picked on its own (never what the name filter has).

| Field | What it says | Values |
| --- | --- | --- |
| `status` | The status picked | `all`, `downloading`, `seeding`, `paused`, `completed`, `error` |
| `type` | The type picked: all, movies or series | `all`, `movie`, `tv` |

`releases_sorted`: A sort or its direction is picked for a title's releases.

| Field | What it says | Values |
| --- | --- | --- |
| `sort` | What the releases are sorted by | `seeds`, `size`, `date` |
| `descending` | Sorted in descending order | yes or no |

`releases_filtered`: A filter value is picked or cleared for a title's releases, each on its own (never an indexer's name).

| Field | What it says | Values |
| --- | --- | --- |
| `resolution` | The resolution, `none` for not stated | `2160p`, `1080p`, `720p`, `SD`, `none` |
| `audio` | The voice-over (dubbing, multi-voice, two or one voice, the original), `none` for not stated, or subtitles | `dub`, `mvo`, `avo2`, `avo1`, `orig`, `none`, `subs` |
| `source` | The source, `none` for not stated | `REMUX`, `BluRay`, `BDRip`, `WEB-DL`, `WEBRip`, `HDRip`, `HDTV`, `DVD`, `CAM`, `none` |
| `indexer` | An indexer, never which | yes or no |
| `picked` | With a resolution, a voice-over, a source or an indexer: picked, or cleared | yes or no |
| `min_seeds` | The minimum of seeds picked, `0` for any | `0`, `10`, `50`, `100` |
<!-- usage-fields:end -->

</details>
