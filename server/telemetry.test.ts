import { describe, expect, it } from 'vitest'
import { TELEMETRY_ENV, telemetryChanges, telemetryConsent, telemetryEnv, telemetryStatus } from './telemetry.ts'

describe('telemetryEnv', () => {
  it('reads on and off in any case, spaces around them ignored, and leaves an unset or empty variable to the app', () => {
    expect(telemetryEnv({})).toEqual({})
    expect(telemetryEnv({ KINOPEER_ERROR_REPORTS: ' OFF ', KINOPEER_USAGE_STATISTICS: 'on' })).toEqual({ errors: false, usage: true })
    expect(telemetryEnv({ KINOPEER_ERROR_REPORTS: '', KINOPEER_USAGE_STATISTICS: '  ' })).toEqual({})
  })

  it('throws for any other value, naming the variable, so a mistyped "off" stops the server rather than sends', () => {
    expect(() => telemetryEnv({ KINOPEER_USAGE_STATISTICS: 'false' })).toThrow('KINOPEER_USAGE_STATISTICS must be "on" or "off", not "false"')
    expect(() => telemetryEnv({ KINOPEER_ERROR_REPORTS: '0' })).toThrow(/KINOPEER_ERROR_REPORTS/)
  })

  it('names a variable per switch', () => {
    expect(TELEMETRY_ENV).toEqual({ errors: 'KINOPEER_ERROR_REPORTS', usage: 'KINOPEER_USAGE_STATISTICS' })
  })
})

describe('telemetryStatus', () => {
  it('is on by default, then what the app saved, then what the environment sets, each switch on its own', () => {
    expect(telemetryStatus(undefined, undefined, undefined)).toEqual({ errors: { on: true, source: null }, usage: { on: true, source: null }, installId: null })
    expect(telemetryStatus({ usage: false }, {}, undefined)).toEqual({ errors: { on: true, source: null }, usage: { on: false, source: 'saved' }, installId: null })
    expect(telemetryStatus({ errors: false, usage: false }, { errors: true }, undefined)).toEqual({
      errors: { on: true, source: 'env' },
      usage: { on: false, source: 'saved' },
      installId: null,
    })
  })

  it('takes a hand-edited value that isn’t on or off as unset', () => {
    expect(telemetryStatus({ errors: 'no' as unknown as boolean }, {}, undefined).errors).toEqual({ on: true, source: null })
  })

  it('says the install ID kept, and none for a hand-edited value that isn’t one (#642)', () => {
    expect(telemetryStatus({}, {}, 'c0ffee00-0000-4000-8000-000000000000').installId).toBe('c0ffee00-0000-4000-8000-000000000000')
    for (const kept of [undefined, '', 42, null, 'alice-home']) expect(telemetryStatus({}, {}, kept).installId, String(kept)).toBeNull()
  })

  it('gives the senders whether each may send, and the install ID to send it with', () => {
    expect(telemetryConsent(telemetryStatus({ errors: false }, {}, 'c0ffee00-0000-4000-8000-000000000000'))).toEqual({ errors: false, usage: true, installId: 'c0ffee00-0000-4000-8000-000000000000' })
    expect(telemetryConsent(telemetryStatus({}, { usage: false }, undefined))).toEqual({ errors: true, usage: false, installId: null })
  })
})

describe('telemetryChanges', () => {
  it('takes the switches sent, each a boolean, and nothing else', () => {
    expect(telemetryChanges({})).toEqual({})
    expect(telemetryChanges({ errors: false, usage: true })).toEqual({ errors: false, usage: true })
    for (const body of [{ errors: 'off' }, { other: true }, { errors: true, constructor: true }, ['errors'], null, 'errors', 42, true]) {
      expect(telemetryChanges(body)).toBeUndefined()
    }
  })
})
