import { expect, test as base } from '@playwright/test'
import { sampleTracing } from '../tracing.ts'

/**
 * Playwright's `test` for the journeys, failing any that runs into the Content-Security-Policy
 * (server/securityHeaders.ts): what the built app loads and runs comes only from its own files, and
 * only a real browser on the production server shows whether it all still does. Chromium reports a
 * blocked script, style or request on the console; the page's own `securitypolicyviolation` event
 * is logged there too, for what it reports without a message of its own.
 */
export const test = base.extend<{ policyViolations: void; untraced: void }>({
  /**
   * No screen is traced (#645): a traced call carries `sentry-trace`, so the stand's server, which
   * reports in the journey with error reports on, would send its transaction through its relay to
   * Kinopeer's Sentry project, and the page's own would land among the envelopes a journey reads.
   */
  untraced: [
    async ({ context }, use) => {
      const traced: string[] = []
      context.on('request', (request) => {
        if (request.headers()['sentry-trace']) traced.push(`${request.method()} ${request.url()}`)
      })
      await sampleTracing(context, false)
      await use()
      expect(traced, 'calls that carried a trace to the server').toEqual([])
    },
    { auto: true },
  ],
  policyViolations: [
    async ({ context }, use) => {
      const violations: string[] = []
      context.on('console', (message) => {
        if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) violations.push(message.text())
      })
      await context.addInitScript(() =>
        document.addEventListener('securitypolicyviolation', (event) =>
          console.error(`Content Security Policy: ${event.effectiveDirective} blocked ${event.blockedURI || 'inline'}`),
        ),
      )
      await use()
      expect(violations, 'what the Content-Security-Policy blocked').toEqual([])
    },
    { auto: true },
  ],
})

export { expect }
