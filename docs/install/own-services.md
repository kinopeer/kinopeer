# Install next to your own qBittorrent and Prowlarr

[All the ways to install](README.md)

If you already run qBittorrent (4.6.0 or later) and Prowlarr, in Docker, installed on the machine itself, on another computer or on a seedbox, run Kinopeer's image on its own and give it their addresses in the app. It needs Docker.

For [TrueNAS](truenas.md), [Unraid](unraid.md) and [CasaOS or ZimaOS](casaos.md), start with their own pages: they install Kinopeer another way and come back here for the rest.

1. Start Kinopeer:

   ```bash
   docker run -d --name kinopeer --restart unless-stopped -p 8797:8080 -v kinopeer-data:/data ghcr.io/kinopeer/kinopeer:1
   ```

   Or with Compose, this `docker-compose.yml` in a folder of its own, then `docker compose up -d`:

   ```yaml
   name: kinopeer
   services:
     kinopeer:
       image: ghcr.io/kinopeer/kinopeer:1
       restart: unless-stopped
       ports:
         - "8797:8080"
       volumes:
         - kinopeer-data:/data
   volumes:
     kinopeer-data:
   ```

   Kinopeer listens at port 8080 inside its container; `8797` is the port you open it at. The `kinopeer-data` volume keeps its password, the addresses and logins you enter and its settings across updates.
2. Open Kinopeer at `http://<your server>:8797` right away and set its password: until then, whoever opens it first sets it. To set it beforehand, add `-e KINOPEER_PASSWORD='…'` (`KINOPEER_PASSWORD` under `environment:` in Compose, where a `$` in it is written `$$`) with a password of 8 characters or more.
3. Kinopeer asks for qBittorrent's address and login, then for Prowlarr's address and API key, which you find in Prowlarr under Settings → General → Security → API Key.

   A qBittorrent with no password of its own yet signs in as `admin` with the temporary password in its log, which it makes up anew on every start: right after that login, Kinopeer offers to set a permanent one in qBittorrent and keeps it as its login, so the connection lasts past qBittorrent's next restart (Settings → Connections → qBittorrent offers it too).

   Each address is the one Kinopeer's container reaches the service at ([which address to enter](#which-address-to-enter)). The server checks each before keeping it.

   You can skip Prowlarr and add it later, from a title's releases or Settings → Connections; everything but finding releases works without it. Settings → Connections changes either address later.

The addresses can also come from the server's environment, `QBITTORRENT_URL` and `PROWLARR_URL` with the other variables in [DEVELOPMENT.md](../DEVELOPMENT.md#server-configuration); an address set there wins, and the app doesn't ask for it. To use Kinopeer from a phone, with push notifications: [On your phone](phone.md).

## Which address to enter

Find, under the address field, has Kinopeer's server look at the names these containers usually have, the computer it runs on and its own network, on the services' default ports, and offers what answered; it can't find one on another port, behind a URL base or on another network.

Inside Kinopeer's container, `localhost` and `127.0.0.1` lead into the container itself, not to your server. Otherwise use one of these, with the port the service's web UI answers at:

- The machine's address on your network, such as `http://192.168.1.10:8080`: for a qBittorrent or Prowlarr anywhere on your network, the same machine included, and a seedbox's address the same way.
- `http://host.docker.internal:8080` for one on the same machine: Docker Desktop has that name; on Linux, add `--add-host=host.docker.internal:host-gateway` to `docker run` (`extra_hosts: ["host.docker.internal:host-gateway"]` in Compose).
- The container's name, such as `http://qbittorrent:8080`, at the port inside its container, for one in Docker on a network of your own that Kinopeer's container joins too: Docker resolves names only on such a network, not on its default `bridge`, where a container started with plain `docker run` sits. Make one with `docker network create media` and start qBittorrent, Prowlarr and Kinopeer each with `--network media` (`docker network connect media qbittorrent` puts a running container on it at once, until that container is made anew, as an update does). In Compose, each file joins it by declaring it `external`:

  ```yaml
  services:
    kinopeer:
      networks:
        - media
  networks:
    media:
      external: true
  ```

- With `--network host` (Linux), Kinopeer shares the machine's network, so `localhost` is the machine. Kinopeer then listens at 8080 itself, the port qBittorrent's web UI often has: add `-e PORT=8797` and leave out `-p` (in Compose, `network_mode: host`, `PORT: "8797"` under `environment:` and no `ports:`).

## When it doesn't connect

