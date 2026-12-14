/**
 * The modals open on the page, in the order they opened: a `Sheet` with another opened over it
 * steps back (`behind`), and comes forward again as that one closes. `Sheet` and `Dialog` add
 * themselves as they open and take themselves out as they start to close, so the one behind comes
 * forward while the one in front slides away.
 */
export interface ModalStack {
  /** Adds a modal on top; the function takes it out. */
  add: (id: string, element: HTMLElement) => () => void
  /** Whether another modal opened after this one is still open. */
  behind: (id: string) => boolean
  /** The modal right under this one, which comes forward as this one goes. */
  under: (id: string) => HTMLElement | null
  /** Whether the modal is still open, not on its way out. */
  has: (element: HTMLElement) => boolean
  subscribe: (listener: () => void) => () => void
  /** Changes whenever the stack does. */
  getSnapshot: () => readonly string[]
}

export function createModalStack(): ModalStack {
  let open: readonly string[] = []
  const elements = new Map<string, HTMLElement>()
  const listeners = new Set<() => void>()
  const set = (next: readonly string[]) => {
    open = next
    for (const listener of listeners) listener()
  }
  return {
    add: (id, element) => {
      elements.set(id, element)
      set([...open.filter((other) => other !== id), id])
      return () => {
        elements.delete(id)
        set(open.filter((other) => other !== id))
      }
    },
    behind: (id) => {
      const index = open.indexOf(id)
      return index >= 0 && index < open.length - 1
    },
    under: (id) => {
      const index = open.indexOf(id)
      return index > 0 ? (elements.get(open[index - 1]) ?? null) : null
    },
    has: (element) => [...elements.values()].includes(element),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => open,
  }
}

/** The page's one stack: every modal is in it, whichever screen opened it. */
export const modalStack = createModalStack()

/** Shows a modal dialog the browser closed while its owner keeps it open (jsdom: the attribute). */
export function showAgain(dialog: HTMLDialogElement): void {
  if (typeof dialog.showModal === 'function') dialog.showModal()
  else dialog.setAttribute('open', '')
}
