import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ProxySignInError } from '../fetchKinopeer'
import { sharedRequests } from '../../logic/sharedRequests'
import { timeoutReason } from '../../logic/withTimeout'
import {
  APP_VERSION_FRESH_MS,
  APP_VERSION_KEY,
  BRIDGE_HEADER,
  FAILURE_HEADER,
  SOURCE_HEADER,
  KinopeerUnreachableError,
  NoAddressError,
  QbittorrentError,
  UnauthorizedError,
  addTorrents,
  TorrentFileUnreadableError,
  TorrentRefusedError,
  deleteTorrents,
  getAppVersion,
  getCategories,
  createCategory,
  getDefaultSavePath,
  getFolders,
  getMainData,
  getRefreshInterval,
  getSaveLocations,
  getFileSettings,
  getFolderFiles,
  getTorrentFiles,
  getTorrentTrackers,
  getTorrents,
  temporaryName,
  torrentFile,
  prepareFolder,
  reannounceTorrents,
  removeCategories,
  recheckTorrents,
  setAutoManagement,
  setCategory,
  setCategoryFolder,
  setAutoTmm,
  setIncompleteApart,
  setIncompleteFolder,
  getSpeedAndQueue,
  getListenPort,
  setSpeedAndQueue,
  setDefaultSavePath,
  setFilePriority,
  setForceStart,
  setSpeedLimits,
  setTorrentLocation,
  startTorrents,
  stopTorrents,
  toggleFirstLastPiecePrio,
  toggleSequentialDownload,
  toggleSpeedLimitsMode,
  unreachable,
} from './client'

let fetchMock: Mock<typeof fetch>

/** An answer of the bridge, with its mark. */
function respond(body: string, status = 200) {
  fetchMock.mockResolvedValueOnce(new Response(status === 204 ? null : body, { status, headers: { [BRIDGE_HEADER]: '1' } }))
}

function lastCall() {
  const [url, init] = fetchMock.mock.calls.at(-1)!
  return { url: String(url), init: init! }
}

beforeEach(() => {
  fetchMock = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchMock)
})

describe('getTorrents', () => {
  it('encodes the query and joins hashes with a pipe', async () => {
    respond('[{"hash":"abc","name":"Dune"}]')
    const torrents = await getTorrents({ filter: 'downloading', sort: 'added_on', reverse: true, hashes: ['a', 'b'] })

    expect(torrents).toEqual([{ hash: 'abc', name: 'Dune' }])
    const url = new URL(lastCall().url, 'http://localhost')
    expect(url.pathname).toBe('/qbt/api/v2/torrents/info')
    expect(lastCall().init).toMatchObject({ credentials: 'same-origin', redirect: 'manual' })
    expect(Object.fromEntries(url.searchParams)).toEqual({
      filter: 'downloading',
      sort: 'added_on',
      reverse: 'true',
      hashes: 'a|b',
    })
  })
})

describe('getTorrents and the temporary torrents', () => {
  const list = [
    { hash: 'a', name: 'Show' },
    { hash: 't', name: temporaryName('a'), tags: 'mine, kinopeer:temporary' },
    // Its torrent is gone, so nothing but the list would lead anybody to it.
    { hash: 'left', name: temporaryName('gone'), tags: 'kinopeer:temporary' },
    { hash: 'named', name: 'Show 2', tags: 'kinopeer:temporary' },
    { hash: 'tagless', name: temporaryName('a'), tags: 'kinopeer:temporary2' },
  ]

  it('leaves out the ones of a torrent that’s there', async () => {
    respond(JSON.stringify(list))
    expect((await getTorrents()).map((torrent) => torrent.hash)).toEqual(['a', 'left', 'named', 'tagless'])
  })

  it('gives them when asked, without passing that on to qBittorrent', async () => {
    respond(JSON.stringify(list))
    expect(await getTorrents({ temporary: true })).toHaveLength(5)
    expect(fetchMock.mock.lastCall?.[0]).toBe('/qbt/api/v2/torrents/info')
  })
})

describe('getFolderFiles', () => {
  it('is the names of the files in the folder', async () => {
    respond(JSON.stringify(['/downloads/Show 1/a.mkv', '/downloads/Show 1/b.mkv.!qB']))
    expect(await getFolderFiles('/downloads/Show 1/')).toEqual(['a.mkv', 'b.mkv.!qB'])
    expect(fetchMock.mock.lastCall?.[0]).toBe('/qbt/api/v2/app/getDirectoryContent?dirPath=%2Fdownloads%2FShow+1%2F&mode=files')
  })

  it('isn’t known for a folder that isn’t there, or a qBittorrent without the call (4.x), and passes on any other failure', async () => {
    respond('Not Found', 404)
    expect(await getFolderFiles('/downloads/')).toBeUndefined()
    respond('', 500)
    await expect(getFolderFiles('/downloads/')).rejects.toMatchObject({ status: 500 })
  })
})

describe('getFileSettings', () => {
  it('reads what the deletion of files needs, off where qBittorrent doesn’t say', async () => {
    respond(JSON.stringify({ incomplete_files_ext: true, torrent_content_remove_option: 'MoveToTrash' }))
    expect(await getFileSettings()).toEqual({ incompleteExtension: true, toTrash: true })
    respond(JSON.stringify({ incomplete_files_ext: false, torrent_content_remove_option: 'Delete' }))
    expect(await getFileSettings()).toEqual({ incompleteExtension: false, toTrash: false })
    respond('{}')
    expect(await getFileSettings()).toEqual({ incompleteExtension: false, toTrash: false })
  })
})

