import { PEER_URL, seedTorrent, waitForQbittorrent } from './qbittorrent.ts'

/** Before the journeys: both qBittorrents answering, the first with the torrent Downloads shows. */
export default async function setup(): Promise<void> {
  await waitForQbittorrent()
  await waitForQbittorrent(PEER_URL)
  await seedTorrent()
}
