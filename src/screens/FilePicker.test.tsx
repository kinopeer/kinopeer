import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { TorrentMeta } from '../torrents/torrentFile'
import { FilePicker } from './FilePicker'
import { SheetPresence } from '../components/Sheet'

const META: TorrentMeta = {
  infoHash: 'abc123',
  name: 'Breaking Bad',
  files: [
    { path: 'Season 1/e01.mkv', size: 10e9 },
    { path: 'Season 2/e01.mkv', size: 20e9 },
    { path: 'Season 2/e02.mkv', size: 20e9 },
  ],
  totalSize: 50e9,
  multiFile: true,
}

interface HarnessProps {
  meta?: TorrentMeta
  free?: number
  onDone?: () => void
}

function Harness({ meta = META, free, onDone = vi.fn() }: HarnessProps) {
  const [skipped, setSkipped] = useState<ReadonlySet<number>>(new Set())
  return <FilePicker meta={meta} skipped={skipped} onChange={setSkipped} free={free} subtitle="Breaking.Bad.S01-S02" onDone={onDone} />
}

function renderPicker(props: HarnessProps = {}) {
  render(
    <SheetPresence>
      <Harness {...props} />
    </SheetPresence>,
  )
  return within(screen.getByRole('dialog', { name: 'Select files' }))
}

describe('FilePicker', () => {
  it('lists the files as a tree of seasons, inside the torrent’s own folder, all selected', () => {
    const picker = renderPicker()
    expect(picker.getByText('Breaking.Bad.S01-S02')).toBeInTheDocument()
    expect(picker.queryByRole('checkbox', { name: 'Breaking Bad' })).not.toBeInTheDocument()
    expect(picker.getAllByRole('checkbox').map((box) => box.getAttribute('aria-label'))).toEqual(['Season 1', 'Season 2'])
    expect(picker.getByRole('button', { name: /Season 2/ })).toHaveTextContent('2 files · 40.0 GB')
    expect(picker.getByText('3 of 3 · 50.0 GB')).toBeInTheDocument()
  })

  it('shows the one folder inside the torrent’s own, open, and a torrent of one file as that file', () => {
    const [season1] = META.files
    const picker = renderPicker({ meta: { ...META, files: [season1] } })
    expect(picker.getByRole('button', { name: /Season 1/ })).toHaveAttribute('aria-expanded', 'true')
    expect(picker.getByRole('checkbox', { name: 'e01.mkv' })).toBeChecked()
    cleanup()

    const single = renderPicker({ meta: { ...META, name: 'Dune.mkv', files: [{ path: 'Dune.mkv', size: 10e9 }], multiFile: false } })
    expect(single.getAllByRole('checkbox').map((box) => box.getAttribute('aria-label'))).toEqual(['Dune.mkv'])
  })

  it('starts with the folders open as it was left, and says each one opened or closed', async () => {
    const onToggledFolders = vi.fn()
    const picker = (toggledFolders?: ReadonlySet<string>) => (
      <SheetPresence>
        <FilePicker meta={META} skipped={new Set()} onChange={vi.fn()} toggledFolders={toggledFolders} onToggledFolders={onToggledFolders} subtitle="" onDone={vi.fn()} />
      </SheetPresence>
    )
    render(picker())
    const season = (number: number) => screen.getByRole('button', { name: new RegExp(`Season ${number}`) })
    await userEvent.click(season(2))
    expect(onToggledFolders).toHaveBeenCalledOnce()
    cleanup()

    render(picker(onToggledFolders.mock.lastCall![0]))
    expect(season(1)).toHaveAttribute('aria-expanded', 'false')
    expect(season(2)).toHaveAttribute('aria-expanded', 'true')
  })

  it('selects a folder’s files together, and shows a folder with some of them as mixed', async () => {
    const picker = renderPicker()
    await userEvent.click(picker.getByRole('checkbox', { name: 'Season 1' }))
    expect(picker.getByRole('checkbox', { name: 'Season 1' })).toHaveAttribute('aria-checked', 'false')
    expect(picker.getByText('2 of 3 · 40.0 GB')).toBeInTheDocument()

    await userEvent.click(picker.getByRole('button', { name: /Season 2/ }))
    await userEvent.click(picker.getByRole('checkbox', { name: 'e02.mkv' }))
    const season2 = picker.getByRole('checkbox', { name: 'Season 2' })
    expect(season2).toHaveAttribute('aria-checked', 'mixed')
    expect(picker.getByRole('button', { name: /Season 2/ })).toHaveTextContent('1/2')
    expect(picker.getByText('1 of 3 · 20.0 GB')).toBeInTheDocument()

    // Checking a mixed folder takes all of it.
    await userEvent.click(season2)
    expect(season2).toHaveAttribute('aria-checked', 'true')
    expect(picker.getByText('2 of 3 · 40.0 GB')).toBeInTheDocument()
  })

  it('selects everything or nothing with one button, and needs at least one file', async () => {
    const picker = renderPicker()
    await userEvent.click(picker.getByRole('button', { name: 'Deselect all' }))
    expect(picker.getByText('0 of 3 · 0 B')).toBeInTheDocument()
    expect(picker.getByRole('button', { name: 'Done' })).toBeDisabled()
    expect(picker.getAllByRole('checkbox').map((box) => box.getAttribute('aria-checked'))).toEqual(['false', 'false'])

    await userEvent.click(picker.getByRole('button', { name: 'Select all' }))
    expect(picker.getByText('3 of 3 · 50.0 GB')).toBeInTheDocument()
    expect(picker.getByRole('button', { name: 'Done' })).toBeEnabled()
  })

  it('warns when the selection doesn’t fit the free space', async () => {
    const picker = renderPicker({ free: 40e9 })
    expect(picker.getByText('Not enough free space')).toBeInTheDocument()
    expect(picker.getByRole('progressbar', { name: 'Selected size against free space' })).toHaveAttribute('aria-valuenow', '100')

    await userEvent.click(picker.getByRole('checkbox', { name: 'Season 1' }))
    expect(picker.queryByText('Not enough free space')).not.toBeInTheDocument()
    expect(picker.getByText('40.0 GB free')).toBeInTheDocument()
  })

  it.each([undefined, 0, -1])('says nothing about free space when qBittorrent reports %s', (free) => {
    const picker = renderPicker({ free })
    expect(picker.queryByText(/free/)).not.toBeInTheDocument()
    expect(picker.queryByRole('progressbar')).not.toBeInTheDocument()
  })

  it('goes back with Done or its close, and has no Back of its own, being a sheet over the add sheet', async () => {
    const onDone = vi.fn()
    const picker = renderPicker({ onDone })
    expect(picker.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument()
    await userEvent.click(picker.getByRole('button', { name: 'Close' }))
    expect(onDone).toHaveBeenCalledTimes(1)
    await userEvent.click(picker.getByRole('button', { name: 'Done' }))
    expect(onDone).toHaveBeenCalledTimes(2)
  })
})
