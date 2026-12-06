import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isUsageEvent } from './usageEvents'

/**
 * Every capture names its event as a string the event contract (`usageEvents.ts`) holds, so a new
 * event shows in review as a change to the contract. TypeScript refuses another event already; this
 * also catches one passed through a variable or a cast, which the capture would drop silently.
 */

const ROOT = join(import.meta.dirname, '../..')
const SCANNED = ['src', 'server']
/** The capture's own definition, and the page's, which hands its event on. */
const SKIPPED = new Set(['src/logic/usageCapture.ts', 'src/telemetry/usage.ts'])

/**
 * Each call of a `capture` (or the page's `captureUsage`) in `source` whose first argument isn't a
 * string literal of an event in the contract.
 */
function capturesOutsideContract(source: string): string[] {
  const outside: string[] = []
  for (const match of source.matchAll(/\bcapture(?:Usage)?\(\s*([^,)]*)/g)) {
    const argument = match[1].trim()
    // A quoted string or a template; one with a value in it (`${`) names no event of the contract.
    const literal = /^(?:'([^']*)'|"([^"]*)"|`([^`]*)`)$/.exec(argument)
    const event = literal && (literal[1] ?? literal[2] ?? literal[3])
    if (event == null || !isUsageEvent(event)) outside.push(argument)
  }
  return outside
}

function codeFiles(folder: string): string[] {
  return readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && !file.endsWith('.d.ts'))
    .map((file) => join(folder, file))
}

describe('capturesOutsideContract', () => {
  it('passes a capture of an event the contract holds', () => {
    expect(capturesOutsideContract("usage.capture('$pageview', { $pathname: '/' })")).toEqual([])
    expect(capturesOutsideContract('capture("$pageview", {})')).toEqual([])
    expect(capturesOutsideContract('capture(`$pageview`, {})')).toEqual([])
    expect(capturesOutsideContract("captureUsage('$pageview', { $pathname: template })")).toEqual([])
  })

  it.each([
    ['an event the contract does not hold', "usage.capture('search_submitted', { query })", "'search_submitted'"],
    ['an event in a variable', 'usage.capture(event, {})', 'event'],
    ['an event cast past the types', "usage.capture('search' as '$pageview', {})", "'search' as '$pageview'"],
    ['an event in a template with a value', 'usage.capture(`page_${name}`, {})', '`page_${name}`'],
    ['a capture with nothing', 'usage.capture()', ''],
    ["the page's capture of an event the contract does not hold", "captureUsage('title_opened', { id })", "'title_opened'"],
  ])('finds %s', (_, source, found) => {
    expect(capturesOutsideContract(source)).toEqual([found])
  })

  it('leaves other calls whose names end in capture alone', () => {
    expect(capturesOutsideContract("Sentry.captureException(error)\nrecapture('x')")).toEqual([])
  })
})

describe('the captures in the app and the server', () => {
  it('each name an event of the contract', () => {
    const outside = SCANNED.flatMap(codeFiles)
      .filter((file) => !SKIPPED.has(file))
      .flatMap((file) => capturesOutsideContract(readFileSync(join(ROOT, file), 'utf8')).map((call) => `${relative(ROOT, join(ROOT, file))}: capture(${call}`))
    expect(outside).toEqual([])
  })
})
