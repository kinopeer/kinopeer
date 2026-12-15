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
  const register = presence?.register
  useLayoutEffect(() => {
    const sheet = register?.()
    exit = sheet?.exited
    exits[name] = sheet?.exited
    return sheet?.leave
  }, [register, name])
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

  it('closes a presence inside it along with it, and waits for the sheets in that one too (#771)', () => {
    const page = (shown: boolean) =>
      owner(
        shown && (
          <>
            <FakeSheet name="Add" />
            <SheetPresence>
              <FakeSheet name="Picker" />
            </SheetPresence>
          </>
        ),
      )
    const { rerender } = render(page(true))
    rerender(page(false))
    expect(screen.getByText('Picker closing')).toBeInTheDocument()
    act(() => exits.Add?.())
    expect(screen.getByText('Picker closing')).toBeInTheDocument()
    act(() => exits.Picker?.())
    expect(screen.queryByText(/Add|Picker/)).not.toBeInTheDocument()
  })

  it('lets a presence inside close on its own, and doesn’t count its sheet once it’s gone', () => {
    const page = (shown: boolean, picker: boolean) =>
      owner(
        shown && (
          <>
            <FakeSheet name="Add" />
            <SheetPresence>{picker && <FakeSheet name="Picker" />}</SheetPresence>
          </>
        ),
      )
    const { rerender } = render(page(true, true))
    rerender(page(true, false))
    expect(screen.getByText('Picker closing')).toBeInTheDocument()
    act(() => exits.Picker?.())
    expect(screen.queryByText(/Picker/)).not.toBeInTheDocument()
    expect(screen.getByText('Add')).toBeInTheDocument()
    rerender(page(false, false))
    act(() => exits.Add?.())
    expect(screen.queryByText(/Add/)).not.toBeInTheDocument()
  })

  it('waits for its own sheet after one in a presence inside slid out and went away as it closed', () => {
    const page = (shown: boolean, picker: boolean) =>
      owner(
        shown && (
          <>
            <FakeSheet name="Add" />
            <SheetPresence>{picker && <FakeSheet name="Picker" />}</SheetPresence>
          </>
        ),
      )
    const { rerender } = render(page(true, true))
    rerender(page(true, false))
    rerender(page(false, false))
    act(() => exits.Picker?.())
    expect(screen.queryByText(/Picker/)).not.toBeInTheDocument()
    expect(screen.getByText('Add closing')).toBeInTheDocument()
    act(() => exits.Add?.())
    expect(screen.queryByText(/Add/)).not.toBeInTheDocument()
  })

  it('waits for a sheet that comes in while it closes', () => {
    let add = () => {}
    function Growing() {
      const [more, setMore] = useState(false)
      useLayoutEffect(() => {
        add = () => setMore(true)
      })
      return more ? <FakeSheet name="Late" /> : null
    }
    const { rerender } = render(
      owner(
        <>
          <FakeSheet name="Dune" />
          <Growing />
        </>,
      ),
    )
    rerender(owner(null))
    act(() => add())
    act(() => exits.Dune?.())
    expect(screen.getByText('Late closing')).toBeInTheDocument()
    act(() => exits.Late?.())
    expect(screen.queryByText(/Late|Dune/)).not.toBeInTheDocument()
  })

  it('takes no word from a sheet that went away for one still there', () => {
    const page = (shown: boolean, other: boolean) =>
      owner(
        shown && (
          <>
            <FakeSheet name="Dune" />
            {other && <FakeSheet name="Speed limits" />}
          </>
        ),
      )
    const { rerender } = render(page(true, true))
    const late = exits['Speed limits']
    rerender(page(true, false))
    act(() => late?.())
    rerender(page(false, false))
    act(() => exits.Dune?.())
    expect(screen.queryByText(/Dune/)).not.toBeInTheDocument()
  })

  it('gives a sheet outside it no presence', () => {
    render(<FakeSheet name="Alone" />)
    expect(screen.getByText('Alone')).toBeInTheDocument()
  })
})
