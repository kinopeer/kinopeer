# Ways to install

Every install runs the same app. They differ in what they need and in what only Kinopeer's own server can do.

| Install | What it needs | Notifications | Login | TMDB | Where settings live | Updating |
| --- | --- | --- | --- | --- | --- | --- |
| [Umbrel](../../README.md#install-on-umbrel) | umbrelOS with its qBittorrent and Prowlarr apps | Push (over HTTPS), Telegram and Live Activities | Umbrel's | Kinopeer's key, or your own | On your Umbrel | Umbrel offers it |
| [Docker Compose](docker-compose.md) | Docker with Compose; the file brings qBittorrent, Prowlarr and FlareSolverr | Push (over HTTPS), Telegram and Live Activities | Kinopeer's own password | Kinopeer's key, or your own | Kinopeer's Docker volume | `docker compose pull`, then `up -d` |
| [Next to your own qBittorrent and Prowlarr](own-services.md), [TrueNAS](truenas.md), [Unraid](unraid.md), [CasaOS](casaos.md) | Docker, qBittorrent 4.6.0 or later and Prowlarr | Push (over HTTPS), Telegram and Live Activities | Kinopeer's own password | Kinopeer's key, or your own | Kinopeer's Docker volume (Unraid: its appdata folder; TrueNAS: an ixVolume or a folder you pick) | Pull the image, then a new container (TrueNAS: its Apps page offers it) |
| [qBittorrent's Alternative WebUI](alternative-webui.md) | qBittorrent 5.2.0 or later and Prowlarr; no Docker | None ([qBittorrent's e-mail](alternative-webui.md#what-it-doesnt-have)) | qBittorrent's | Kinopeer's key at a home-network address, else your own | In qBittorrent, shared by every browser | Unpack the new zip over the old |

Once it runs: [On your phone](phone.md) has the Home Screen app, push notifications and Live Activities.
