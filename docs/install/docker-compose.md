# Install with Docker Compose

[All the ways to install](README.md)

Kinopeer's [`docker-compose.yml`](../../docker-compose.yml) runs Kinopeer beside **qBittorrent** (the qBittorrent project's own image), **Prowlarr** (LinuxServer.io's image, which Prowlarr's wiki points to) and **FlareSolverr** (its project's own image), each in a container of its own. It needs Docker with Compose.

1. Make a `kinopeer` folder with the folder for downloads in it, download the file from the latest release there and start it. This is for a first install; one that's running [updates](#updating) in the folder it has.

   To set Kinopeer's password before it starts, first run `mkdir -p kinopeer` and write the file `kinopeer/.env` with the line `KINOPEER_PASSWORD='…'`, a password of 8 characters or more, in single quotes, so that Compose keeps a `$` in it as it is. Then run the block from the same folder, the one `kinopeer` is in, not from inside it: Compose reads only the `.env` next to `docker-compose.yml`.

   ```bash
   mkdir -p kinopeer/downloads && cd kinopeer &&
   curl -fLO https://github.com/kinopeer/kinopeer/releases/latest/download/docker-compose.yml &&
   docker compose up -d
   ```

   The other `docker compose` commands on this page run in that `kinopeer` folder too.

2. Open Kinopeer at `http://<your server>:8797` right away and set its password: until then, whoever opens it first sets it. With `KINOPEER_PASSWORD` in `.env`, it asks for that password instead; if it asks you to set one, it didn't read the file, so set it there.
3. Open Prowlarr at `http://<your server>:9696`, set up its login and add your indexers. Kinopeer reads Prowlarr's API key itself.

qBittorrent and TMDB need no setup. To use Kinopeer from a phone, with push notifications: [On your phone](phone.md).

## Indexers behind Cloudflare

Some sites show Cloudflare's challenge to anything but a browser, and Prowlarr's searches there fail. FlareSolverr opens those requests in a browser of its own: the file adds it to Prowlarr as an indexer proxy with the `flaresolverr` tag, so give that tag to an indexer that needs it (in Prowlarr, the indexer's **Tags**). Prowlarr shows **FlareSolverr Info** among the settings of an indexer whose site may need it. Other indexers don't go through it, since it's slower and takes more memory while it works.

The file adds it once, on its first start (or the first after an update that brings it): if you delete the proxy in Prowlarr, it stays deleted, and a FlareSolverr proxy you added yourself, or another proxy named FlareSolverr, is left as it is.

Prowlarr checks the proxy by having FlareSolverr open the Prowlarr project's server on the internet, so adding it needs internet access. The `prowlarr-setup` container tries for about fifteen minutes; if Prowlarr has no FlareSolverr proxy after that, `docker compose logs prowlarr-setup` says what failed, and `docker compose up -d` tries again.

## The downloads folder

Downloads go into that `downloads` folder, `/downloads` inside qBittorrent, where Settings → qBittorrent folders sets qBittorrent's folders, and belong to whoever owns it, you when you made it. Should Docker make it instead, it's root's, and qBittorrent writes as user 1000 rather than as root.

A new install writes each download where it stays; Keep incomplete downloads apart, in the same sheet, has qBittorrent keep downloads in `/downloads/temp` until they're complete, so a media server sees only finished files. An install that has qBittorrent's settings already keeps them.

Rootless Docker and Podman show your own folder as root's too: there, put `PUID=0` and `PGID=0` in the `.env` file, which they map to you.

The file confirms qBittorrent's legal notice for you, which qBittorrent asks for before it starts.

## Let other peers connect

Downloads work without it, but may be slower, and a rare torrent may find no one to download from. The file publishes qBittorrent's port for peers, 6881; on your router, forward 6881, TCP and UDP, to this server.

With a VPN or without a public IP address from your provider, forwarding on the router doesn't help: the VPN has to open the port, or the provider give you an address.

Settings → Connections says when no peer has connected for a while, except in Docker Desktop and rootless Docker, which hide from qBittorrent where peers come from, and in a Docker that maps user IDs, which looks the same to Kinopeer; another Docker in a virtual machine may hide it too, and the warning then stays with the port open.

## qBittorrent trusts Kinopeer, and nothing else

On its first start, the file sets qBittorrent up to let in Kinopeer's container, at its fixed address `172.30.97.10`, without a password, so you don't need the temporary one qBittorrent makes up on every start until a password is set. Everyone else needs a password, and qBittorrent's own web UI isn't reachable from outside Docker.

### To have qBittorrent ask Kinopeer for a password too

Turn that trust off in qBittorrent's own web UI, the only place it can be turned off:

1. Uncomment the `8080:8080` line under `qbittorrent` in `docker-compose.yml`, run `docker compose up -d` and open `http://<your server>:8080`. Keep the two numbers equal, since qBittorrent refuses an address with a port that isn't its own; if 8080 is taken on your server, write `8090:8090` and add `QBT_WEBUI_PORT: 8090` under qBittorrent's `environment:`, and in step 4 change that variable to `8080` rather than remove it, since qBittorrent keeps the last port it was given.
2. Sign in as `admin` with the temporary password from `docker compose logs qbittorrent`.
3. In **Tools → Options → Web UI**, turn off **Bypass authentication for clients in whitelisted IP subnets** and press **Save**.
4. Put the file back as it was before step 1 and run `docker compose up -d`: qBittorrent's own web UI is closed again.
5. Open Kinopeer. It asks for qBittorrent's login: `admin` with the temporary password, a new one since step 4 restarted qBittorrent, from the same log. Kinopeer keeps the login and offers right after to set a permanent password (so does Settings → Connections → qBittorrent).

## Settings

All optional, they go into the `.env` file:

| Variable | Default | What it sets |
| --- | --- | --- |
| `KINOPEER_PORT`, `PROWLARR_PORT` | `8797`, `9696` | Kinopeer's and Prowlarr's ports |
| `DOWNLOADS_DIR` | `./downloads` | The folder downloads go into |
| `KINOPEER_PASSWORD` | none | Kinopeer's password, in place of one set in the app |
| `KINOPEER_ALLOWED_HOSTS` | none | Names Kinopeer answers at besides the ones it answers at by default and the ones allowed in Settings → Allowed addresses, such as a reverse proxy's domain ([which those are, and its rules](../DEVELOPMENT.md#server-configuration)) |
| `KINOPEER_ERROR_REPORTS`, `KINOPEER_USAGE_STATISTICS` | none | `on` or `off` for good: error reports and usage statistics, which are otherwise on until turned off in Kinopeer's settings ([what each sends](../../PRIVACY.md#what-is-sent)) |
| `KINOPEER_UPDATE_CHECK` | none | `on` or `off` for good: the daily check for a new version, otherwise on until turned off in Kinopeer's settings ([what it sends](../../PRIVACY.md#the-update-check)) |

## If the network's range is taken

If `docker compose up` says the network's range overlaps another, change the range `172.30.97.0/24`, the part of it Docker gives the other containers (`172.30.97.128/25`) and Kinopeer's address `172.30.97.10`, in both places it's written, in `docker-compose.yml` before the first start. Keep Kinopeer's address in the range and out of that part.

## Updating

```bash
docker compose pull && docker compose up -d
```

Kinopeer's image follows the newest 1.x release, qBittorrent's, Prowlarr's and FlareSolverr's their newest releases.

A release that changes `docker-compose.yml` says so in [CHANGELOG.md](../../CHANGELOG.md). Download it again then, in the folder that has your `docker-compose.yml`, which keeps your `.env` and `downloads`:

```bash
curl -fLO https://github.com/kinopeer/kinopeer/releases/latest/download/docker-compose.yml &&
docker compose pull && docker compose up -d
```

Settings → About says when a new version is out, and a dot marks Settings until you update: once a day Kinopeer's server asks GitHub for the latest release ([what that sends](../../PRIVACY.md#the-update-check); Settings → Privacy → Check for new versions turns it off).

## HTTPS

HTTPS is up to a reverse proxy in front of Kinopeer, which this file doesn't include; here's an example, not a setup we support.

Kinopeer answers only at names it knows, so allow the proxy's domain in Settings → Allowed addresses, or add it to `KINOPEER_ALLOWED_HOSTS` (`KINOPEER_ALLOWED_HOSTS=kinopeer.example.com`), and have the proxy pass on the name the page was opened at, as Caddy does.

With the proxy on the same machine, `KINOPEER_PORT=127.0.0.1:8797` keeps Kinopeer's own port to that machine, so it isn't also open over plain HTTP:

```
kinopeer.example.com {
	reverse_proxy localhost:8797
}
```
