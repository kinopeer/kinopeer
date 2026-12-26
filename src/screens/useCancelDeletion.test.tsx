import { act, renderHook, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import { namesTheFailedLink } from '../test/failedLinks'
import { torrent } from '../test/fixtures'
import { held } from '../test/held'
import { findToastOnPage, qbittorrentDown, saying } from '../test/render'
import * as deletion from '../torrents/deleteUnselected'
import { TorrentRequestsProvider } from '../torrents/TorrentRequestsProvider'
import { useCancelDeletion } from './useCancelDeletion'

vi.mock('../torrents/deleteUnselected', async (importOriginal) => ({
  ...(await importOriginal<typeof deletion>()),
  cancelDeletion: vi.fn(),
}))
const cancelDeletion = vi.mocked(deletion.cancelDeletion)

const Providers = ({ children }: { children: ReactNode }) => (
  <ToastProvider>
    <TorrentRequestsProvider>{children}</TorrentRequestsProvider>
  </ToastProvider>
)
/** The torrent's page and its drawer. */
const renderBoth = () => renderHook(() => ({ page: useCancelDeletion(torrent('show')), drawer: useCancelDeletion(torrent('show')) }), { wrapper: Providers }).result

beforeEach(() => void vi.resetAllMocks())

describe('useCancelDeletion', () => {
  it('ends the torrent’s deletion once, busy everywhere meanwhile, and says nothing more', async () => {
    const sent = held<boolean>()
    cancelDeletion.mockReturnValue(sent.promise)
    const both = renderBoth()
    act(() => void both.current.page.cancel())
    expect(both.current.drawer.busy).toBe(true)
    await act(() => both.current.drawer.cancel())
    expect(cancelDeletion).toHaveBeenCalledExactlyOnceWith('show')
    await act(async () => sent.resolve(true))
    expect(both.current.drawer.busy).toBe(false)
    expect(screen.queryByRole('status', { name: saying(/./) })).not.toBeInTheDocument()
  })

  it('says when there was nothing left to cancel, as the files may be gone', async () => {
    cancelDeletion.mockResolvedValue(false)
    const both = renderBoth()
    await act(() => both.current.page.cancel())
    expect(await findToastOnPage('Too late to cancel: the deletion has already ended.')).toBeInTheDocument()
  })

  it('says a failure in a toast, which the next try takes back', async () => {
    cancelDeletion.mockRejectedValueOnce(qbittorrentDown()).mockReturnValueOnce(new Promise(() => {}))
    const both = renderBoth()
    await act(() => both.current.page.cancel())
    expect(await findToastOnPage(/^Couldn’t reach qBittorrent/)).toBeInTheDocument()
    act(() => void both.current.page.cancel())
    expect(screen.queryByRole('status', { name: saying(/^Couldn’t reach/) })).not.toBeInTheDocument()
  })
})

namesTheFailedLink('The toast of canceling a deletion of files', {
  service: 'qbittorrent',
  show: async (error) => {
    cancelDeletion.mockRejectedValue(error)
    const both = renderBoth()
    await act(() => both.current.page.cancel())
    return screen.findByRole('status', { name: saying(/Couldn’t reach/) })
  },
  says: { kinopeer: 'Couldn’t reach Kinopeer', service: 'Couldn’t reach qBittorrent' },
})
