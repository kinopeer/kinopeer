import { describe, expect, it, vi } from 'vitest'
import type { ServerSettings } from '../api/settings'
import { canSetQbittorrentPassword } from './qbittorrentPassword'

const settings = (auth: ServerSettings['auth'], source: ServerSettings['qbittorrent']['source']): ServerSettings => ({
  tmdb: { configured: true, source: 'saved', fallback: null },
  prowlarr: { configured: true, source: 'saved', serverKey: false, address: { source: null } },
  qbittorrent: { configured: true, source, address: { source: null } },
  downloads: null,
  auth,
})

describe('canSetQbittorrentPassword (#800)', () => {
  it('lets the server set it behind its own login, for a login saved from the app', () => {
    expect(canSetQbittorrentPassword(settings({ enabled: true, source: 'saved' }, 'saved'))).toBe(true)
  })

  it.each([
    ['with the server’s login off', settings({ enabled: false }, 'saved')],
    ['for the environment’s login', settings({ enabled: true, source: 'saved' }, 'env')],
    ['before the settings are known', undefined],
  ])('doesn’t on the server %s', (_, answer) => {
    expect(canSetQbittorrentPassword(answer)).toBe(false)
  })

  it('always does in the WebUI build, whose session is qBittorrent’s own', () => {
    vi.stubGlobal('__WEBUI__', true)
    expect(canSetQbittorrentPassword(undefined)).toBe(true)
    expect(canSetQbittorrentPassword(settings({ enabled: false }, 'env'))).toBe(true)
  })
})
