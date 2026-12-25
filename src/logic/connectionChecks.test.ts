import { describe, expect, it, vi } from 'vitest'
import { createConnectionChecks } from './connectionChecks'

describe('createConnectionChecks', () => {
  it('keeps each connection’s last answer, a failure too, the newest in place of the one before', () => {
    const checks = createConnectionChecks()
    expect(checks.last('prowlarr')).toBeUndefined()
    checks.keep('prowlarr', checks.version('prowlarr'), { data: 'answered' })
    expect(checks.last('prowlarr')).toEqual({ data: 'answered' })
    expect(checks.last('tmdb')).toBeUndefined()
    checks.keep('prowlarr', checks.version('prowlarr'), { error: 'down' })
    expect(checks.last('prowlarr')).toEqual({ error: 'down' })
  })

  it('gives an answer only for the subject it’s about', () => {
    const checks = createConnectionChecks()
    checks.keep('telegram', 0, { data: 'answered' }, 'one_bot')
    expect(checks.last('telegram', 'one_bot')).toEqual({ data: 'answered' })
    expect(checks.last('telegram', 'another_bot')).toBeUndefined()
  })

  it('forgets the answer once the connection’s address or key is replaced, and never keeps one asked before it', () => {
    const checks = createConnectionChecks()
    const asked = checks.version('prowlarr')
    checks.keep('prowlarr', asked, { data: 'old' })
    checks.keep('tmdb', checks.version('tmdb'), { data: 'other' })
    checks.replaced('prowlarr')
    expect(checks.last('prowlarr')).toBeUndefined()
    expect(checks.last('tmdb')).toEqual({ data: 'other' })

    checks.keep('prowlarr', asked, { data: 'old, late' })
    expect(checks.last('prowlarr')).toBeUndefined()
    checks.keep('prowlarr', checks.version('prowlarr'), { data: 'new' })
    expect(checks.last('prowlarr')).toEqual({ data: 'new' })
  })

  it('tells its followers of a replacement until they leave', () => {
    const checks = createConnectionChecks()
    const listener = vi.fn()
    const leave = checks.follow(listener)
    checks.replaced('tmdb')
    expect(listener).toHaveBeenCalledTimes(1)
    leave()
    checks.replaced('tmdb')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('forgets every answer when cleared', () => {
    const checks = createConnectionChecks()
    checks.keep('prowlarr', 0, { data: 'answered' })
    checks.keep('tmdb', 0, { data: 'answered' })
    checks.clear()
    expect(checks.last('prowlarr')).toBeUndefined()
    expect(checks.last('tmdb')).toBeUndefined()
  })
})