describe('addTorrents', () => {
  it('adds a torrent whose files are there already, under a name, unchecked and with nothing moved', async () => {
    respond('Ok.')
    await addTorrents({ files: [torrentFile(new Uint8Array([1, 2]), 'made.torrent')], name: 'Kinopeer 1', savePath: '/downloads/', inPlace: true })
    const form = fetchMock.mock.lastCall?.[1]?.body as FormData
    expect(form.get('torrents')).toMatchObject({ name: 'made.torrent', size: 2 })
    expect(Object.fromEntries([...form].filter(([key]) => key !== 'torrents'))).toEqual({
      rename: 'Kinopeer 1',
      savepath: '/downloads/',
      skip_checking: 'true',
      seedMode: 'true',
      contentLayout: 'NoSubfolder',
      autoTMM: 'false',
      useDownloadPath: 'false',
    })
  })

  it('posts files, links and options as multipart form data', async () => {
    respond('Ok.')
    const file = new File([new Uint8Array([100, 101])], 'dune.torrent')
    await addTorrents({ files: [file], urls: ['magnet:?xt=urn:btih:abc', 'https://x/y.torrent'], tags: ['tmdb:movie:438631'], category: 'Movies', stopped: true })

    const { url, init } = lastCall()
    expect(url).toBe('/qbt/api/v2/torrents/add')
    expect(init.method).toBe('POST')
    const form = init.body as FormData
    expect((form.get('torrents') as File).name).toBe('dune.torrent')
    expect(form.get('urls')).toBe('magnet:?xt=urn:btih:abc\nhttps://x/y.torrent')
    expect(form.get('tags')).toBe('tmdb:movie:438631')
    expect(form.get('category')).toBe('Movies')
    expect(form.get('stopped')).toBe('true')
    expect(form.get('paused')).toBe('true')
    expect(form.has('savepath')).toBe(false)
    for (const key of ['rename', 'skip_checking', 'seedMode', 'contentLayout']) expect(form.has(key)).toBe(false)
    expect(form.has('stopCondition')).toBe(false)
    expect(form.has('sequentialDownload')).toBe(false)
    expect(form.has('firstLastPiecePrio')).toBe(false)
  })

  it('sends the queue and piece order options', async () => {
    respond('Ok.')
    await addTorrents({
      urls: ['magnet:?xt=urn:btih:abc'],
      savePath: '/data/tv',
      sequentialDownload: true,
      firstLastPiecePrio: true,
      addToTopOfQueue: true,
    })
    const form = lastCall().init.body as FormData
    expect(form.get('savepath')).toBe('/data/tv')
    expect(form.get('sequentialDownload')).toBe('true')
    expect(form.get('firstLastPiecePrio')).toBe('true')
    expect(form.get('addToTopOfQueue')).toBe('true')
  })

  it('reports a torrent qBittorrent refused, as 5.1 and earlier answer', async () => {
    respond('Fails.')
    await expect(addTorrents({ urls: ['magnet:?xt=urn:btih:abc'] })).rejects.toBeInstanceOf(TorrentRefusedError)
  })

  it('reports a torrent qBittorrent refused, as 5.2 and later answer', async () => {
    respond('', 409)
    await expect(addTorrents({ urls: ['magnet:?xt=urn:btih:abc'] })).rejects.toBeInstanceOf(TorrentRefusedError)
  })

  it('tells a .torrent file qBittorrent couldn’t read from its other refusals', async () => {
    respond("Error: 'x.torrent' is not a valid torrent file.", 415)
    await expect(addTorrents({ files: [new File(['<html>'], 'x.torrent')] })).rejects.toBeInstanceOf(TorrentFileUnreadableError)
    respond('', 409)
    await expect(addTorrents({ files: [new File(['d'], 'x.torrent')] })).rejects.not.toBeInstanceOf(TorrentFileUnreadableError)
  })

  it('passes on any other failure of an add as it is', async () => {
    respond('', 500)
    const failed = await addTorrents({ urls: ['magnet:?xt=urn:btih:abc'] }).catch((error: unknown) => error)
    expect(failed).toBeInstanceOf(QbittorrentError)
    expect(failed).not.toBeInstanceOf(TorrentRefusedError)
    // A 409 or a 415 from something in front of Kinopeer's server, without the bridge's mark, is no refusal.
    for (const status of [409, 415]) {
      fetchMock.mockResolvedValueOnce(new Response('', { status }))
      await expect(addTorrents({ urls: ['magnet:?xt=urn:btih:abc'] })).rejects.toBeInstanceOf(KinopeerUnreachableError)
    }
  })
})

