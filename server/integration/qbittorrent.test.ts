import { afterEach, describe, expect, it } from 'vitest'
import {
  QbittorrentError,
  TorrentRefusedError,
  UnauthorizedError,
  getAppVersion,
  getMainData,
  getTorrentTrackers,
  unreachable as whoIsUnreachable,
  getSaveLocations,
  getTorrents,
  setCategory,
  setTorrentLocation,
  toggleFirstLastPiecePrio,
  toggleSequentialDownload,
} from '../../src/api/qbittorrent/client.ts'
import * as client from '../../src/api/qbittorrent/client.ts'
import { TORRENTS, mainData, torrent } from '../../src/test/fixtures.ts'
import { TRACKERS, mainDataDelta } from '../test/fakes.ts'
import { startKinopeer, stopKinopeer } from '../test/integration.ts'

afterEach(stopKinopeer)

type Client = typeof client
/** The client's functions that call qBittorrent: every export that returns a promise. */
type ClientCall = { [K in keyof Client]: Client[K] extends (...args: never[]) => Promise<unknown> ? K : never }[keyof Client]

/** One call of each, so a function added to the client fails to compile until it's here. */
const EVERY_CALL: Record<ClientCall, () => Promise<unknown>> = {
  getAppVersion: () => client.getAppVersion(),
  getTorrents: () => client.getTorrents({ hashes: ['a1'] }),
  getMainData: () => client.getMainData(),
  addTorrents: () => client.addTorrents({ urls: ['magnet:?xt=urn:btih:abc'] }),
  getCategories: () => client.getCategories(),
  getDefaultSavePath: () => client.getDefaultSavePath(),
  getSaveLocations: () => client.getSaveLocations(),
  getRefreshInterval: () => client.getRefreshInterval(),
  getFileSettings: () => client.getFileSettings(),
  getFolderFiles: () => client.getFolderFiles('/downloads'),
  getTorrentFiles: () => client.getTorrentFiles('a1'),
  setFilePriority: () => client.setFilePriority('a1', [0], 0),
  renameFiles: () => client.renameFiles('a1', [{ from: 'Movie.mkv', to: 'Movie (2020)/Movie (2020).mkv' }]),
  exportTorrent: () => client.exportTorrent('a1'),
  startTorrents: () => client.startTorrents(['a1']),
  stopTorrents: () => client.stopTorrents(['a1']),
  setSpeedLimits: () => client.setSpeedLimits(['a1'], { download: 1024, upload: 1024 }),
  toggleSequentialDownload: () => client.toggleSequentialDownload(['a1']),
  toggleFirstLastPiecePrio: () => client.toggleFirstLastPiecePrio(['a1']),
  setCategory: () => client.setCategory(['a1'], ''),
  setAutoManagement: () => client.setAutoManagement(['a1'], true),
  recheckTorrents: () => client.recheckTorrents(['a1']),
  reannounceTorrents: () => client.reannounceTorrents(['a1']),
  setForceStart: () => client.setForceStart(['a1'], true),
  deleteTorrents: () => client.deleteTorrents(['a1'], false),
  setTorrentLocation: () => client.setTorrentLocation(['a1'], '/downloads/other'),
  getFolders: () => client.getFolders(),
  prepareFolder: () => client.prepareFolder('/downloads/new'),
  setDefaultSavePath: () => client.setDefaultSavePath('/downloads/new'),
  setAutoTmm: () => client.setAutoTmm(true),
  setIncompleteApart: () => client.setIncompleteApart(true),
  setIncompleteFolder: () => client.setIncompleteFolder('/downloads/incomplete'),
  createCategory: () => client.createCategory('Anime', '/downloads/anime'),
  removeCategories: () => client.removeCategories(['Movies']),
  setCategoryFolder: () => client.setCategoryFolder({ name: 'Movies', savePath: '/downloads/movies', download_path: '/downloads/incomplete' }, '/downloads/films'),
  getTorrentTrackers: () => client.getTorrentTrackers('a1'),
  toggleSpeedLimitsMode: () => client.toggleSpeedLimitsMode(),
  getSpeedAndQueue: () => client.getSpeedAndQueue(),
  getListenPort: () => client.getListenPort(),
  setSpeedAndQueue: () => client.setSpeedAndQueue({ download: 2_000_000, upload: 0, altDownload: 10_240, altUpload: 10_240, queueing: true, activeDownloads: 5 }),
  addTags: () => client.addTags(['a1'], ['kinopeer:notify']),
  removeTags: () => client.removeTags(['a1'], ['kinopeer:notify']),
}

