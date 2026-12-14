/** How far down a let-go sheet closes: this many px, or this share of its height if that's more. */
export const CLOSE_DISTANCE = 96
export const CLOSE_SHARE = 0.3
/** A flick down at least this fast (px/ms) and this far (px, so a wobbly tap isn't one) closes it. */
export const CLOSE_SPEED = 0.5
export const FLICK_DISTANCE = 20
/** Ms without a move before letting go after which the flick no longer counts. */
export const FLICK_WINDOW = 100

export interface LetGo {
  /** Px down from where the drag started; negative is up. */
  distance: number
  /** Px/ms down at the last move. */
  speed: number
  /** Ms between the last move and letting go. */
  idle: number
  /** The sheet's height in px. */
  height: number
}

/** Whether a sheet let go after a drag closes, or springs back. */
export function shouldClose({ distance, speed, idle, height }: LetGo): boolean {
  if (distance >= Math.max(CLOSE_DISTANCE, height * CLOSE_SHARE)) return true
  // Held still before letting go: no move came to say the flick had stopped.
  return idle <= FLICK_WINDOW && distance >= FLICK_DISTANCE && speed >= CLOSE_SPEED
}

/** How stiff the give past the sheet's top is: the share of a short pull it follows. */
export const STRETCH = 0.55
/**
 * Px the sheet gives at most, however far the finger goes: it meets its limit there. No more than
 * the part of it below the screen (`--sheet-below` in Sheet.css), which it shows.
 */
export const STRETCH_MAX = 40

/**
 * Px a sheet gives for a pull of `pull` px up past where it can go, as native sheets do: about half
 * of a short pull, less and less after, never `STRETCH_MAX` (#759).
 */
export function stretch(pull: number): number {
  if (pull <= 0) return 0
  return (1 - 1 / ((pull * STRETCH) / STRETCH_MAX + 1)) * STRETCH_MAX
}