describe('what a screen can cancel', () => {
  const { signal } = new AbortController()

  it.each([
    { name: 'getAppVersion', read: () => getAppVersion(signal), requests: 1 },
    { name: 'getCategories', read: () => getCategories(signal), requests: 1 },
    { name: 'getDefaultSavePath', read: () => getDefaultSavePath(signal), requests: 1 },
    { name: 'getMainData', read: () => getMainData(0, signal), requests: 1 },
    { name: 'getSaveLocations', read: () => getSaveLocations(signal), requests: 3 },
    { name: 'getFolders', read: () => getFolders(signal), requests: 2 },
    { name: 'getTorrents', read: () => getTorrents({ hashes: ['abc'] }, signal), requests: 1, body: '[]' },
    { name: 'getFolderFiles', read: () => getFolderFiles('/downloads', signal), requests: 1, body: '[]' },
    { name: 'getFileSettings', read: () => getFileSettings(signal), requests: 1 },
    { name: 'getTorrentTrackers', read: () => getTorrentTrackers('abc', signal), requests: 1 },
  ])('$name hands the signal to every request', async ({ read, requests, body = '{}' }) => {
    // The version getSaveLocations reads is the page's shared answer, which sharedRequests cancels.
    sharedRequests.set(APP_VERSION_KEY, '5.0.4')
    fetchMock.mockImplementation(async () => new Response(body))
    await read()

    expect(fetchMock).toHaveBeenCalledTimes(requests)
    for (const [, init] of fetchMock.mock.calls) expect(init?.signal).toBe(signal)
  })
})

describe('save locations', () => {
  it('lists categories and the default save path', async () => {
    respond(JSON.stringify({ Movies: { name: 'Movies', savePath: '/data/movies' }, TV: { name: 'TV', savePath: '' } }))
    await expect(getCategories()).resolves.toEqual([
      { name: 'Movies', savePath: '/data/movies' },
      { name: 'TV', savePath: '' },
    ])
    expect(lastCall().url).toBe('/qbt/api/v2/torrents/categories')

    respond('/downloads\n')
    await expect(getDefaultSavePath()).resolves.toBe('/downloads')
  })
})

