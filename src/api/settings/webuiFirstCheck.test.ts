import { expect, it, vi } from 'vitest'
import { LATEST_RELEASE_URL } from '../../logic/releaseVersion'
import { checkWebuiUpdate } from './webui'

// Its own file, so its one test is the module's first check, before any test resets it
// (src/test/sharedState.ts): a page that has checked nothing yet checks.
it('checks on a page’s first call', async () => {
  vi.stubGlobal('__WEBUI__', true)
  vi.stubGlobal('__APP_VERSION__', '1.4.0')
  const fetchMock = vi.fn<typeof fetch>(async (url) => {
    if (String(url) === LATEST_RELEASE_URL) return Response.json({ tag_name: 'v1.5.0' })
    if (String(url).includes('/clientdata/load')) return Response.json({})
    return new Response(null, { status: 204 })
  })
  vi.stubGlobal('fetch', fetchMock)
  expect((await checkWebuiUpdate(() => 0))?.updates?.available).toBe('1.5.0')
})
