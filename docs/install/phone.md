# On your phone

Kinopeer is a web app (PWA): it opens in any browser, and some of what it does needs HTTPS.

## Add it to the Home Screen

Over plain HTTP on your home network it works in the browser, and on an iPhone or iPad you can add it to the Home Screen from Safari's Share menu to open it full screen.

umbrelOS 2.0 also serves it over HTTPS (`https://umbrel.local:8797`): with the Umbrel certificate trusted on your device ([Umbrel's guide](https://umbrel.com/support/basics/accessing-your-umbrel-over-https)), Kinopeer installs as an app on Android and computers too and keeps its shell available offline.

Umbrel renews that certificate every month: if your browser trusts it only because you accepted its warning (Safari's "Visit Website") rather than installing it, the installed app says it can't reach Kinopeer once the certificate changes, and **Open again** brings back the browser's warning to accept the new one.

As qBittorrent's Alternative WebUI, Kinopeer installs as an app the same way when qBittorrent is opened over HTTPS with a certificate your device trusts.

## Push notifications

Push notifications need two things:

- Kinopeer opened over HTTPS with a certificate your device trusts: on Umbrel, the address above; elsewhere, a reverse proxy ([with Docker Compose](docker-compose.md#https), [next to your own services](own-services.md#names-and-https)).
- On an iPhone or iPad, Kinopeer added to the Home Screen from that address: Safari gives push only to Home Screen apps.

As qBittorrent's Alternative WebUI, Kinopeer has neither push nor Live Activities: its own server sends them.

Turn them on for each device in Settings → Connections → Push notifications, which says what's missing when a device can't get them.

## Live Activities

Live Activities need none of that: Kinopeer's server sends them to the free Notify! app (iOS 18.5 or later), which shows each download you marked on the iPhone's Lock Screen and in its Dynamic Island while it runs.

Install Notify!, open it, and enter its device ID and token in Settings → Connections → Live Activity, where a test shows one for a minute.
