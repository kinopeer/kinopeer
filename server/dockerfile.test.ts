// The image runs server/ from source with no bundler (Dockerfile), and copies of src/ only the
// modules the server imports for more than their types, each by name (ARCHITECTURE → The
// production server). A module the server imports at runtime that the Dockerfile doesn't copy
// stops the image at start, which only CI's docker job would otherwise show. The imports are read
// from each module's syntax tree, so an import in a comment or a type-only one isn't counted: static
// imports and re-exports, JSON ones among them, and `import()` of a fixed path. An `import()` of a
// computed path, which no syntax tree can resolve, is left unread. Of the Dockerfile, it reads a COPY
// whose destination names the path in full, as each of its COPYs does; a destination ending in `/`,
// which Docker reads differently for a file and a directory, isn't read, so a path copied that way
// fails the test rather than passing it.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSync } from 'vite'
import { describe, expect, it } from 'vitest'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

type Node = { type: string; [key: string]: unknown }

/** Every `import()` of a fixed path, a string or a template with no substitutions, in a syntax tree, at any depth. */
function dynamicImports(node: unknown, found: string[] = []): string[] {
  if (Array.isArray(node)) {
    for (const child of node) dynamicImports(child, found)
  } else if (node && typeof node === 'object') {
    const { type, source } = node as Node
    const path = source as { type?: string; value?: unknown; expressions?: unknown[]; quasis?: { value: { cooked: string } }[] } | undefined
    if (type === 'ImportExpression' && path?.type === 'Literal' && typeof path.value === 'string') found.push(path.value)
    if (type === 'ImportExpression' && path?.type === 'TemplateLiteral' && path.expressions?.length === 0) found.push(path.quasis?.[0]?.value.cooked ?? '')
    for (const child of Object.values(node)) dynamicImports(child, found)
  }
  return found
}

/**
 * The relative modules a source imports or re-exports at runtime, JSON ones included: not `import type`,
 * nor one of only type specifiers. An `import()` counts when its path is a literal.
 */