- **"Nothing listens on this port", "Nothing answered in time" or "Nothing answers at this address."** The first says nothing took the connection, the second that nothing answered at all, and the last that Kinopeer's server couldn't tell why.

  Check that the service is running, the address and the port.

  On Linux, a qBittorrent or Prowlarr that listens only on 127.0.0.1 isn't reachable from Kinopeer's container, unless Kinopeer runs with `--network host` (and through Docker Desktop's `host.docker.internal` it is): in qBittorrent, Tools → Options → Web UI → IP address set to `*`; in Prowlarr, Settings → General → Bind Address set to `*`.

  A firewall on the machine (ufw, firewalld) may also drop what comes from Docker's network: allow it to the port.
- **"qBittorrent's address answers, but not like qBittorrent."** The port is another program's; at `localhost:8080` without `--network host`, it's Kinopeer itself.
- **"qBittorrent refused this address."** qBittorrent's Host header validation (Tools → Options → Web UI) refuses a request whose address has another port than its own web UI's, as when Docker publishes its 8080 as 8081 and Kinopeer is given `:8081`, or a name missing from its Server domains.

  Give the port qBittorrent itself listens at (the container's name and its own port), publish it at the same port, add the name to Server domains, or turn the validation off.
- **qBittorrent asks for a login you didn't set.** qBittorrent 4.6.1 and later have no password at first and make up a temporary one on every start, in qBittorrent's log.

  Sign in with it, then set a password of your own from the offer Kinopeer shows next (or Settings → Connections → qBittorrent; with Kinopeer's own login off, `KINOPEER_AUTH=off`, set it in qBittorrent, Tools → Options → Web UI), rather than relying on qBittorrent's bypasses in the same place. 4.6.0 starts with `admin` and `adminadmin` instead.

  Under Docker, Kinopeer's requests reach qBittorrent from an address that other containers and programs on the machine share (a container's, a Docker network's gateway, or the machine's loopback `127.0.0.1`), so a bypass that lets Kinopeer in lets them in too. A qBittorrent on another computer or a seedbox sees the Docker machine's address (over the internet, your network's public one), shared the same way by everything else on that machine.

## Prowlarr's key without entering it

With Prowlarr's config folder on the same machine, Kinopeer can read the key from Prowlarr's `config.xml` itself, as on Umbrel: mount the folder read-only and set Prowlarr's address in the environment, since the key is read only with it. With `docker run`, add (with your folder in place of `/path/to/prowlarr/config`):

```bash
-e PROWLARR_URL=http://<Prowlarr's address>:9696 -e PROWLARR_CONFIG_XML=/prowlarr/config.xml -v /path/to/prowlarr/config:/prowlarr:ro
```

Mount the folder, not the file: a file mount would keep the old file after Prowlarr rewrites it. Kinopeer runs as user 1000, which needs to be able to read the file.

## Updating

Run `docker pull ghcr.io/kinopeer/kinopeer:1`, then remove the container (`docker rm -f kinopeer`) and run the same `docker run` again; or, with Compose, `docker compose pull`, then `docker compose up -d`.

The `:1` tag follows the newest 1.x release, and the volume keeps what you set up. What changed is in [CHANGELOG.md](../../CHANGELOG.md).

On Docker and Compose (not Unraid, which offers updates itself, nor TrueNAS once its catalog entry tells Kinopeer it runs there), Settings → About says when a new version is out, and a dot marks Settings until you update: once a day Kinopeer's server asks GitHub for the latest release ([what that sends](../../PRIVACY.md#the-update-check); Settings → Privacy → Check for new versions turns it off).

## Names and HTTPS

Kinopeer answers at your server's IP address, `localhost`, `.local` names, names of one label and the other private names in [DEVELOPMENT.md](../DEVELOPMENT.md#server-configuration).

Any other name, such as `nas.lan` from your router, a Tailscale name (`nas.tail1234.ts.net`) or a reverse proxy's domain for HTTPS, is allowed in Settings → Allowed addresses: open Kinopeer at its IP address, and Settings offers the name it refused there lately, or type it. It can also go into `KINOPEER_ALLOWED_HOSTS`: `-e KINOPEER_ALLOWED_HOSTS=kinopeer.example.com` with `docker run`, `KINOPEER_ALLOWED_HOSTS: kinopeer.example.com` under `environment:` in Compose.

With a proxy installed on the machine itself, publish Kinopeer's port to that machine alone, `-p 127.0.0.1:8797:8080` (`"127.0.0.1:8797:8080"` under `ports:`), so it isn't also open over plain HTTP.

A proxy in a container of its own (Nginx Proxy Manager, Caddy in Docker) can't reach the machine's loopback: put it and Kinopeer on a [network of your own](#which-address-to-enter), point it at `http://kinopeer:8080`, and leave out `-p` (`ports:` in Compose).

Without a published port, `http://<your server>:8797` doesn't answer, so set `KINOPEER_PASSWORD` beforehand (step 2), or set the password before taking the port away: otherwise whoever first opens the proxy's domain sets it.

Either way, have the proxy pass on the name the page was opened at, as Caddy does in the example under [Docker Compose → HTTPS](docker-compose.md#https) (in a container, with `kinopeer:8080` in place of `localhost:8797`).
