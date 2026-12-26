# Install as qBittorrent's Alternative WebUI

[All the ways to install](README.md)

qBittorrent can serve another web interface in place of its own, and Kinopeer comes as one too: qBittorrent serves it at qBittorrent's own address, with no Docker and no server of Kinopeer's, wherever qBittorrent runs.

It needs qBittorrent 5.2.0 or later with its Web UI on, which keeps Kinopeer's settings for every browser that signs in to it, and Prowlarr for finding releases.

Without a server of its own Kinopeer can't send notifications or have a login of its own: [what it doesn't have](#what-it-doesnt-have).

1. Download `kinopeer-webui.zip` from the latest release and unpack it on the machine qBittorrent runs on, where qBittorrent can read it:

   ```bash
   curl -LO https://github.com/kinopeer/kinopeer/releases/latest/download/kinopeer-webui.zip
   ```

   ```bash
   unzip kinopeer-webui.zip
   ```

   That makes a `kinopeer-webui` folder. For qBittorrent in Docker, unpack it into a folder you mount into qBittorrent's container, such as `-v /path/to/webui:/webui:ro` with `docker run` (`- /path/to/webui:/webui:ro` under its `volumes:` in Compose).
2. In qBittorrent's web UI, open **Tools → Options…** and set what you want of the options Kinopeer has no screen for, since changing them later takes a switch back to qBittorrent's interface ([the way back](#the-way-back-to-qbittorrents-own-interface)):
   - **WebUI → Use HTTPS instead of HTTP**, with a certificate of your own.
   - **BitTorrent → Seeding Limits:** when a finished torrent stops seeding. Pick **Stop torrent** as what happens then: two of the other choices remove the torrent, one of them with its files.
   - **Downloads → Email notification upon download completion:** Kinopeer sends no notifications in this install.
   - **Connection → Port used for incoming connections:** a port of your own if it says 0, which picks a new one at every start, so there's none to forward on your router.

   Then, under **WebUI**, turn on **Use alternative WebUI**, set **Files location** to the `kinopeer-webui` folder as qBittorrent sees it (`/webui/kinopeer-webui` in the container above) and **Save**. The desktop app has the same settings under Tools → Options → Web UI.
3. Reload qBittorrent's address: Kinopeer opens, asking for qBittorrent's login unless this browser is signed in to it already.

   First it offers to set a permanent password. Set one if you signed in with the temporary password from qBittorrent's log, since qBittorrent makes up a new one each time it starts; otherwise press **It's permanent already** (Settings → Sign-in → Change password sets it later too).

   Then it asks for a TMDB key where it needs one ([TMDB](#tmdb)), then for Prowlarr's address and API key, which you find in Prowlarr under Settings → General → Security → API Key.

   The address has to be one both this browser and qBittorrent reach Prowlarr at, such as the machine's network address, `http://192.168.1.10:9696`: the browser calls Prowlarr itself, and qBittorrent fetches some releases' links from Prowlarr at the same address. So `localhost` works only with qBittorrent on this device and outside a container.

   Find, under the address field, tries Prowlarr's port at qBittorrent's machine and at the name `prowlarr`, over plain HTTP, so with qBittorrent opened over HTTPS it tries only this device.

   You can skip Prowlarr and add it later, from a title's releases or Settings → Connections.

## Staying signed in

qBittorrent signs a browser out after an hour without a request by default, and Kinopeer then asks for the login again. Set how long to stay signed in under **Settings → Sign-in → Sign out when idle** in Kinopeer: an hour, a day, a week or a month, for every browser and program that signs in to this qBittorrent.

## TMDB

Kinopeer's own TMDB key answers only a page at a home-network address: an IP address in a private range, `localhost`, a `.local`, `.home.arpa` or `.internal` name, or a name of one label. Opened at any other name, such as a seedbox's or a reverse proxy's domain, Kinopeer asks for your own free [TMDB API key](https://www.themoviedb.org/settings/api), which qBittorrent keeps.

## When it doesn't open or connect

- **qBittorrent answers "Unauthorized" to everything, its own page too.** qBittorrent's Host header validation refuses an address with another port than its own Web UI's, as when Docker publishes the container's 8080 as 8081 (`-p 8081:8080`). Publish it at the same port (`-p 8080:8080`), or move qBittorrent's own port to the one you publish (`QBT_WEBUI_PORT` in the qBittorrent project's image), or turn off **Enable Host header validation** in Tools → Options… → WebUI.
- **Kinopeer refuses Prowlarr's `http://` address.** A page opened over HTTPS can't call a plain HTTP address, so with qBittorrent over HTTPS, Prowlarr needs an HTTPS address too (its own HTTPS or a reverse proxy), with a certificate this browser trusts: open that address in the browser once to check. Only an address on this device (`localhost`) is let through over plain HTTP, and it serves only a qBittorrent on this device outside a container (step 3), so Prowlarr's network address needs HTTPS too. Or open qBittorrent over plain HTTP on your home network.
- **Behind a reverse proxy,** serve qBittorrent at the root of a name of its own (`https://qbittorrent.example.com/`), not under a path: Kinopeer's page loads its files from `/`.

## The way back to qBittorrent's own interface

While Kinopeer is on, qBittorrent's address shows Kinopeer. To switch, open **Settings → About → Switch to qBittorrent's interface** in Kinopeer (or the same button on the screen saying qBittorrent is too old) and confirm: Kinopeer turns off **Use alternative WebUI**, and qBittorrent's own interface opens at the same address, on every device. qBittorrent's desktop app has the same setting under Tools → Options → WebUI.

To bring Kinopeer back, turn **Use alternative WebUI** on again in qBittorrent's **Tools → Options… → WebUI** and **Save**: the folder stays set.

If Kinopeer's page doesn't work at all, open the browser's developer tools on qBittorrent's address in a browser that signed in to qBittorrent through Kinopeer before (its session lasts as long as Settings → Sign-in → Sign out when idle sets), and in their **Console** run

```js
fetch('api/v2/app/setPreferences', { method: 'POST', body: new URLSearchParams({ json: '{"alternative_webui_enabled":false}' }) })
```

and reload. Moving or deleting the `kinopeer-webui` folder doesn't reliably bring qBittorrent's interface back.

## Updating

Download the new `kinopeer-webui.zip` and unpack it over the old folder (`unzip -o kinopeer-webui.zip`); open pages reload into the new version by themselves.

Settings → About says when a new version is out, with a dot on Settings: once a day the page asks GitHub for the latest release ([what that sends](../../PRIVACY.md#the-update-check); Settings → Privacy → Check for new versions turns it off).

New versions are on the [releases page](https://github.com/kinopeer/kinopeer/releases), what changed in [CHANGELOG.md](../../CHANGELOG.md).

## What it doesn't have

Each of these needs Kinopeer's own server, which this install does without:

- **Notifications.** Kinopeer sends no push or Telegram notifications and shows no Live Activities here. qBittorrent can e-mail you instead when a download finishes, set in its own interface before you turn Kinopeer on (step 2 above).
- **A login of Kinopeer's own.** qBittorrent's login is the login, with qBittorrent's ban after wrong passwords.
- **qBittorrent's address in the app.** Kinopeer is on qBittorrent's own address, so there's none to set or find.
- **Keys kept from the browser.** The browser calls TMDB and Prowlarr itself, so it holds their keys, which qBittorrent keeps: anyone with qBittorrent's login or a browser extension on the page can read them. Keep Prowlarr on your home network, over HTTPS where you can.
