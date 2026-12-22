import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import * as qbt from '../api/qbittorrent'
import { held } from '../test/held'
import { IncomingSheet } from './IncomingSheet'

vi.mock('../api/qbittorrent', async (importOriginal) => ({
  ...(await importOriginal<typeof qbt>()),
  getListenPort: vi.fn(),
}))

const getListenPort = vi.mocked(qbt.getListenPort)

const FIXED = 'Set a fixed port in qBittorrent: now it picks a new one at every start.'
const ROUTER = 'On your router, forward port 51413 (TCP and UDP) to the device with qBittorrent.'
const ROUTER_UNKNOWN = 'On your router, forward qBittorrent’s port (TCP and UDP) to its device.'
const CONTAINER = 'If qBittorrent runs in a container, open this port in the container’s settings too (TCP and UDP).'

const sheet = (props: { open?: boolean; publishedPort?: number | null; onClose?: () => void } = {}) => <IncomingSheet open publishedPort={null} onClose={() => {}} {...props} />

type Answer = ReturnType<typeof held<number | undefined>>

/** The steps' texts, each with its number before it. */
function steps() {
  return within(screen.getByRole('list')).getAllByRole('listitem').map((item) => item.textContent)
}

describe('IncomingSheet', () => {
  it('names the port qBittorrent listens at, asked only as it opens', async () => {
    getListenPort.mockResolvedValue(51413)
    const { rerender } = render(sheet({ open: false }))
    expect(getListenPort).not.toHaveBeenCalled()
    rerender(sheet())
    await screen.findByText(ROUTER)
    expect(steps()).toEqual([`1${ROUTER}`, `2${CONTAINER}`])
  })

  it('leaves the container’s step out while qBittorrent listens at the port the package publishes, the one step without a number', async () => {
    getListenPort.mockResolvedValue(51413)
    render(sheet({ publishedPort: 51413 }))
    // Before the port is known, too.
    expect(steps()).toEqual([ROUTER_UNKNOWN])
    await screen.findByText(ROUTER)
    expect(steps()).toEqual([ROUTER])
  })

  it.each([
    ['another port', 51413, [`1${ROUTER}`, `2${CONTAINER}`]],
    ['a new port at every start', 0, [`1${FIXED}`, `2${ROUTER_UNKNOWN}`, `3${CONTAINER}`]],
  ])('keeps the container’s step where qBittorrent listens at %s than the package publishes', async (_, port, expected) => {
    getListenPort.mockResolvedValue(port)
    render(sheet({ publishedPort: 6881 }))
    await vi.waitFor(() => expect(steps()).toEqual(expected))
  })

  it('asks for a fixed port first where qBittorrent picks one at every start', async () => {
    getListenPort.mockResolvedValue(0)
    render(sheet())
    await screen.findByText(FIXED)
    expect(steps()).toEqual([`1${FIXED}`, `2${ROUTER_UNKNOWN}`, `3${CONTAINER}`])
  })

  it('says the steps without the port while it is on its way', () => {
    getListenPort.mockReturnValue(new Promise(() => {}))
    render(sheet())
    expect(getListenPort).toHaveBeenCalledOnce()
    expect(steps()).toEqual([`1${ROUTER_UNKNOWN}`, `2${CONTAINER}`])
  })

  it.each([
    ['can’t be had', ({ reject }: Answer) => reject(new qbt.QbittorrentError('qBittorrent responded 500', 500))],
    ['isn’t among qBittorrent’s preferences', ({ resolve }: Answer) => resolve(undefined)],
  ])('says the steps without the port once it %s', async (_, settle) => {
    const answer = held<number | undefined>()
    getListenPort.mockReturnValue(answer.promise)
    render(sheet())
    // Until the sheet has taken the answer: `act` runs what the settled request sets.
    await act(async () => {
      settle(answer)
      await answer.promise.catch(() => {})
    })
    expect(steps()).toEqual([`1${ROUTER_UNKNOWN}`, `2${CONTAINER}`])
  })

  it('says what may keep the warning with the port forwarded, in both builds', () => {
    getListenPort.mockResolvedValue(51413)
    for (const webui of [false, true]) {
      vi.stubGlobal('__WEBUI__', webui)
      const { unmount } = render(sheet())
      expect(screen.getByText('If the warning stays')).toBeInTheDocument()
      expect(screen.getByText('qBittorrent goes through a VPN or a proxy: the VPN has to open a port itself, and qBittorrent has to use that port.')).toBeInTheDocument()
      expect(screen.getByText('Your internet provider gives you no public IP address: ask it for one.')).toBeInTheDocument()
      expect(screen.getByText('Docker in a virtual machine or without root hides where peers come from: the port may be open and the warning still stay.')).toBeInTheDocument()
      unmount()
    }
  })

  it('closes with Got it', async () => {
    getListenPort.mockResolvedValue(51413)
    const onClose = vi.fn()
    render(sheet({ onClose }))
    await userEvent.click(screen.getByRole('button', { name: 'Got it' }))
    expect(onClose).toHaveBeenCalledOnce()
  })
})
