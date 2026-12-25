import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLayoutEffect } from 'react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { stubDesktop } from '../../lib/stubDesktop'
import { stubTouchScreen, swipeMovesPage } from '../../lib/stubTouchScreen'
import { stubShowPopover } from '../../test/showPopover'
import { ToastProvider, useToast } from '../Toast'
import { Dialog } from './Dialog'

const renderDialog = (open = true) => {
  const onClose = vi.fn()
  const onConfirm = vi.fn()
  render(
    <Dialog
      open={open}
      onClose={onClose}
      title="Delete torrent?"
      icon="trash"
      tone="danger"
      actions={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" onClick={onConfirm}>
            Delete
          </button>
        </>
      }
    >
      <p>Dune will be removed.</p>
    </Dialog>,
  )
  return { onClose, onConfirm }
}

describe('Dialog', () => {
  it('is an alert dialog named by its title, with the content and the actions', async () => {
    const { onConfirm } = renderDialog()
    const dialog = screen.getByRole('alertdialog', { name: 'Delete torrent?' })
    expect(dialog).toHaveClass('ks-dialog', 'ks-dialog-danger')
    expect(dialog).toHaveTextContent('Dune will be removed.')
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(onConfirm).toHaveBeenCalledOnce()
  })

  it('is where the app’s toasts show while it’s open, since the page behind it is inert', () => {
    const Toaster = () => {
      const { show } = useToast()
      return <button type="button" onClick={() => show('Checking the files')}>Toast</button>
    }
    render(
      <ToastProvider>
        <Toaster />
        <Dialog open onClose={vi.fn()} title="Delete torrent?" actions={null}>Dune will be removed.</Dialog>
      </ToastProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Toast', hidden: true }))
    expect(within(screen.getByRole('alertdialog', { name: 'Delete torrent?' })).getByRole('status')).toHaveTextContent('Checking the files')
  })

  it('renders nothing inside while closed', () => {
    renderDialog(false)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('closes on Escape and on a click on the backdrop, not on its content', async () => {
    const { onClose } = renderDialog()
    await userEvent.click(screen.getByText('Dune will be removed.'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('alertdialog'))
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent(screen.getByRole('alertdialog'), new Event('cancel', { cancelable: true }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('asks its owner to close when the browser closes it itself, as a back gesture may without a cancel', () => {
    const { onClose } = renderDialog()
    const dialog = screen.getByRole('alertdialog')
    dialog.removeAttribute('open')
    fireEvent(dialog, new Event('close'))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('opens again when the browser closed it and its owner keeps it open, as while it’s busy', () => {
    render(<Dialog open onClose={() => {}} title="Delete torrent?" actions={null} />)
    const dialog = screen.getByRole('alertdialog')
    // Twice, as a second back gesture would.
    for (const _ of [1, 2]) {
      dialog.removeAttribute('open')
      fireEvent(dialog, new Event('close'))
      expect(dialog).toHaveAttribute('open')
    }
  })

  // Shown again, a dialog is over what was in the top layer before it, the toasts in it included.
  it('puts its toasts back over it when it opens again after the browser closed it', () => {
    const { shownIn, restore } = stubShowPopover()
    onTestFinished(restore)
    const Toaster = () => {
      const { show } = useToast()
      return <button type="button" onClick={() => show('Checking the files')}>Toast</button>
    }
    render(
      <ToastProvider>
        <Toaster />
        <Dialog open onClose={() => {}} title="Delete torrent?" actions={null} />
      </ToastProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Toast', hidden: true }))
    const dialog = screen.getByRole('alertdialog')
    expect(shownIn).toEqual([dialog])
    dialog.removeAttribute('open')
    fireEvent(dialog, new Event('close'))
    expect(shownIn).toEqual([dialog, dialog])
    expect(within(dialog).getByRole('status')).toHaveTextContent('Checking the files')
  })

  it('asks nothing when it closes as its owner closed it', () => {
    const onClose = vi.fn()
    const { rerender } = render(<Dialog open onClose={onClose} title="Delete torrent?" actions={null} />)
    const dialog = screen.getByRole('alertdialog')
    rerender(<Dialog open={false} onClose={onClose} title="Delete torrent?" actions={null} />)
    fireEvent(dialog, new Event('close'))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('stays open when a dialog inside it is cancelled', () => {
    const onClose = vi.fn()
    render(
      <Dialog open onClose={onClose} title="Delete torrent?" actions={null}>
        <dialog open aria-label="Confirm" />
      </Dialog>,
    )
    fireEvent(screen.getByRole('dialog', { name: 'Confirm' }), new Event('cancel', { cancelable: true }))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('leaves the page where it is when it holds no text field', () => {
    stubTouchScreen()
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(200)
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    render(<Dialog open onClose={() => {}} title="Delete" actions={<button type="button">Delete</button>}>{null}</Dialog>)
    expect(document.body.style.marginTop).toBe('')
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('puts the page back before the next screen\'s layout effects, so it can restore its own place', () => {
    stubTouchScreen()
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(200)
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    let marginThere: string | null = null
    const NextScreen = () => {
      useLayoutEffect(() => {
        marginThere = document.body.style.marginTop
        window.scrollTo(0, 640)
      }, [])
      return <h1>Next</h1>
    }
    const page = (
      <Dialog open onClose={() => {}} title="Delete" actions={<button type="button">Delete</button>}>
        <input aria-label="Folder" />
      </Dialog>
    )
    const { rerender } = render(page)
    expect(document.body.style.marginTop).toBe('-199px')

    rerender(<NextScreen />)
    expect(marginThere).toBe('')
    expect(scrollTo).toHaveBeenLastCalledWith(0, 640)
  })

  it('keeps the page behind it still on a touch screen while open, and lets it go once closed', () => {
    stubTouchScreen()
    const dialog = (open: boolean) => (
      <Dialog open={open} onClose={() => {}} title="Delete torrent?" actions={<button type="button">Delete</button>} />
    )
    const { rerender } = render(dialog(true))
    expect(swipeMovesPage()).toBe(false)
    rerender(dialog(false))
    expect(swipeMovesPage()).toBe(true)
  })

  it('stays the same alert dialog on desktop, where only its styles change', () => {
    stubDesktop()
    renderDialog()
    expect(screen.getByRole('alertdialog', { name: 'Delete torrent?' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
  })
})
