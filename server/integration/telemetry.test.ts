import { afterEach, describe, expect, it } from 'vitest'
import { setSignInNeed } from '../../src/api/auth/index.ts'
import { SignInRequiredError } from '../../src/api/fetchKinopeer.ts'
import { getShownHeartbeat } from '../../src/api/settings/shownHeartbeat.ts'
import { startKinopeer, stopKinopeer } from '../test/integration.ts'

afterEach(async () => {
  setSignInNeed(null)
  await stopKinopeer()
})

// Settings' view of what is sent (#652): the page's client against the server's route.
describe('the heartbeat Settings shows, through the client', () => {
  it("reads none from a checkout's server, which sends none", async () => {
    await startKinopeer()
    await expect(getShownHeartbeat()).resolves.toBeUndefined()
  })

  it('is held back by Kinopeer’s own login, as the rest of /api', async () => {
    await startKinopeer({ env: { KINOPEER_AUTH: undefined } })
    await expect(getShownHeartbeat()).rejects.toEqual(new SignInRequiredError('set-up'))
  })
})