describe('torrent files', () => {
  it('lists files and sets priorities', async () => {
    respond(JSON.stringify([{ index: 0, name: 'a.mkv', size: 1, progress: 0, priority: 1 }]))
    await expect(getTorrentFiles('h1')).resolves.toHaveLength(1)
    expect(lastCall().url).toBe('/qbt/api/v2/torrents/files?hash=h1')

    respond('')
    await setFilePriority('h1', [1, 3], 0)
    expect(String(lastCall().init.body)).toBe('hash=h1&id=1%7C3&priority=0')
  })

  it('skips an empty priority change', async () => {
    await setFilePriority('h1', [], 0)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('setSpeedLimits', () => {
  it('sends both limits at once rather than one after the other', async () => {
    fetchMock.mockReturnValueOnce(new Promise(() => {}))
    respond('')
    void setSpeedLimits(['a'], { download: 1_000_000, upload: 1_000_000 })
    // Two calls while the first never answers: the upload request didn't wait for it.
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
  })

  it('fails only once both requests are over, so the caller never refreshes with one still in flight', async () => {
    respond('Bad', 500)
    let answerUpload!: (response: Response) => void
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (answerUpload = resolve)))
    let settled = false
    const saving = setSpeedLimits(['a'], { download: 1_000_000, upload: 1_000_000 }).finally(() => (settled = true))
    saving.catch(() => {})
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    // A macrotask tick runs every pending microtask, so a rejection that didn't wait for the upload
    // request would have settled the promise by now.
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(settled).toBe(false)
    answerUpload(new Response(''))
    await expect(saving).rejects.toThrow('qBittorrent responded 500')
  })

  it('sets the download and the upload limit in bytes/s', async () => {
    respond('')
    respond('')
    await setSpeedLimits(['a', 'b'], { download: 2_000_000, upload: 0 })
    const [download, upload] = fetchMock.mock.calls.map(([url, init]) => [String(url), String(init!.body)])
    expect(download).toEqual(['/qbt/api/v2/torrents/setDownloadLimit', 'hashes=a%7Cb&limit=2000000'])
    expect(upload).toEqual(['/qbt/api/v2/torrents/setUploadLimit', 'hashes=a%7Cb&limit=0'])
  })

  it('leaves a limit that is left out as it is', async () => {
    respond('')
    await setSpeedLimits(['a'], { upload: 1_000_000 })
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual(['/qbt/api/v2/torrents/setUploadLimit'])
  })
})

describe('startTorrents', () => {
  it('uses /torrents/start, falling back to /torrents/resume on qBittorrent 4', async () => {
    respond('')
    await startTorrents(['a', 'b'])
    expect(lastCall().url).toBe('/qbt/api/v2/torrents/start')
    expect(String(lastCall().init.body)).toBe('hashes=a%7Cb')

    respond('Not Found', 404)
    respond('')
    await startTorrents(['a'])
    expect(lastCall().url).toBe('/qbt/api/v2/torrents/resume')
  })
})

describe('stopTorrents', () => {
  it('uses /torrents/stop, falling back to /torrents/pause on qBittorrent 4', async () => {
    respond('')
    await stopTorrents(['a'])
    expect(lastCall().url).toBe('/qbt/api/v2/torrents/stop')
    expect(String(lastCall().init.body)).toBe('hashes=a')

    respond('Not Found', 404)
    respond('')
    await stopTorrents(['a'])
    expect(lastCall().url).toBe('/qbt/api/v2/torrents/pause')
  })
})

describe('setForceStart', () => {
  it('posts the hashes and the value to set, on or off', async () => {
    respond('')
    await setForceStart(['a', 'b'], true)
    expect(lastCall().url).toBe('/qbt/api/v2/torrents/setForceStart')
    expect(lastCall().init.method).toBe('POST')
    expect(String(lastCall().init.body)).toBe('hashes=a%7Cb&value=true')
    respond('')
    await setForceStart(['a'], false)
    expect(String(lastCall().init.body)).toBe('hashes=a&value=false')
  })
})

describe('recheckTorrents and reannounceTorrents', () => {
  it('post the hashes joined with a pipe', async () => {
    respond('')
    await recheckTorrents(['a', 'b'])
    expect(lastCall().url).toBe('/qbt/api/v2/torrents/recheck')
    expect(lastCall().init.method).toBe('POST')
    expect(String(lastCall().init.body)).toBe('hashes=a%7Cb')

    respond('')
    await reannounceTorrents(['a'])
    expect(lastCall().url).toBe('/qbt/api/v2/torrents/reannounce')
    expect(lastCall().init.method).toBe('POST')
    expect(String(lastCall().init.body)).toBe('hashes=a')
  })
})

describe('toggleSequentialDownload and toggleFirstLastPiecePrio', () => {
  it('post the hashes joined with a pipe', async () => {
    respond('')
    await toggleSequentialDownload(['a', 'b'])
    expect(lastCall().url).toBe('/qbt/api/v2/torrents/toggleSequentialDownload')
    expect(lastCall().init.method).toBe('POST')
    expect(String(lastCall().init.body)).toBe('hashes=a%7Cb')

    respond('')
    await toggleFirstLastPiecePrio(['a'])
    expect(lastCall().url).toBe('/qbt/api/v2/torrents/toggleFirstLastPiecePrio')
    expect(lastCall().init.method).toBe('POST')
    expect(String(lastCall().init.body)).toBe('hashes=a')
  })
})

describe('setCategory', () => {
  it('posts the hashes and the category, empty for none', async () => {
    respond('')
    await setCategory(['a', 'b'], 'TV Shows')
    expect(lastCall().url).toBe('/qbt/api/v2/torrents/setCategory')
    expect(lastCall().init.method).toBe('POST')
    expect(String(lastCall().init.body)).toBe('hashes=a%7Cb&category=TV+Shows')

    respond('')
    await setCategory(['a'], '')
    expect(String(lastCall().init.body)).toBe('hashes=a&category=')
  })

  it('reports a category qBittorrent doesn’t have', async () => {
    respond('Incorrect category name', 409)
    await expect(setCategory(['a'], 'Gone')).rejects.toMatchObject({ status: 409 })
  })
})

describe('setAutoManagement', () => {
  it('posts the hashes and the value to set, on or off', async () => {
    respond('')
    await setAutoManagement(['a', 'b'], true)
    expect(lastCall().url).toBe('/qbt/api/v2/torrents/setAutoManagement')
    expect(lastCall().init.method).toBe('POST')
    expect(String(lastCall().init.body)).toBe('hashes=a%7Cb&enable=true')

    respond('')
    await setAutoManagement(['a'], false)
    expect(String(lastCall().init.body)).toBe('hashes=a&enable=false')
  })
})

describe('deleteTorrents', () => {
  it('posts the hashes and whether to delete files', async () => {
    respond('')
    await deleteTorrents(['a', 'b'], true)
    expect(lastCall().url).toBe('/qbt/api/v2/torrents/delete')
    expect(lastCall().init.method).toBe('POST')
    expect(String(lastCall().init.body)).toBe('hashes=a%7Cb&deleteFiles=true')
  })
})

describe('getAppVersion', () => {
  it("reads qBittorrent's version without its \"v\", as Kinopeer and Prowlarr write theirs", async () => {
    respond('v5.0.4\n')
    await expect(getAppVersion()).resolves.toBe('5.0.4')
    expect(lastCall().url).toBe('/qbt/api/v2/app/version')
  })

  it('says the server has no address for qBittorrent when the bridge marks its answer so', async () => {
    fetchMock.mockResolvedValueOnce(new Response('qBittorrent has no address', { status: 503, headers: { [BRIDGE_HEADER]: 'no-address' } }))
    const error = await getAppVersion().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(NoAddressError)
    expect(unreachable(error)).toBe('qbittorrent')
    // Any other failure of the bridge is qBittorrent's.
    respond('', 503)
    await expect(getAppVersion()).rejects.not.toBeInstanceOf(NoAddressError)
  })

  it('passes on where qBittorrent sees Kinopeer when it asks for a login (#509)', async () => {
    const asked = (source?: string) =>
      new Response('Forbidden', { status: 403, headers: { [BRIDGE_HEADER]: '1', ...(source && { [SOURCE_HEADER]: source }) } })
    fetchMock.mockResolvedValueOnce(asked('172.18.0.5 172.18.0.0/16'))
    const error = await getAppVersion().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(UnauthorizedError)
    expect((error as UnauthorizedError).source).toEqual({ address: '172.18.0.5', subnet: '172.18.0.0/16' })
    fetchMock.mockResolvedValueOnce(asked())
    expect(((await getAppVersion().catch((caught: unknown) => caught)) as UnauthorizedError).source).toBeUndefined()
  })

  it('takes the bridge’s 401 for a login asked, as its 403', async () => {
    fetchMock.mockResolvedValueOnce(new Response('Unauthorized', { status: 401, headers: { [BRIDGE_HEADER]: '1' } }))
    await expect(getAppVersion()).rejects.toBeInstanceOf(UnauthorizedError)
  })

  it('passes on why qBittorrent didn’t answer the bridge, where the server could tell (#508)', async () => {
    const failed = (failure?: string) =>
      new Response('qBittorrent is unreachable', { status: 502, headers: { [BRIDGE_HEADER]: '1', ...(failure && { [FAILURE_HEADER]: failure }) } })
    fetchMock.mockResolvedValueOnce(failed('timeout'))
    await expect(getAppVersion()).rejects.toMatchObject({ status: 502, failure: 'timeout' })
    for (const failure of [undefined, 'solar-flare']) {
      fetchMock.mockResolvedValueOnce(failed(failure))
      const error = await getAppVersion().catch((caught: unknown) => caught)
      expect(error, failure).toMatchObject({ status: 502 })
      expect((error as QbittorrentError).failure, failure).toBeUndefined()
    }
  })
})

describe('setTorrentLocation', () => {
  it('posts the hashes and the new folder', async () => {
    respond('')
    await setTorrentLocation(['a', 'b'], '/downloads/Movies')
    expect(lastCall().url).toBe('/qbt/api/v2/torrents/setLocation')
    expect(lastCall().init.method).toBe('POST')
    expect(String(lastCall().init.body)).toBe('hashes=a%7Cb&location=%2Fdownloads%2FMovies')
  })

  it('reports a 403 as a lost session, with no second request', async () => {
    respond('', 403)
    await expect(setTorrentLocation(['a'], '/root')).rejects.toBeInstanceOf(UnauthorizedError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('the folders Settings changes', () => {
  it('has qBittorrent create a folder through Move files’ call for no torrents, never all of them', async () => {
    respond('')
    await prepareFolder('/downloads/new')
    expect(lastCall().url).toBe('/qbt/api/v2/torrents/setLocation')
    const params = new URLSearchParams(String(lastCall().init.body))
    expect(params.get('hashes')).toBe('')
    expect(params.get('location')).toBe('/downloads/new')
  })

  it('reports a folder qBittorrent can’t create as its 409', async () => {
    respond('Cannot make save path', 409)
    await expect(prepareFolder('/root/new')).rejects.toMatchObject({ status: 409 })
  })

  it('creates a category with its folder, and passes on qBittorrent’s refusal of its name', async () => {
    respond('')
    await createCategory('Anime', '/downloads/anime')
    expect(lastCall().url).toBe('/qbt/api/v2/torrents/createCategory')
    expect(lastCall().init.method).toBe('POST')
    expect(Object.fromEntries(new URLSearchParams(String(lastCall().init.body)))).toEqual({ category: 'Anime', savePath: '/downloads/anime' })
    respond('Unable to create category', 409)
    await expect(createCategory('Anime', '')).rejects.toMatchObject({ status: 409 })
  })

  it('deletes categories in one call, a name a line', async () => {
    respond('')
    await removeCategories(['Movies', 'Movies/HD'])
    expect(lastCall().url).toBe('/qbt/api/v2/torrents/removeCategories')
    expect(lastCall().init.method).toBe('POST')
    expect(new URLSearchParams(String(lastCall().init.body)).get('categories')).toBe('Movies\nMovies/HD')
  })

  it('sets the default save path as the only preference sent', async () => {
    respond('')
    await setDefaultSavePath('/media/downloads')
    expect(lastCall().url).toBe('/qbt/api/v2/app/setPreferences')
    expect(lastCall().init.method).toBe('POST')
    expect(String(lastCall().init.body)).toBe(new URLSearchParams({ json: '{"save_path":"/media/downloads"}' }).toString())
  })

  it.each([true, false])('sets automatic management for new torrents to %s as the only preference sent', async (enabled) => {
    respond('')
    await setAutoTmm(enabled)
    expect(lastCall().url).toBe('/qbt/api/v2/app/setPreferences')
    expect(lastCall().init.method).toBe('POST')
    expect(String(lastCall().init.body)).toBe(new URLSearchParams({ json: JSON.stringify({ auto_tmm_enabled: enabled }) }).toString())
  })

  it.each([true, false])('keeps incomplete torrents apart, %s, as the only preference sent', async (on) => {
    respond('')
    await setIncompleteApart(on)
    expect(lastCall().url).toBe('/qbt/api/v2/app/setPreferences')
    expect(lastCall().init.method).toBe('POST')
    expect(String(lastCall().init.body)).toBe(new URLSearchParams({ json: JSON.stringify({ temp_path_enabled: on }) }).toString())
  })

  it('sets the folder for incomplete torrents as the only preference sent', async () => {
    respond('')
    await setIncompleteFolder('/downloads/temp')
    expect(lastCall().url).toBe('/qbt/api/v2/app/setPreferences')
    expect(lastCall().init.method).toBe('POST')
    expect(String(lastCall().init.body)).toBe(new URLSearchParams({ json: '{"temp_path":"/downloads/temp"}' }).toString())
  })

  it('reads the speed limits from the preferences, no limit (0 or -1, none sent or not a number) as 0', async () => {
    respond(JSON.stringify({ dl_limit: 2_000_000, up_limit: -1, alt_dl_limit: 10_240, alt_up_limit: '5', web_ui_username: 'admin' }))
    await expect(getSpeedAndQueue()).resolves.toMatchObject({ download: 2_000_000, upload: 0, altDownload: 10_240, altUpload: 0 })
    expect(lastCall().url).toBe('/qbt/api/v2/app/preferences')
  })

  it('reads the queue from the same preferences', async () => {
    respond(JSON.stringify({ queueing_enabled: false, max_active_downloads: 3, max_active_uploads: -1, max_active_torrents: 0 }))
    await expect(getSpeedAndQueue()).resolves.toEqual({
      download: 0,
      upload: 0,
      altDownload: 0,
      altUpload: 0,
      queueing: false,
      activeDownloads: 3,
      activeUploads: -1,
      activeTorrents: 0,
    })
  })

  it('reads a queue qBittorrent doesn’t report as on, and a count that isn’t a number of 0 or more as none', async () => {
    respond(JSON.stringify({ max_active_downloads: '3', max_active_torrents: -2 }))
    await expect(getSpeedAndQueue()).resolves.toMatchObject({ queueing: true, activeDownloads: -1, activeTorrents: -1 })
  })

  it('reads the port qBittorrent listens at, 0 for a new one at every start (#799)', async () => {
    respond(JSON.stringify({ listen_port: 51413 }))
    await expect(getListenPort()).resolves.toBe(51413)
    expect(lastCall().url).toBe('/qbt/api/v2/app/preferences')
    respond(JSON.stringify({ listen_port: 0 }))
    await expect(getListenPort()).resolves.toBe(0)
  })

  it('has no port where qBittorrent’s preferences don’t say one', async () => {
    respond(JSON.stringify({ listen_port: '51413' }))
    await expect(getListenPort()).resolves.toBeUndefined()
  })

  it('sets the queue in one call, -1 for no limit', async () => {
    respond('')
    await setSpeedAndQueue({ queueing: true, activeDownloads: 5, activeUploads: -1, activeTorrents: 8 })
    expect(JSON.parse(new URLSearchParams(String(lastCall().init.body)).get('json') ?? '')).toEqual({
      queueing_enabled: true,
      max_active_downloads: 5,
      max_active_uploads: -1,
      max_active_torrents: 8,
    })
  })

  it('sets only the speed limits given, in one call', async () => {
    respond('')
    await setSpeedAndQueue({ upload: 0, altDownload: 5_000_000 })
    expect(lastCall().url).toBe('/qbt/api/v2/app/setPreferences')
    expect(lastCall().init.method).toBe('POST')
    expect(String(lastCall().init.body)).toBe(new URLSearchParams({ json: '{"up_limit":0,"alt_dl_limit":5000000}' }).toString())
    // Each limit under its own preference.
    respond('')
    await setSpeedAndQueue({ download: 1, upload: 2, altDownload: 3, altUpload: 4 })
    expect(JSON.parse(new URLSearchParams(String(lastCall().init.body)).get('json') ?? '')).toEqual({ dl_limit: 1, up_limit: 2, alt_dl_limit: 3, alt_up_limit: 4 })
  })

  it.each([
    ['its own incomplete folder', '/downloads/incomplete', { downloadPathEnabled: 'true', downloadPath: '/downloads/incomplete' }],
    ['qBittorrent’s default incomplete folder', '', { downloadPathEnabled: 'true', downloadPath: '' }],
    ['no incomplete folder', false as const, { downloadPathEnabled: 'false' }],
    ['qBittorrent’s own setting', null, {}],
    ['nothing said about it (before 4.4)', undefined, {}],
  ])('sets a category’s folder, sending back %s, which qBittorrent before 5.3 would otherwise reset', async (_, downloadPath, sent) => {
    respond('')
    await setCategoryFolder({ name: 'Movies', savePath: '/downloads/movies', download_path: downloadPath }, '/media/films')
    expect(lastCall().url).toBe('/qbt/api/v2/torrents/editCategory')
    expect(Object.fromEntries(new URLSearchParams(String(lastCall().init.body)))).toEqual({ category: 'Movies', savePath: '/media/films', ...sent })
  })
})

describe('getFolders', () => {
  const answer = (preferences: string, categories = '{"TV":{"name":"TV","savePath":""},"Movies":{"name":"Movies","savePath":"/m"}}') =>
    async (url: string | URL | Request) => {
      const path = String(url)
      if (path.endsWith('/torrents/categories')) return new Response(categories, { status: categories ? 200 : 500, headers: { [BRIDGE_HEADER]: '1' } })
      if (path.endsWith('/app/preferences')) return new Response(preferences, { status: preferences ? 200 : 500, headers: { [BRIDGE_HEADER]: '1' } })
      return new Response('v5.0.4')
    }

  it('reads the default save path from the preferences, with the categories and what a change of either does', async () => {
    fetchMock.mockImplementation(
      answer(
        '{"save_path":"/downloads","auto_tmm_enabled":true,"save_path_changed_tmm_enabled":true,"category_changed_tmm_enabled":false,"temp_path_enabled":true,"temp_path":"/downloads/temp"}',
      ),
    )
    expect(await getFolders()).toEqual({
      categories: [
        { name: 'Movies', savePath: '/m' },
        { name: 'TV', savePath: '' },
      ],
      defaultPath: '/downloads',
      categoryPaths: true,
      subcategories: true,
      relocateOnCategoryChange: true,
      downloadPath: true,
      relocateOnDefaultPathChange: true,
      relocateOnCategoryPathChange: false,
      autoTmm: true,
      categoryPathsInManualMode: false,
      subcategoryTree: true,
      incompleteFolder: '/downloads/temp',
    })
    expect(fetchMock.mock.calls.map(([url]) => String(url))).not.toContain('/qbt/api/v2/app/defaultSavePath')
  })

  it('reads new torrents as in manual mode unless qBittorrent says otherwise, its default', async () => {
    fetchMock.mockImplementation(answer('{"save_path":"/downloads","use_category_paths_in_manual_mode":true}'))
    expect(await getFolders()).toMatchObject({ autoTmm: false, categoryPaths: true, categoryPathsInManualMode: true })
  })

  it.each([
    ['off, as up to 5.1 by default', '{"save_path":"/downloads","use_subcategories":false}', false],
    ['on', '{"save_path":"/downloads","use_subcategories":true}', true],
    ['not reported, as from 5.2, where they’re always on', '{"save_path":"/downloads"}', true],
  ])('reads qBittorrent’s subcategories as %s', async (_, preferences, on) => {
    fetchMock.mockImplementation(answer(preferences))
    expect(await getFolders()).toMatchObject({ subcategoryTree: on })
  })

  it('switches torrents to manual mode on a change unless qBittorrent says it relocates them, its default', async () => {
    fetchMock.mockImplementation(answer('{"save_path":"/downloads","category_changed_tmm_enabled":true}'))
    expect(await getFolders()).toMatchObject({ relocateOnDefaultPathChange: false, relocateOnCategoryPathChange: true })
  })

  it.each([
    ['the categories', answer('{"save_path":"/downloads"}', '')],
    ['the preferences', answer('')],
  ])('fails when qBittorrent doesn’t send %s, rather than showing part of the folders', async (_, failing) => {
    fetchMock.mockImplementation(failing)
    await expect(getFolders()).rejects.toBeInstanceOf(QbittorrentError)
  })
})

describe('getRefreshInterval', () => {
  it('reads how often qBittorrent updates the torrents’ states from its preferences', async () => {
    respond('{"refresh_interval":5000,"save_path":"/downloads"}')
    expect(await getRefreshInterval()).toBe(5000)
    expect(fetchMock).toHaveBeenCalledWith('/qbt/api/v2/app/preferences', expect.anything())
  })

  it.each(['{}', '{"refresh_interval":0}', '{"refresh_interval":"1500"}'])('says nothing for %s', async (preferences) => {
    respond(preferences)
    expect(await getRefreshInterval()).toBeUndefined()
  })
})

describe('getSaveLocations', () => {
  const answer =
    (preferences: string) =>
    async (url: string | URL | Request) => {
      const path = String(url)
      if (path.endsWith('/torrents/categories'))
        return new Response('{"TV":{"name":"TV","savePath":""},"Movies":{"name":"Movies","savePath":"/m"}}')
      if (path.endsWith('/app/preferences')) return new Response(preferences)
      return new Response('/downloads\n')
    }

  it('gets the categories by name, the default save path and how qBittorrent uses category folders', async () => {
    fetchMock.mockImplementation(answer('{"auto_tmm_enabled":false,"use_category_paths_in_manual_mode":true,"use_subcategories":true}'))
    expect(await getSaveLocations()).toEqual({
      categories: [
        { name: 'Movies', savePath: '/m' },
        { name: 'TV', savePath: '' },
      ],
      defaultPath: '/downloads',
      categoryPaths: true,
      subcategories: true,
      relocateOnCategoryChange: true,
      downloadPath: false,
    })
  })

  it('reads whether changing the category moves the files or switches the torrent to manual mode', async () => {
    fetchMock.mockImplementation(answer('{"torrent_changed_tmm_enabled":false}'))
    expect(await getSaveLocations()).toMatchObject({ relocateOnCategoryChange: false })
    fetchMock.mockImplementation(answer('{"torrent_changed_tmm_enabled":true}'))
    expect(await getSaveLocations()).toMatchObject({ relocateOnCategoryChange: true })
  })

  it('uses category folders for new torrents only with automatic management or category paths in manual mode', async () => {
    fetchMock.mockImplementation(
      answer('{"auto_tmm_enabled":true,"use_category_paths_in_manual_mode":false,"use_subcategories":false}'),
    )
    expect(await getSaveLocations()).toMatchObject({ categoryPaths: true, subcategories: false })
    // qBittorrent before 4.4 has no category paths in manual mode.
    fetchMock.mockImplementation(answer('{"auto_tmm_enabled":false}'))
    expect(await getSaveLocations()).toMatchObject({ categoryPaths: false })
  })

  it('puts subcategories under their parent’s folder as the version of qBittorrent does', async () => {
    sharedRequests.set(APP_VERSION_KEY, '4.6.7')
    fetchMock.mockImplementation(answer('{"use_subcategories":true}'))
    expect(await getSaveLocations()).toMatchObject({ subcategories: false })
    // qBittorrent 5.2 always has subcategories on and no longer reports the setting.
    sharedRequests.set(APP_VERSION_KEY, '5.2.0')
    fetchMock.mockImplementation(answer('{}'))
    expect(await getSaveLocations()).toMatchObject({ subcategories: true })
  })

  it('waits for no version still on its way, going by the setting, and takes one that came meanwhile (#906)', async () => {
    let answerVersion: (version: string) => void = () => {}
    const check = sharedRequests.get(APP_VERSION_KEY, () => new Promise<string>((resolve) => (answerVersion = resolve)), { freshFor: 0 })
    fetchMock.mockImplementation(answer('{"use_subcategories":true}'))
    expect(await getSaveLocations()).toMatchObject({ categories: [{ name: 'Movies' }, { name: 'TV' }], subcategories: true })
    expect(await getFolders()).toMatchObject({ categories: [{ name: 'Movies' }, { name: 'TV' }], subcategories: true })

    const reading = getSaveLocations()
    answerVersion('4.6.7')
    await check
    expect(await reading).toMatchObject({ subcategories: false })
    expect(await getFolders()).toMatchObject({ subcategories: false })
    expect(fetchMock.mock.calls.map(([url]) => String(url))).not.toContain('/qbt/api/v2/app/version')
  })

  it('keeps the version it knows while the page asks for it again, and after that was given up (#906)', async () => {
    sharedRequests.set(APP_VERSION_KEY, '4.6.7')
    const leaving = new AbortController()
    const asked = sharedRequests.get(APP_VERSION_KEY, () => new Promise<string>(() => {}), { freshFor: 0, renew: true, signal: leaving.signal })
    fetchMock.mockImplementation(answer('{"use_subcategories":true}'))
    expect(await getSaveLocations()).toMatchObject({ subcategories: false })
    leaving.abort()
    await expect(asked).rejects.toBeDefined()
    expect(await getSaveLocations()).toMatchObject({ subcategories: false })
  })

  it('takes the page’s version however old it is, since only an update changes it', async () => {
    vi.useFakeTimers()
    try {
      sharedRequests.set(APP_VERSION_KEY, '4.6.7')
      vi.advanceTimersByTime(APP_VERSION_FRESH_MS * 60)
      fetchMock.mockImplementation(answer('{"use_subcategories":true}'))
      expect(await getSaveLocations()).toMatchObject({ subcategories: false })
      expect(fetchMock.mock.calls.map(([url]) => String(url))).not.toContain('/qbt/api/v2/app/version')
    } finally {
      vi.useRealTimers()
    }
  })

  it('goes by the setting without a version, and has no subcategories when the preferences don’t answer', async () => {
    fetchMock.mockImplementation(answer('{"use_subcategories":true}'))
    expect(await getSaveLocations()).toMatchObject({ subcategories: true })
    fetchMock.mockImplementation(async (url) =>
      String(url).endsWith('/app/preferences') ? new Response('', { status: 500, headers: { [BRIDGE_HEADER]: '1' } }) : new Response('v5.2.0'),
    )
    expect(await getSaveLocations()).toMatchObject({ subcategories: false })
  })

  it('reads whether qBittorrent keeps incomplete torrents in a folder of their own', async () => {
    fetchMock.mockImplementation(answer('{"temp_path_enabled":true}'))
    expect(await getSaveLocations()).toMatchObject({ downloadPath: true })
    fetchMock.mockImplementation(answer('{}'))
    expect(await getSaveLocations()).toMatchObject({ downloadPath: false })
  })

  it('takes qBittorrent’s defaults when its preferences can’t be read', async () => {
    fetchMock.mockImplementation(answer('<!doctype html>'))
    // qBittorrent relocates a torrent whose category changed unless told otherwise.
    expect(await getSaveLocations()).toMatchObject({
      defaultPath: '/downloads',
      categoryPaths: false,
      subcategories: false,
      relocateOnCategoryChange: true,
      downloadPath: false,
    })
  })

  it('does without what qBittorrent doesn’t answer, with its defaults', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 500 }))
    expect(await getSaveLocations()).toEqual({
      categories: [],
      defaultPath: '',
      categoryPaths: false,
      subcategories: false,
      relocateOnCategoryChange: true,
      downloadPath: false,
    })
  })
})

describe('toggleSpeedLimitsMode', () => {
  it('posts to /transfer/toggleSpeedLimitsMode', async () => {
    respond('')
    await toggleSpeedLimitsMode()
    expect(lastCall().url).toBe('/qbt/api/v2/transfer/toggleSpeedLimitsMode')
    expect(lastCall().init.method).toBe('POST')
  })
})

describe('who did not answer', () => {
  it('takes a failure without the bridge’s mark for Kinopeer’s: a proxy in front answered for the server', async () => {
    fetchMock.mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }))
    const error = await getAppVersion().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(KinopeerUnreachableError)
    expect(error).toMatchObject({ status: 502 })
    expect(unreachable(error)).toBe('kinopeer')
  })

  it('takes the bridge’s own failure for qBittorrent’s', async () => {
    respond('qBittorrent is unreachable', 502)
    const error = await getAppVersion().catch((caught: unknown) => caught)
    expect(error).not.toBeInstanceOf(KinopeerUnreachableError)
    expect(unreachable(error)).toBe('qbittorrent')
  })

  it('takes a failed network and a sign-in proxy for Kinopeer unreached, a request that took too long for qBittorrent', () => {
    expect(unreachable(new TypeError('Failed to fetch'))).toBe('unreached')
    expect(unreachable(new ProxySignInError())).toBe('unreached')
    expect(unreachable(new DOMException('The operation was aborted.', 'AbortError'))).toBe('qbittorrent')
    expect(unreachable(timeoutReason())).toBe('qbittorrent')
  })
})
