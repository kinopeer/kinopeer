import type { TFunction } from 'i18next'

/**
 * The texts of a wait, in minutes and in hours (`<texts>Minutes`, `<texts>Hours`): a password tried
 * too often, or new Live Activities Apple holds back on the device.
 */
export type WaitTexts = 'signIn.throttled' | 'liveActivity.rateLimited'

/** Says how long to wait before trying again: minutes up to an hour, then hours, rounded up. */
export function throttledText(t: TFunction, ms: number, texts: WaitTexts = 'signIn.throttled'): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000))
  return minutes < 60 ? t(`${texts}Minutes`, { count: minutes }) : t(`${texts}Hours`, { count: Math.ceil(minutes / 60) })
}
