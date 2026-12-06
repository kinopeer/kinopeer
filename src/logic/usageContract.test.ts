import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { parseSync } from 'vite'
import { describe, expect, it } from 'vitest'
import { isUsageEvent } from './usageEvents'

/**
 * Every capture names its event as a string the event contract (`usageEvents.ts`) holds, so a new
 * event shows in review as a change to the contract. TypeScript refuses another event already; this
 * also catches one passed through a variable or a cast, which the capture would drop silently.
 *
 * It reads the code with oxc (Vite's `parseSync`), as docs/TESTING.md → Choosing a layer asks of a
 * check that reads code, and finds every call whose callee is named `capture` or `captureUsage`:
 * called by its name, as a property (`usage.capture`, `usage['capture']`, optional `?.(` or `?.capture`),
 * through parentheses, a non-null `!`, a cast or type arguments on the callee, with type arguments or none. What it leaves unread, as
 * classes: a capture called under another name (an alias, `.call`, `.apply`, `Reflect.apply`), a
 * property named by a value (`usage[name]`), and a callee that is any other expression once the
 * unwraps above are taken off (a sequence, a conditional, a logical operator, a call that returns
 * the capture), each because the callee then isn't named `capture`; the types still refuse an event
 * outside the contract there, and the capture drops it.
 */

const ROOT = join(import.meta.dirname, '../..')
const SCANNED = ['src', 'server']
/** The capture's own definition, and the page's, which hands its event on. */
const SKIPPED = new Set(['src/logic/usageCapture.ts', 'src/telemetry/usage.ts'])
const CAPTURES = new Set(['capture', 'captureUsage'])

/** A node of oxc's ESTree, as far as this check reads it. */
interface Node {
  readonly type: string
  readonly start: number
  readonly end: number
  readonly [key: string]: unknown
}

const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string'

/** Each node under `node`, itself included. */
function* nodes(node: unknown): Generator<Node> {
  if (Array.isArray(node)) {
    for (const child of node) yield* nodes(child)
    return
  }
  if (!isNode(node)) return
  yield node
  for (const value of Object.values(node)) if (typeof value === 'object') yield* nodes(value)
}

/** What a call's callee is named, through parentheses, an optional chain, `!`, casts and type arguments. */
function calleeName(callee: Node): string | undefined {
  let node = callee
  while (['ParenthesizedExpression', 'ChainExpression', 'TSNonNullExpression', 'TSAsExpression', 'TSSatisfiesExpression', 'TSTypeAssertion', 'TSInstantiationExpression'].includes(node.type)) node = node.expression as Node
  if (node.type === 'Identifier') return node.name as string
  if (node.type !== 'MemberExpression') return undefined
  const property = node.property as Node
  if (!node.computed && property.type === 'Identifier') return property.name as string
  if (node.computed && property.type === 'Literal' && typeof property.value === 'string') return property.value
  return undefined
}

/** The event a capture's first argument names: a string, or a template with no value in it. */
function eventOf(argument: Node | undefined): string | undefined {
  if (argument?.type === 'Literal' && typeof argument.value === 'string') return argument.value
  if (argument?.type === 'TemplateLiteral' && (argument.expressions as unknown[]).length === 0) {
    return ((argument.quasis as Node[])[0].value as { cooked: string }).cooked
  }
  return undefined
}

/**
 * The first argument, as written, of each capture in `source` that doesn't name an event of the
 * contract as a string; an empty string for a capture with none.
 */
function capturesOutsideContract(source: string, path = 'source.tsx'): string[] {
  const { program, errors } = parseSync(path, source)
  expect(errors, path).toEqual([])
  const outside: string[] = []
  for (const node of nodes(program)) {
    if (node.type !== 'CallExpression' || !CAPTURES.has(calleeName(node.callee as Node) ?? '')) continue
    const argument = (node.arguments as Node[])[0] as Node | undefined
    const event = eventOf(argument)
    if (event === undefined || !isUsageEvent(event)) outside.push(argument ? source.slice(argument.start, argument.end) : '')
  }
  return outside
}

function codeFiles(folder: string): string[] {
  return readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && !file.endsWith('.d.ts'))
    .map((file) => join(folder, file))
}