describe('qBittorrent client through /qbt', () => {
  it.each([false, true])('gets every call the client makes past the bridge to qBittorrent (4.x: %s)', async (legacy) => {
    const { qbittorrent, received } = await startKinopeer({ qbittorrent: { legacy } })
    // Some answer an error from the fake (a hash it has no files for, an endpoint it doesn't
    // model): what counts here is that the bridge sent each one on.
    for (const call of Object.values(EVERY_CALL)) await call().catch(() => {})

    const sent = received.filter(({ url }) => url?.startsWith('/qbt/')).map(({ method, url }) => `${method} ${url!.slice('/qbt'.length)}`)
    expect(sent).toContain(legacy ? 'POST /api/v2/torrents/pause' : 'POST /api/v2/torrents/stop')
    expect(qbittorrent.seen.map(({ method, url }) => `${method} ${url}`).sort()).toEqual(sent.sort())
  })

  it.each([false, true])('reports a torrent qBittorrent refused as such, the way 5.2+ and earlier versions answer (before 5.2: %s)', async (legacy) => {
    const { qbittorrent } = await startKinopeer({ qbittorrent: { legacy } })
    await expect(client.addTorrents({ urls: [`magnet:?xt=urn:btih:${TORRENTS[0].hash}`] })).rejects.toBeInstanceOf(TorrentRefusedError)
    expect(qbittorrent.added).toEqual([])
  })

  it('says what files are in a folder on its machine, and that there’s no such folder, or no such call before 5.0', async () => {
    const { qbittorrent } = await startKinopeer()
    qbittorrent.folders.set('/downloads/Show & Tell 1/Сезон 1/', ['Show E1.mkv', 'E2.mkv.!qB'])
    await expect(client.getFolderFiles('/downloads/Show & Tell 1/Сезон 1/')).resolves.toEqual(['Show E1.mkv', 'E2.mkv.!qB'])
    await expect(client.getFolderFiles('/downloads/Show & Tell 1/.unwanted/')).resolves.toBeUndefined()
    await stopKinopeer()

    const older = await startKinopeer({ qbittorrent: { legacy: true } })
    older.qbittorrent.folders.set('/downloads/', ['Movie.mkv'])
    await expect(client.getFolderFiles('/downloads/')).resolves.toBeUndefined()
  })

  it('reads the version with the session the server holds, which never reaches the browser', async () => {
    const { qbittorrent, cookies } = await startKinopeer()
    await expect(getAppVersion()).resolves.toBe('5.2.4')
    expect(qbittorrent.seen).toEqual([expect.objectContaining({ method: 'GET', url: '/api/v2/app/version', cookie: 'SID=sid1' })])
    expect(cookies.all()).toEqual({})
  })

  it('throws UnauthorizedError when the server has no login and qBittorrent wants one', async () => {
    const { qbittorrent } = await startKinopeer({ env: { QBITTORRENT_USERNAME: undefined, QBITTORRENT_PASSWORD: undefined } })
    await expect(getAppVersion()).rejects.toBeInstanceOf(UnauthorizedError)
    expect(qbittorrent.seen.at(-1)).toMatchObject({ url: '/api/v2/app/version', cookie: undefined })
    expect(qbittorrent.logins()).toBe(0)
  })

  it('throws QbittorrentError with the server’s status when qBittorrent is unreachable or not set up', async () => {
    await startKinopeer({ env: { QBITTORRENT_URL: 'http://127.0.0.1:9' } })
    const unreachable = await getAppVersion().catch((error: unknown) => error)
    expect(unreachable).toBeInstanceOf(QbittorrentError)
    expect(unreachable).not.toBeInstanceOf(UnauthorizedError)
    expect((unreachable as QbittorrentError).status).toBe(502)
    // The bridge marks its failure, so the client blames qBittorrent, not Kinopeer's server.
    expect(whoIsUnreachable(unreachable)).toBe('qbittorrent')

    await startKinopeer({ env: { QBITTORRENT_URL: undefined } })
    const notSetUp = await getAppVersion().catch((error: unknown) => error)
    expect(notSetUp).toMatchObject({ status: 503 })
    expect(whoIsUnreachable(notSetUp)).toBe('qbittorrent')
  })

  it('lists every torrent with no query string', async () => {
    const { qbittorrent } = await startKinopeer()
    await expect(getTorrents()).resolves.toEqual(TORRENTS)
    expect(qbittorrent.seen.map((request) => request.url)).toEqual(['/api/v2/torrents/info'])
  })

  it('syncs the full state first and the delta after its response id', async () => {
    const { qbittorrent } = await startKinopeer()
    await expect(getMainData()).resolves.toEqual(mainData())
    await expect(getMainData(1)).resolves.toEqual(mainDataDelta(TORRENTS, 1))
    expect(qbittorrent.seen.map((request) => request.url)).toEqual(['/api/v2/sync/maindata?rid=0', '/api/v2/sync/maindata?rid=1'])
  })

  it('reads the trackers of one torrent', async () => {
    const { qbittorrent } = await startKinopeer()
    await expect(getTorrentTrackers('a1')).resolves.toEqual(TRACKERS)
    expect(qbittorrent.seen.map((request) => request.url)).toEqual(['/api/v2/torrents/trackers?hash=a1'])
  })

  it('reads the save locations: the categories, the default save path and the preferences that place them', async () => {
    await startKinopeer()
    await expect(getSaveLocations()).resolves.toEqual({
      categories: [
        { name: 'Movies', savePath: '/downloads/movies' },
        { name: 'TV Shows', savePath: '/downloads/tv' },
      ],
      defaultPath: '/downloads',
      categoryPaths: false,
      // qBittorrent 5.2 and later always have subcategories on.
      subcategories: true,
      relocateOnCategoryChange: true,
      downloadPath: false,
    })
  })

  it('changes a torrent’s category, which moves the files of one under automatic management', async () => {
    const { qbittorrent } = await startKinopeer({ qbittorrent: { torrents: [torrent('auto', { auto_tmm: true }), torrent('manual')] } })
    await setCategory(['auto', 'manual'], 'TV Shows')
    expect(qbittorrent.torrents).toMatchObject([
      { hash: 'auto', category: 'TV Shows', save_path: '/downloads/tv' },
      { hash: 'manual', category: 'TV Shows', save_path: '/downloads' },
    ])
    await expect(setCategory(['auto'], 'Gone')).rejects.toMatchObject({ status: 409 })
  })

  it('flips sequential download and first and last pieces first', async () => {
    const { qbittorrent } = await startKinopeer({ qbittorrent: { torrents: [torrent('a', { seq_dl: true })] } })
    await toggleSequentialDownload(['a'])
    await toggleFirstLastPiecePrio(['a'])
    expect(qbittorrent.torrents[0]).toMatchObject({ seq_dl: false, f_l_piece_prio: true })
  })

  it('starts a torrent past the queue, and puts it back under it', async () => {
    const { qbittorrent } = await startKinopeer({ qbittorrent: { torrents: [torrent('a', { state: 'queuedDL' })] } })
    await client.setForceStart(['a'], true)
    expect(qbittorrent.torrents[0].force_start).toBe(true)
    await client.setForceStart(['a'], false)
    expect(qbittorrent.torrents[0].force_start).toBe(false)
  })

  it('moves a torrent’s files', async () => {
    const { qbittorrent } = await startKinopeer()
    await setTorrentLocation([TORRENTS[0].hash], '/media/movies')
    expect(qbittorrent.torrents[0].save_path).toBe('/media/movies')
  })

  it('passes on qBittorrent’s refusal of a folder it can’t create', async () => {
    await startKinopeer()
    await expect(setTorrentLocation([TORRENTS[0].hash], '/unmakeable/movies')).rejects.toMatchObject({ status: 409 })
  })

  it('changes the default save path and a category’s folder, and reads them back', async () => {
    const { qbittorrent } = await startKinopeer()
    await client.setDefaultSavePath('/media/downloads')
    await client.setCategoryFolder({ name: 'Movies', savePath: '/downloads/movies' }, '')
    await expect(client.getFolders()).resolves.toMatchObject({
      defaultPath: '/media/downloads',
      categories: [
        { name: 'Movies', savePath: '' },
        { name: 'TV Shows', savePath: '/downloads/tv' },
      ],
      relocateOnDefaultPathChange: false,
      relocateOnCategoryPathChange: false,
    })
    expect(qbittorrent.savePath()).toBe('/media/downloads')
  })

  it('turns automatic management for new torrents on and off, and reads it back', async () => {
    await startKinopeer()
    await expect(client.getFolders()).resolves.toMatchObject({ autoTmm: false, categoryPaths: false })
    await client.setAutoTmm(true)
    await expect(client.getFolders()).resolves.toMatchObject({ autoTmm: true, categoryPaths: true })
    await client.setAutoTmm(false)
    await expect(client.getFolders()).resolves.toMatchObject({ autoTmm: false, categoryPaths: false })
  })

  it('keeps incomplete torrents apart and changes their folder, and reads both back', async () => {
    await startKinopeer()
    await expect(client.getFolders()).resolves.toMatchObject({ downloadPath: false, incompleteFolder: '/downloads/temp' })
    await client.setIncompleteApart(true)
    await client.setIncompleteFolder('/downloads/incomplete')
    await expect(client.getFolders()).resolves.toMatchObject({ downloadPath: true, incompleteFolder: '/downloads/incomplete' })
    await client.setIncompleteApart(false)
    await expect(client.getFolders()).resolves.toMatchObject({ downloadPath: false, incompleteFolder: '/downloads/incomplete' })
  })

  it('creates and deletes categories, and passes on the refusal of a taken name', async () => {
    await startKinopeer()
    await client.createCategory('Anime', '/downloads/anime')
    await expect(client.createCategory('Anime', '')).rejects.toMatchObject({ status: 409 })
    await client.removeCategories(['Movies', 'TV Shows'])
    await expect(client.getFolders()).resolves.toMatchObject({ categories: [{ name: 'Anime', savePath: '/downloads/anime' }] })
  })

  it('has qBittorrent create a folder, moving no torrent, and says when it can’t', async () => {
    const { qbittorrent } = await startKinopeer()
    await client.prepareFolder('/downloads/new')
    expect(qbittorrent.torrents.map(({ save_path }) => save_path)).toEqual(TORRENTS.map(({ save_path }) => save_path))
    await expect(client.prepareFolder('/unmakeable/movies')).rejects.toMatchObject({ status: 409 })
  })

  it('reports a lost session on a move when the server has no login', async () => {
    await startKinopeer({ env: { QBITTORRENT_USERNAME: undefined, QBITTORRENT_PASSWORD: undefined } })
    await expect(setTorrentLocation([TORRENTS[0].hash], '/media/movies')).rejects.toBeInstanceOf(UnauthorizedError)
  })
})
