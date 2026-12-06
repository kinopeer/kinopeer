import type { BrowserContext, Page } from '@playwright/test'
import { TRACES_SAMPLE_RATE } from '../src/logic/tracing.ts'

/**
 * Puts the page's screens in or out of request tracing's sample (#645), which draws from
 * `Math.random` (`src/telemetry/tracing.ts`), so no test rests on the draw. The draw stays random,
 * only moved into or out of the sampled range: React Router keys each history entry with
 * `Math.random`, and the app keys kept scroll positions and search results by that key, so a pinned
 * draw would give every entry the same key. Sentry's SDK draws too, for its error sample rate, which
 * is 1, so it sends every error either way.
 */
export async function sampleTracing(target: Page | BrowserContext, traced: boolean): Promise<void> {
  await target.addInitScript(
    ({ traced, rate }) => {
      const draw = Math.random
      Math.random = () => (traced ? draw() * rate : rate + (1 - rate) * draw())
    },
    { traced, rate: TRACES_SAMPLE_RATE },
  )
}
