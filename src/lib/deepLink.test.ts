import { describe, expect, it } from 'vitest'
import { isDeepLink, replacedState } from './deepLink'

describe('isDeepLink', () => {
  it('reads the document’s first entry as opened from a link', () => {
    expect(isDeepLink({ key: 'default', state: null })).toBe(true)
  })

  it('reads an entry that replaced it and said so as opened from a link', () => {
    expect(isDeepLink({ key: 'a1b2c3', state: { deepLink: true } })).toBe(true)
  })

  it('reads any other entry as opened from inside the app', () => {
    expect(isDeepLink({ key: 'a1b2c3', state: null })).toBe(false)
    expect(isDeepLink({ key: 'a1b2c3', state: { deepLink: false } })).toBe(false)
    expect(isDeepLink({ key: 'a1b2c3', state: { background: {} } })).toBe(false)
  })
})

describe('replacedState', () => {
  it('keeps what the entry knew', () => {
    expect(replacedState({ key: 'a1b2c3', state: { start: { id: 1 }, deepLink: false } })).toEqual({ start: { id: 1 }, deepLink: false })
  })

  it('says the document’s first entry was opened from a link, whatever a reload left in its state', () => {
    expect(replacedState({ key: 'default', state: null })).toEqual({ deepLink: true })
    expect(replacedState({ key: 'default', state: { deepLink: false } })).toEqual({ deepLink: true })
  })
})
