# Install on Unraid

[All the ways to install](README.md)

1. Open the **Apps** tab, search for **Kinopeer** and install it. The defaults open it at port 8797 and keep its data in `/mnt/user/appdata/kinopeer`. Kinopeer runs as Unraid's usual user and group, `nobody:users` (99:100), which own that folder.
2. Open Kinopeer from its icon in the **Docker** tab (WebUI), or at `http://<your Unraid>:8797`, and set its password right away; or set **Password** in the template beforehand.
3. Kinopeer asks for qBittorrent's address and login, then Prowlarr's address and API key. Enter your server's address with the port the Docker tab shows under **LAN IP:Port**, such as `http://192.168.1.10:8080` for qBittorrent or `http://192.168.1.10:9696` for Prowlarr: it stays the same when Unraid recreates a container, as an update does. **Find**, under each address field, looks on Unraid's Docker network too, where qBittorrent's and Prowlarr's containers are with Unraid's default network; it may offer a container's own address there (the Docker tab's **Container IP** column), which can change when the container is recreated.

## Addresses and the key in the template

The template's advanced view (**Show more settings**) also takes the addresses up front, then the app doesn't ask for them.

Kinopeer can read Prowlarr's key itself, as [Prowlarr's key without entering it](own-services.md#prowlarrs-key-without-entering-it) says, with three of its fields set: **Prowlarr address**, **Prowlarr config folder** (Prowlarr's appdata folder, usually `/mnt/user/appdata/prowlarr`) and **Prowlarr config file**, `/prowlarr/config.xml`. On Unraid Kinopeer runs as 99:100 rather than 1000, so that's who needs to be able to read the file.

## Updating

Unraid offers updates itself.
