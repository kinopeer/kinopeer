import { act, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SheetPresence } from './SheetPresence'
import { useSheetPresence } from './sheetPresenceContext'
import { useLayoutEffect, useState, type ReactNode } from 'react'

/** Stands in for a Sheet: registers while mounted and shows whether it's closing. */
let exit: (() => void) | undefined
const exits: Record<string, (() => void) | undefined> = {}
function FakeSheet({ name }: { name: string }) {
  const presence = useSheetPresence()
  useLayoutEffect(() => presence?.register(), [presence])
  useLayoutEffect(() => {
    exit = presence?.exited
    exits[name] = presence?.exited
  })
  return <p>{presence?.closing ? `${name} closing` : name}</p>
}

const owner = (content: ReactNode) => <SheetPresence>{content}</SheetPresence>

describe('SheetPresence', () => {
  it('keeps a sheet its owner stopped rendering, as closing, until it says it has slid out', () => {
    const { rerender } = render(owner(<FakeSheet name="Speed limits" />))
    expect(screen.getByText('Speed limits')).toBeInTheDocument()
    rerender(owner(null))
    expect(screen.getByText('Speed limits closing')).toBeInTheDocument()
    act(() => exit?.())
    expect(screen.queryByText(/Speed limits/)).not.toBeInTheDocument()
  })

  it('keeps two sheets until both say they have slid out', () => {
    const { rerender } = render(
      owner(
        <>
          <FakeSheet name="Dune" />
          <FakeSheet name="Speed limits" />
        </>,
      ),
    )
    rerender(owner(null))
    act(() => exits['Speed limits']?.())
    expect(screen.getByText('Dune closing')).toBeInTheDocument()
    act(() => exits.Dune?.())
    expect(screen.queryByText(/Dune/)).not.toBeInTheDocument()
  })

  it('lets go once the sheets left say they’re out, after one went away without saying so', () => {
    let drop = () => {}
    function Dropped() {
      const [shown, setShown] = useState(true)
      useLayoutEffect(() => {
        drop = () => setShown(false)
      })
      return shown ? <FakeSheet name="Speed limits" /> : null
    }
    const { rerender } = render(
      owner(
        <>
          <FakeSheet name="Dune" />
          <Dropped />
        </>,
      ),
    )
    rerender(owner(null))
    act(() => exits.Dune?.())
    expect(screen.getByText('Dune closing')).toBeInTheDocument()
    act(() => drop())
    expect(screen.queryByText(/Dune/)).not.toBeInTheDocument()
  })

  it('keeps the sheets still sliding out after one went away without saying so', () => {
    let drop = () => {}
    function Dropped() {
      const [shown, setShown] = useState(true)
      useLayoutEffect(() => {
        drop = () => setShown(false)
      })
      return shown ? <FakeSheet name="Speed limits" /> : null
    }
    const { rerender } = render(
      owner(
        <>
          <FakeSheet name="Dune" />
          <Dropped />
        </>,
      ),
    )
    rerender(owner(null))
    act(() => drop())
    expect(screen.getByText('Dune closing')).toBeInTheDocument()
    act(() => exits.Dune?.())
    expect(screen.queryByText(/Dune/)).not.toBeInTheDocument()
  })

  it('drops content with no sheet in it at once, also after content that had one', () => {
    const { rerender } = render(owner(<FakeSheet name="Speed limits" />))
    rerender(owner(<p>Menu</p>))
    rerender(owner(null))
    expect(screen.queryByText('Menu')).not.toBeInTheDocument()
  })

  it('drops content with no sheet in it at once', () => {
    const { rerender } = render(owner(<p>Menu</p>))
    rerender(owner(false))
    expect(screen.queryByText('Menu')).not.toBeInTheDocument()
  })

  it('shows new content at once, and keeps the latest for the slide out', () => {
    const { rerender } = render(owner(<FakeSheet name="Dune" />))
    rerender(owner(<FakeSheet name="Arrival" />))
    expect(screen.getByText('Arrival')).toBeInTheDocument()
    rerender(owner(undefined))
    expect(screen.getByText('Arrival closing')).toBeInTheDocument()
  })

  it('brings a closing sheet back when its owner renders it again before it’s out', () => {
    const sheet = <FakeSheet name="Speed limits" />
    const { rerender } = render(owner(sheet))
    rerender(owner(null))
    rerender(owner(sheet))
    expect(screen.getByText('Speed limits')).toBeInTheDocument()
  })

  it('gives a sheet outside it no presence', () => {
    render(<FakeSheet name="Alone" />)
    expect(screen.getByText('Alone')).toBeInTheDocument()
  })
})
