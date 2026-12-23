# Privacy policy

What Kinopeer sends its maintainers, why, and what you can do about it. Kinopeer sends it from version 1.4.0; earlier releases send none.

## Who is responsible

**The Kinopeer maintainers** decide on this data and are its controller. Write to them at **privacy@kinopeer.com** about anything in this policy. The maintainers are established outside the EU.

The person who runs Kinopeer doesn't receive this data and isn't its controller.

## What is sent

Two kinds of telemetry, each with a switch of its own in Settings → Privacy:

- **Error reports:** errors with their stack traces, the pages and requests just before them (which screen or call, not what was searched or opened), the browser and system they happened in, the path of a request through Kinopeer to qBittorrent, Prowlarr and TMDB, and how long screens and requests take, for a tenth of the screens opened, with how quickly those screens drew and answered taps (Web Vitals), how long the first list of torrents and a release search took, with how many indexers returned results or failed (counts, not names), and the server's memory and start time on its side, each request named only by the route it called, such as `GET /tmdb/movie/:id`. They go to [Sentry](https://sentry.io). Settings → Privacy → See the data sent shows an example, cleaned exactly as a real one is before it goes.
- **Usage statistics:** a daily heartbeat with the versions of Kinopeer, qBittorrent and Prowlarr and how it's installed and set up (its settings as choices and yes or no, counts as ranges, such as how many of Prowlarr's indexers need FlareSolverr and how many of those don't have its tag, never which), and which features are used, such as which screens are opened. They go to [PostHog](https://posthog.com). Every field they may carry, and the values it may take, is listed in README: [Every field usage statistics may send](README.md#privacy-and-security). Settings → Privacy → See the data sent shows the latest of them exactly as they went out.

Each carries a random **install ID**, kept on your Kinopeer server (as qBittorrent's Alternative WebUI, in your qBittorrent), never stored in the browser. Where it can't be kept, error reports go without one, and usage statistics with a random ID for that visit or the server's run, kept nowhere, which ties together only what's sent in it. Settings → Privacy → See the data sent shows the install ID, where one is kept, so you can name it when asking for your data, and Reset install ID there replaces it, so what's sent afterwards can't be tied to what was sent before.

**Never sent:** titles, TMDB ids, searches, release names, torrent hashes, indexer or tracker names, qBittorrent's and Prowlarr's addresses, file paths, keys or IP addresses.

## From where, and through what

Telemetry is sent by Kinopeer's server and by the page in your browser, and always goes through Kinopeer's own relay, which passes on no browser's IP address:

- **With Kinopeer's server**, the relay is that server, so Sentry and PostHog are called from your server's public IP address.
- **As qBittorrent's Alternative WebUI**, the relay is a Cloudflare Worker run by the maintainers. It sees your browser's IP address. The Worker keeps no logs or traces; Cloudflare's metrics for it keep counts, errors and response times for three months, without any request's address or path, and Cloudflare's analytics for its domain keep each request's IP address, country, path (Sentry's or PostHog's, nothing more), answer and `User-Agent` for 31 days. Only the maintainers can read them.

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

This policy is about telemetry. Without a TMDB key of your own, Kinopeer's calls to TMDB go through the maintainers' TMDB proxy on Cloudflare, which sees your server's IP address (the browser's, as the Alternative WebUI). What it and Cloudflare keep: README → [Privacy and security](README.md#privacy-and-security). With your own key in Settings, the calls go to TMDB directly.

## Changes

This policy changes with the telemetry, in this file; its history is on GitHub.
