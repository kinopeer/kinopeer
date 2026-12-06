/**
 * jsdom has no `showModal`: this one opens the dialog and focuses its first control that isn't inert,
 * as browsers do, so a test can read where a modal puts the focus as it opens. Gives back the call
 * that takes it away again.
 */
export function stubShowModal(): () => void {
  // jsdom doesn't reflect inert to its attribute, so the property is read up the tree.
  const inert = (element: HTMLElement | null): boolean => !!element && (element.inert || inert(element.parentElement))
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
    const controls = [...this.querySelectorAll<HTMLElement>('button:not(:disabled), input')]
    controls.find((control) => !inert(control))?.focus()
  }
  return () => void delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).showModal
}
