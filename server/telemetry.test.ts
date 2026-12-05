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
    expect(telemetryStatus(undefined, undefined)).toEqual({ errors: { on: true, source: null }, usage: { on: true, source: null } })
    expect(telemetryStatus({ usage: false }, {})).toEqual({ errors: { on: true, source: null }, usage: { on: false, source: 'saved' } })
    expect(telemetryStatus({ errors: false, usage: false }, { errors: true })).toEqual({ errors: { on: true, source: 'env' }, usage: { on: false, source: 'saved' } })
  })

  it('takes a hand-edited value that isn’t on or off as unset', () => {
    expect(telemetryStatus({ errors: 'no' as unknown as boolean }, {}).errors).toEqual({ on: true, source: null })
  })

  it('gives the senders whether each may send', () => {
    expect(telemetryConsent(telemetryStatus({ errors: false }, {}))).toEqual({ errors: false, usage: true })
    expect(telemetryConsent(telemetryStatus({}, { usage: false }))).toEqual({ errors: true, usage: false })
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
