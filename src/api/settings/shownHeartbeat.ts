import { SignInRequiredError, fetchKinopeer } from '../fetchKinopeer'
import { SHOWN_HEARTBEAT_PATH } from '../../logic/heartbeat'
import type { ShownEvent } from '../../logic/usageCapture'

/** Kinopeer's server didn't answer with the heartbeat Settings shows. */
export class HeartbeatUnavailableError extends Error {
  constructor() {
    super('Kinopeer did not answer with the usage heartbeat')
    this.name = 'HeartbeatUnavailableError'
  }
}

/**
 * The server's heartbeat as Settings shows it (#652, `GET /api/telemetry/heartbeat`, `server/usage.ts`):
 * the latest one sent, else one made now as it would go; undefined where the server sends none (a
 * checkout, a build with no project key). Throws `HeartbeatUnavailableError` when the server didn't
 * answer with it, Kinopeer's sign-in as `SignInRequiredError`, and an abort as itself.
 */
export async function getShownHeartbeat(signal?: AbortSignal): Promise<ShownEvent | undefined> {
  const response = await fetchKinopeer(SHOWN_HEARTBEAT_PATH, { signal }).catch((error: unknown) => {
    // Kinopeer's login asking for a sign-in stays that, so the app shows its screen.
    if (signal?.aborted || error instanceof SignInRequiredError) throw error
    throw new HeartbeatUnavailableError()
  })
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new HeartbeatUnavailableError()
  // Null where the server sends none; a body that doesn't parse is no answer either.
  const shown = (await response.json().catch((error: unknown) => {
    if (signal?.aborted) throw error
    throw new HeartbeatUnavailableError()
  })) as ShownEvent | null
  return shown ?? undefined
}
