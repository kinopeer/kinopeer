import { act, renderHook, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { namesTheFailedLink } from '../test/failedLinks'
import { torrent } from '../test/fixtures'
import { held } from '../test/held'
import { findToastOnPage, qbittorrentDown, saying } from '../test/render'
import * as recheck from '../torrents/recheckAfterDeletion'
import { REQUEST_KINDS } from '../torrents/requestKinds'
import { stateLag } from '../torrents/stateLag'
import { TorrentRequestsProvider } from '../torrents/TorrentRequestsProvider'
import { requestKey } from '../torrents/torrentRequests'
import { useTorrentRequests } from '../torrents/useTorrentRequests'
import { useFinishDeletion } from './useFinishDeletion'

vi.mock('../torrents/recheckAfterDeletion', async (importOriginal) => ({
  ...(await importOriginal<typeof recheck>()),
  recheckDeleted: vi.fn(),
}))
const recheckDeleted = vi.mocked(recheck.recheckDeleted)

const SHOW = torrent('show', { state: 'stoppedDL' })
const Providers = ({ children }: { children: ReactNode }) => (
  <ToastProvider>
    <TorrentRequestsProvider>{children}</TorrentRequestsProvider>
  </ToastProvider>
)
/** The torrent's page and its drawer. */
const renderBoth = () => renderHook(() => ({ page: useFinishDeletion(SHOW), drawer: useFinishDeletion(SHOW), requests: useTorrentRequests() }), { wrapper: Providers }).result

beforeEach(() => void vi.resetAllMocks())

describe('useFinishDeletion', () => {
  it('rechecks the torrent once, busy everywhere meanwhile, then says so and shows it checking until qBittorrent does', async () => {
    const sent = held<void>()
    recheckDeleted.mockReturnValue(sent.promise)
    const both = renderBoth()
    act(() => void both.current.page.finish())
    expect(both.current.drawer.busy).toBe(true)
    await act(() => both.current.drawer.finish())
    expect(recheckDeleted).toHaveBeenCalledExactlyOnceWith('show')
    const answered = Date.now()
    await act(async () => sent.resolve())
    expect(both.current.drawer.busy).toBe(false)
    expect(await findToastOnPage('Checking the files')).toBeInTheDocument()
    const shown = both.current.requests.getExpected().get(requestKey(REQUEST_KINDS.recheck, 'show'))
    expect(shown?.expect(SHOW)).toMatchObject({ state: 'checkingDL' })
    expect(shown?.until).toBeGreaterThanOrEqual(answered + stateLag())
  })

  it('says a failure in a toast, which the next try takes back', async () => {
    recheckDeleted.mockRejectedValueOnce(qbittorrentDown()).mockReturnValueOnce(new Promise(() => {}))
    const both = renderBoth()
    await act(() => both.current.page.finish())
    expect(await findToastOnPage(/^Couldn’t reach qBittorrent/)).toBeInTheDocument()
    act(() => void both.current.page.finish())
    expect(screen.queryByRole('status', { name: saying(/^Couldn’t reach/) })).not.toBeInTheDocument()
  })
})

namesTheFailedLink('The toast of rechecking a torrent after its files were deleted', {
  service: 'qbittorrent',
  show: async (error) => {
    recheckDeleted.mockRejectedValue(error)
    const both = renderBoth()
    await act(() => both.current.page.finish())
    return screen.findByRole('status', { name: saying(/Couldn’t reach/) })
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'Couldn’t reach qBittorrent' },
})
