import { afterEach, expect, it } from 'vitest'
import { OFFICIAL_BUILD_TAG } from '../logic/telemetryConfig'
import { isOfficialBuild } from './officialBuild'

afterEach(() => {
  document.head.innerHTML = ''
})

it('takes the page for an official build’s by the mark in its head alone (#838)', () => {
  expect(isOfficialBuild()).toBe(false)
  document.head.innerHTML = OFFICIAL_BUILD_TAG.replace('official"', 'other"')
  expect(isOfficialBuild()).toBe(false)
  document.head.innerHTML = OFFICIAL_BUILD_TAG
  expect(isOfficialBuild()).toBe(true)
})
