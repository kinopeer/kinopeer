<p align="center"><img src="docs/cover.png" alt="Kinopeer: a qBittorrent web UI built around movies and TV series. Find a title, pick a release, download it. Beside it, a series' page with its releases on a computer, and Downloads on a phone"></p>

<p align="center">
  <a href="https://github.com/kinopeer/kinopeer/releases/latest"><img src="https://img.shields.io/github/v/release/kinopeer/kinopeer" alt="Latest release"></a>
  <a href="https://github.com/kinopeer/kinopeer/actions/workflows/ci.yml"><img src="https://github.com/kinopeer/kinopeer/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--or--later-blue" alt="License: GPL-3.0-or-later"></a>
</p>

Kinopeer is a qBittorrent web UI for movies and TV series. Find a movie or a series, pick a release found by Prowlarr and follow the download, all in one app on your phone or computer. It [installs](#ways-to-install) on a home server, a NAS or anything with Docker, or right inside qBittorrent.

<details>
<summary><b>Watch the demo</b></summary>

<p align="center"><img src="docs/demo.gif" width="360" alt="On a phone: searching for Shōgun, opening the series, finding its releases, leaving out three episodes and downloading the rest, which then shows in Downloads with its poster"></p>

</details>

<details>
<summary><b>Screenshots</b></summary>

<table>
  <tr>
    <th width="33%">Search</th>
    <th width="33%">A title</th>
    <th width="33%">Its releases</th>
  </tr>
  <tr>
    <td><img src="docs/screenshots/search.png" alt="Search with new digital releases and new episodes"></td>
    <td><img src="docs/screenshots/title.png" alt="A series page on a phone with its overview, rating and a badge with its download's progress"></td>
    <td><img src="docs/screenshots/releases.png" alt="Releases on a phone with season, resolution, source, HDR and voice-over badges"></td>
  </tr>
  <tr>
    <th>Picking files</th>
    <th>Downloads</th>
    <th>A torrent</th>
  </tr>
  <tr>
    <td><img src="docs/screenshots/add-files.png" alt="Adding a release on a phone: its files, grouped in folders, each with a checkbox"></td>
    <td><img src="docs/screenshots/downloads.png" alt="Downloads on a phone with posters, progress and speeds"></td>
    <td><img src="docs/screenshots/torrent.png" alt="A torrent's page on a phone with its progress, speeds and download settings"></td>
  </tr>
</table>

<table>
  <tr>
    <th width="50%">Releases on a computer</th>
    <th width="50%">Downloads on a computer</th>
  </tr>
  <tr>
    <td><img src="docs/screenshots/desktop-releases.png" alt="Releases on a computer: filters for resolution, audio, source, minimum seeds and indexer over a table of releases"></td>
    <td><img src="docs/screenshots/desktop-downloads.png" alt="Downloads on a computer: a table with posters, statuses and speeds, and the sidebar"></td>
  </tr>
</table>

</details>

## What it does

- **From a title to a release.** Find a movie or a series in TMDB, and Kinopeer searches every indexer in your Prowlarr. It reads the quality and the voice-over from each release's name, so filters narrow the list down to the one you want.
- **Only what you need.** Pick single files or seasons, and see beforehand whether they fit in the free space.
- **Downloads as a film collection.** Torrents show with posters and titles instead of release names, and their files can be named for a media server such as Jellyfin.
- **No need for qBittorrent's own web UI.** Everyday torrent management is all here.
- **Know when it's done.** A push notification, a Telegram message or a Live Activity on an iPhone's Lock Screen.
- **Phone and computer.** An interface made for each. Multilingual, with dark and light themes.

Kinopeer doesn't play video and never downloads anything on its own: you pick every release. It comes with no content and no indexers: it searches only the indexers you add to Prowlarr yourself. Use it only for what you have the right to download.

## Ways to install

| You have | Install | It needs |
| --- | --- | --- |
| An Umbrel | [From a community app store](#install-on-umbrel) | umbrelOS with its qBittorrent and Prowlarr apps |
| Docker, and nothing set up yet | [With Docker Compose](#install-with-docker-compose), which brings qBittorrent and Prowlarr along | Docker with Compose |
| qBittorrent and Prowlarr already running | [Next to them](#install-next-to-your-own-qbittorrent-and-prowlarr) | Docker, qBittorrent 4.6.0 or later |
| TrueNAS, Unraid, CasaOS or ZimaOS | [TrueNAS](docs/install/truenas.md), [Unraid](docs/install/unraid.md), [CasaOS and ZimaOS](docs/install/casaos.md) | qBittorrent 4.6.0 or later and Prowlarr |
| qBittorrent and no Docker | [As qBittorrent's Alternative WebUI](#install-as-qbittorrents-alternative-webui) | qBittorrent 5.2.0 or later and Prowlarr |

They run the same app; [the full comparison](docs/install/README.md) has their notifications, logins and updates side by side.

<details>
<summary id="install-on-umbrel"><b>Install on Umbrel</b></summary>

It needs the **qBittorrent** and **Prowlarr** apps from the Umbrel App Store. It works with qBittorrent 4.6.0 or later.

1. Open **App Store** → the **⋯** menu at the top right → **Community App Stores**.
2. Paste `https://github.com/MrShakhov/umbrel-homelab-store` → **Add**.
3. Open **Homelab App Store** → **Kinopeer** → **Install**.

On first launch:

- **qBittorrent** connects on its own with Umbrel's default login. If you changed it, Kinopeer asks for the login once and keeps it on your Umbrel.
- **TMDB** needs no setup: Kinopeer uses its own key. You can enter your own free [TMDB API key](https://www.themoviedb.org/settings/api) in Settings; it's kept on your Umbrel, and TMDB calls then go to TMDB directly.
- **Prowlarr** needs no setup: Kinopeer reads its API key itself. Trackers are added as indexers in Prowlarr.

Umbrel offers updates when a new version is out. What changed is in [CHANGELOG.md](CHANGELOG.md).

</details>

<details>
<summary id="install-with-docker-compose"><b>Install with Docker Compose</b></summary>

For a first install (to update, see [Updating](docs/install/docker-compose.md#updating)): it makes a `kinopeer` folder with the file and the downloads folder in it, and starts everything.

```bash
mkdir -p kinopeer/downloads && cd kinopeer &&
curl -fLO https://github.com/kinopeer/kinopeer/releases/latest/download/docker-compose.yml &&
docker compose up -d
```

Open Kinopeer at `http://<your server>:8797` right away and set its password: until then, whoever opens it first sets it. Then add your indexers in Prowlarr at `http://<your server>:9696`.

**[The full guide](docs/install/docker-compose.md):** indexers behind Cloudflare, the downloads folder, the port for peers, settings, updating, HTTPS.

</details>

<details>
<summary id="install-next-to-your-own-qbittorrent-and-prowlarr"><b>Install next to your own qBittorrent and Prowlarr</b></summary>

```bash
docker run -d --name kinopeer --restart unless-stopped -p 8797:8080 -v kinopeer-data:/data ghcr.io/kinopeer/kinopeer:1
```

Open Kinopeer at `http://<your server>:8797` right away and set its password: until then, whoever opens it first sets it. It then asks for qBittorrent's and Prowlarr's addresses, and can find them itself on the usual ports.

**[The full guide](docs/install/own-services.md):** a Compose file, which address to enter, what to check when it doesn't connect, updating, names and HTTPS.

</details>

<details>
<summary id="install-as-qbittorrents-alternative-webui"><b>Install as qBittorrent's Alternative WebUI</b></summary>

qBittorrent 5.2.0 or later can serve Kinopeer in place of its own web interface, with no Docker and no server of Kinopeer's. Without that server there are no notifications, and [a few other things](docs/install/alternative-webui.md#what-it-doesnt-have) work differently.

**[The full guide](docs/install/alternative-webui.md):** unpacking it, turning it on, the way back to qBittorrent's own interface, updating.

</details>

## On your phone

Kinopeer is a web app: add it to the Home Screen, and it opens full screen like any other. Installing it on Android and push notifications need Kinopeer opened over HTTPS; Live Activities on an iPhone don't. [How to set each up](docs/install/phone.md).

## Privacy and security

- **Your keys stay on your server.** The TMDB and Prowlarr keys, the qBittorrent login and the notifications' tokens never reach the browser. The exception is [qBittorrent's Alternative WebUI](docs/install/alternative-webui.md#what-it-doesnt-have), which has no Kinopeer server.
- **TMDB works without a key of your own**, through Kinopeer's proxy, which sees your server's IP address (your browser's, as the Alternative WebUI) and what you search for. With your own key in Settings, calls go to TMDB directly; the Alternative WebUI [needs one outside your home network](docs/install/alternative-webui.md#tmdb). [What the proxy keeps](PRIVACY.md#kinopeers-tmdb-proxy).
- **Error reports and usage statistics** go to Kinopeer's maintainers, never with titles, searches, release names, addresses or keys. Both are on until you turn them off in Settings → Privacy, and nothing is sent until Kinopeer has told you about it. [What is sent](PRIVACY.md#what-is-sent), and [every other service Kinopeer talks to](PRIVACY.md#other-services-kinopeer-talks-to).
- **Kinopeer never stores tracker logins:** that's Prowlarr's job.
- **Kinopeer has a password of its own**, except where Umbrel's or qBittorrent's login protects it. [What it covers and what it doesn't](SECURITY.md).

## Ideas, bugs and questions

- **An idea or a missing feature:** post it in [Discussions → Ideas](https://github.com/kinopeer/kinopeer/discussions/categories/ideas), or upvote one that's already there.
- **A bug:** [report it](https://github.com/kinopeer/kinopeer/issues/new?template=bug_report.yml) with the steps and your versions; Settings → About shows them.
- **A question:** ask in [Discussions → Q&A](https://github.com/kinopeer/kinopeer/discussions/categories/q-a).
- **A vulnerability:** report it privately, as [SECURITY.md](SECURITY.md) says.

What's planned is in the [milestones](https://github.com/kinopeer/kinopeer/milestones), what changed in [CHANGELOG.md](CHANGELOG.md). To work on the code, start with [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Kinopeer is free software: you can redistribute it and modify it under the terms of the [GNU General Public License](LICENSE), version 3 or any later version. Copyright © 2026 Alfred Shakhov.

<a href="https://www.themoviedb.org"><img src="src/assets/tmdb-logo.svg" height="40" alt="TMDB"></a>

Movie and series data and posters come from [TMDB](https://www.themoviedb.org). This product uses the TMDB API but is not endorsed or certified by TMDB.

The Onest font is under the [SIL Open Font License 1.1](https://openfontlicense.org). TMDB's logo, and the posters and descriptions in the screenshots, belong to their owners and aren't covered by Kinopeer's license.