describe('capturesOutsideContract', () => {
  it.each([
    ['a quoted event', "usage.capture('$pageview', { $pathname: '/' })"],
    ['a double-quoted event', 'capture("$pageview", {})'],
    ['a template with no value', 'capture(`$pageview`, {})'],
    ["the page's capture", "captureUsage('$pageview', { $pathname: template })"],
    ['type arguments', "captureUsage<'$pageview'>('$pageview', { $pathname: '/' })"],
    ['an optional call', "usage.capture?.('$pageview', {})"],
  ])('passes %s of an event the contract holds', (_, source) => {
    expect(capturesOutsideContract(source)).toEqual([])
  })

  it.each([
    ['an event the contract does not hold', "usage.capture('search_submitted', { query })", "'search_submitted'"],
    ['an event in a variable', 'usage.capture(event, {})', 'event'],
    ['an event cast past the types', "usage.capture('search' as '$pageview', {})", "'search' as '$pageview'"],
    ['an event in a template with a value', 'usage.capture(`page_${name}`, {})', '`page_${name}`'],
    ["a template that starts with the contract's event", 'usage.capture(`$pageview${suffix}`, {})', '`$pageview${suffix}`'],
    ['a capture with nothing', 'usage.capture()', ''],
    ['an event spread from a list', 'usage.capture(...args)', '...args'],
    ["the page's capture of an event the contract does not hold", "captureUsage('title_opened', { id })", "'title_opened'"],
    ['a cast behind type arguments', "captureUsage<'$pageview'>(name as never, {})", 'name as never'],
    ['an optional call', 'usage.capture?.(event, {})', 'event'],
    ['an optional member', 'usage?.capture(event, {})', 'event'],
    ['a property named by a string', "usage['capture'](event, {})", 'event'],
    ['a callee in parentheses', '(usage.capture)(event, {})', 'event'],
    ['an optional chain in parentheses', '(usage?.capture)(event, {})', 'event'],
    ['a callee with type arguments in parentheses', "(usage.capture<'$pageview'>)(event, {})", 'event'],
    ['a callee behind a non-null assertion', 'usage.capture!(event, {})', 'event'],
    ['an object behind a non-null assertion', 'usage!.capture(event, {})', 'event'],
    ['a callee cast', '(usage.capture as Capture)(event, {})', 'event'],
    ['a callee held to a type', '(usage.capture satisfies Capture)(event, {})', 'event'],
    ['a capture in JSX', '<button onClick={() => captureUsage(event, {})} />', 'event'],
  ])('finds %s', (_, source, found) => {
    expect(capturesOutsideContract(source)).toEqual([found])
  })

  it("finds a callee cast with angle brackets, which only a .ts file can spell", () => {
    expect(capturesOutsideContract('(<Capture>usage.capture)(event, {})', 'source.ts')).toEqual(['event'])
  })

  it.each([
    ['another call whose name ends in capture', 'Sentry.captureException(error)'],
    ['one whose name has capture inside', "recapture('x')"],
    ['a word in a string', "log('capture(event)')"],
    ['a word in a comment', '// usage.capture(event)'],
    // The classes left unread (the header): the callee isn't named capture.
    ['a capture under another name', "const send = usage.capture\nsend('x', {})"],
    ['a capture through call', "usage.capture.call(usage, 'x', {})"],
    ['a property named by a value', "usage[name]('x', {})"],
    ['one named by a value in a variable called capture', "usage[capture]('x', {})"],
    ['a callee built by a sequence', "(0, usage.capture)('x', {})"],
    ['a callee built by a conditional', "(flag ? usage.capture : capture)('x', {})"],
    ['a callee built by a logical operator', "(usage.capture ?? noop)('x', {})"],
    ['a callee a call returns', "captureOf(usage)('x', {})"],
  ])('leaves alone %s', (_, source) => {
    expect(capturesOutsideContract(source)).toEqual([])
  })
})

describe('the captures in the app and the server', () => {
  it('each name an event of the contract', () => {
    const outside = SCANNED.flatMap(codeFiles)
      .filter((file) => !SKIPPED.has(file))
      .flatMap((file) => capturesOutsideContract(readFileSync(join(ROOT, file), 'utf8'), file).map((call) => `${relative(ROOT, join(ROOT, file))}: capture(${call}`))
    expect(outside).toEqual([])
  })
})