function runtimeImports(source: string): string[] {
  const { program, errors } = parseSync('module.ts', source)
  expect(errors).toEqual([])
  const imports: string[] = []
  for (const node of (program as unknown as { body: Node[] }).body) {
    if (!['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type)) continue
    const from = (node.source as { value?: string } | null)?.value
    if (!from) continue
    if (node.importKind === 'type' || node.exportKind === 'type') continue
    const specifiers = (node.specifiers as Node[] | undefined) ?? []
    const typeOnly = specifiers.length > 0 && specifiers.every((specifier) => specifier.importKind === 'type' || specifier.exportKind === 'type')
    if (!typeOnly) imports.push(from)
  }
  imports.push(...dynamicImports(program))
  return imports.filter((from) => from.startsWith('.'))
}

/** Every module, relative to the repository, that the server's runtime code reaches from `server/`. */
function serverModules(): Set<string> {
  const start = readdirSync(join(ROOT, 'server'), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.startsWith('test/') && !file.startsWith('integration/'))
    .map((file) => join('server', file))
  const seen = new Set<string>()
  const queue = [...start]
  while (queue.length) {
    const file = queue.pop() as string
    if (seen.has(file)) continue
    seen.add(file)
    // A JSON module is copied like any other but imports nothing.
    if (file.endsWith('.json')) continue
    for (const from of runtimeImports(readFileSync(join(ROOT, file), 'utf8'))) queue.push(normalize(join(dirname(file), from)))
  }
  return seen
}

/**
 * Each path the Dockerfile's runtime stage copies from the build stage, relative to /app, with where
 * it lands relative to the runtime stage's /app. A destination ending in `/` is kept as it is written,
 * so it never matches a source.
 */
function copied(dockerfile: string): { from: string; to: string }[] {
  const runtime = dockerfile.split(/^FROM /m).at(-1) ?? ''
  // One WORKDIR, /app, set before the first COPY, so every destination is relative to it.
  expect([...runtime.matchAll(/^WORKDIR (\S+)$/gm)].map(([, dir]) => dir)).toEqual(['/app'])
  expect(runtime.search(/^WORKDIR /m)).toBeLessThan(runtime.search(/^COPY /m))
  return [...runtime.matchAll(/^COPY --from=build (?:--chown=\S+ )?\/app\/(\S+) (\S+)$/gm)].map(([, from, to]) => ({
    from: from as string,
    to: (to as string).endsWith('/') ? (to as string) : normalize(to as string),
  }))
}

/** Whether the runtime stage has a file at the same path under /app as in the repository. */
function inImage(file: string, copies: { from: string; to: string }[]): boolean {
  return copies.some(({ from, to }) => from === to && (file === from || file.startsWith(`${from}/`)))
}

describe('runtimeImports', () => {
  it.each([
    ["import { a } from './a.ts'", ['./a.ts']],
    ["import a from '../src/a.ts'", ['../src/a.ts']],
    ["import { type A, b } from './a.ts'", ['./a.ts']],
    ["export { a } from './a.ts'", ['./a.ts']],
    ["export * from './a.ts'", ['./a.ts']],
    ["import pkg from '../package.json' with { type: 'json' }", ['../package.json']],
    ["const a = await import('./a.ts')", ['./a.ts']],
    ["function f() { return import('../src/a.ts') }", ['../src/a.ts']],
    ["const a = await import(`./${name}.ts`)", []],
    ["const a = await import(`../src/a.ts`)", ['../src/a.ts']],
    ["const a = await import('node:fs')", []],
    ["import type { A } from './a.ts'", []],
    ["import { type A } from './a.ts'", []],
    ["export type { A } from './a.ts'", []],
    ["import { a } from 'node:fs'", []],
    ["// import { a } from './a.ts'", []],
  ])('%s → %j', (source, expected) => {
    expect(runtimeImports(source)).toEqual(expected)
  })
})

describe('The image', () => {
  it('copies every module outside server/ the server imports at runtime, to the same path', () => {
    const copies = copied(readFileSync(join(ROOT, 'Dockerfile'), 'utf8'))
    expect(inImage('server/main.ts', copies)).toBe(true)
    const outside = [...serverModules()].filter((file) => !file.startsWith('server/'))
    expect(outside).toContain('package.json')
    expect(outside.some((file) => file.startsWith('src/'))).toBe(true)
    for (const file of outside) expect(inImage(file, copies), file).toBe(true)
  })

  it.each([
    ['COPY --from=build /app/src/a.ts ./src/a.ts', 'src/a.ts', true],
    ['COPY --from=build /app/package.json ./package.json', 'package.json', true],
    ['COPY --from=build /app/package.json ./', 'package.json', false],
    ['COPY --from=build /app/server ./', 'server/main.ts', false],
    ['COPY --from=build /app/src ./src/', 'src/a.ts', false],
    ['COPY --from=build /app/server ./server', 'server/main.ts', true],
    ['COPY --from=build /app/src/a.ts ./a.ts', 'src/a.ts', false],
    ['COPY --from=build /app/src/a.ts ./src/', 'src/a.ts', false],
    ['COPY --from=build /app/server ./srv', 'server/main.ts', false],
    ['COPY --from=build /app/src/a ./src/a', 'src/ab.ts', false],
  ])('%s has %s in place: %s', (line, file, expected) => {
    expect(inImage(file, copied(`FROM build AS build\nFROM runtime\nWORKDIR /app\n${line}\n`))).toBe(expected)
  })

  it('reads COPYs only in a runtime stage whose one WORKDIR, set before them, is /app', () => {
    const copy = 'COPY --from=build /app/server ./server'
    expect(() => copied(`FROM runtime\nWORKDIR /app\nWORKDIR /srv\n${copy}\n`)).toThrow()
    expect(() => copied(`FROM runtime\n${copy}\nWORKDIR /app\n`)).toThrow()
    expect(() => copied(`FROM runtime\nWORKDIR /app\n${copy}\n`)).not.toThrow()
    expect(() => copied(`FROM runtime\nWORKDIR /srv\n${copy}\n`)).toThrow()
  })
})
