# Install on CasaOS and ZimaOS

[All the ways to install](README.md)

CasaOS installs a Docker Compose file as a custom app:

1. On the dashboard, press **+** next to **Apps** → **Install a customized app**, then the import icon at the top right.
2. On the **Docker Compose** tab, paste the Compose file from step 1 of [Install next to your own qBittorrent and Prowlarr](own-services.md), press **Submit**, then **Install**. CasaOS imports only the first service of a file, and Kinopeer's is the only one.
3. Open Kinopeer at `http://<your CasaOS>:8797` and go on from step 2 of that page.

ZimaOS installs apps from your own Docker Compose file too, and the same file and addresses apply.

## CasaOS's own qBittorrent and Prowlarr apps

The apps from CasaOS's App Store answer at `http://<your CasaOS>:8181` and `http://<your CasaOS>:9696`. qBittorrent's login is `admin` with the temporary password in its log, until you set one of your own when Kinopeer offers to.

To have Kinopeer read Prowlarr's key itself, add to the Compose file, under `kinopeer:`:

```yaml
    environment:
      PROWLARR_URL: http://<your CasaOS>:9696
      PROWLARR_CONFIG_XML: /prowlarr/config.xml
```

and under its `volumes:`, `- /DATA/AppData/prowlarr/config:/prowlarr:ro`.
