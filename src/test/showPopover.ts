/**
 * jsdom has no `showPopover`: this one refuses an element that's no popover or out of the page, as
 * browsers do. Gives the open dialog each popover shown is in, in turn, null on the page, and the
 * call that takes the stub away again.
 */
export function stubShowPopover() {
  const shownIn: (Element | null)[] = []
  HTMLElement.prototype.showPopover = function (this: HTMLElement) {
    if (this.popover !== 'manual') throw new DOMException('Not a popover', 'NotSupportedError')
    if (!this.isConnected) throw new DOMException('Not in the page', 'InvalidStateError')
    shownIn.push(this.closest('dialog[open]'))
  }
  return { shownIn, restore: () => void Reflect.deleteProperty(HTMLElement.prototype, 'showPopover') }
}
