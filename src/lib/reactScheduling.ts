/**
 * Keeps React drawing in Safari after WebKit closes the page's message channels (#947). Runs as it's
 * imported, which has to be before React's scheduler: it picks its way once, as it loads.
 *
 * The scheduler wakes itself through one MessageChannel for the page's whole life. Since Safari
 * 26.6, WebKit closes every channel a page has when its networking process ends, with no event, and the
 * scheduler then waits for good: what loads is never drawn. It prefers `setImmediate` where there is
 * one, so WebKit gets one over `window.postMessage`, which needs no channel. A timer would do too, but
 * Safari holds each of a chain of them back by several milliseconds.
 *
 * Only for WebKit, which alone has `GestureEvent`: elsewhere the channel works, and browser extensions
 * that listen to the window's messages would hear each of React's.
 *
 * To remove once WebKit's fix (https://bugs.webkit.org/show_bug.cgi?id=327470) has shipped on iOS and the
 * Mac, and hardly anyone is left on a Safari from 26.6 up to that version.
 */
const WAKE = 'kinopeer.wake'

if ('GestureEvent' in window) {
  const waiting: (() => void)[] = []
  window.addEventListener('message', (event) => {
    if (event.data === WAKE) waiting.shift()?.()
  })
  Object.assign(window, {
    setImmediate: (callback: () => void) => {
      waiting.push(callback)
      window.postMessage(WAKE, location.origin)
    },
  })
}

export {}
