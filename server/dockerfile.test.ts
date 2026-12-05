// The image runs server/ from source with no bundler (Dockerfile), and copies of src/ only the
// modules the server imports for more than their types, each by name (ARCHITECTURE → The
// production server). A module the server imports at runtime that the Dockerfile doesn't copy
// stops the image at start, which only CI's docker job would otherwise show. The imports are read
// from each module's syntax tree, so an import in a comment or a type-only one isn't counted.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, normalize, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSync } from 'vite'
import { describe, expect, it } from 'vitest'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

type Node = { type: string; [key: string]: unknown }

/** The relative modules a source imports or re-exports at runtime: not `import type`, nor one of only type specifiers. */
function runtimeImports(source: string): string[] {
  const { program, errors } = parseSync('module.ts', source)
  expect(errors).toEqual([])
  const imports: string[] = []
  for (const node of (program as unknown as { body: Node[] }).body) {
    if (!['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type)) continue
    const from = (node.source as { value?: string } | null)?.value
    if (!from?.startsWith('.')) continue
    if (node.importKind === 'type' || node.exportKind === 'type') continue
    const specifiers = (node.specifiers as Node[] | undefined) ?? []
    const typeOnly = specifiers.length > 0 && specifiers.every((specifier) => specifier.importKind === 'type' || specifier.exportKind === 'type')
    if (!typeOnly) imports.push(from)
  }
  return imports
}

/** Every module, relative to the repository, that the server's runtime code reaches from `server/`. */
function serverModules(): Set<string> {
  const start = readdirSync(join(ROOT, 'server'), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.startsWith('test') && !file.startsWith('integration'))
    .map((file) => join('server', file))
  const seen = new Set<string>()
  const queue = [...start]
  while (queue.length) {
    const file = queue.pop() as string
    if (seen.has(file)) continue
    seen.add(file)
    for (const from of runtimeImports(readFileSync(join(ROOT, file), 'utf8'))) {
      if (from.endsWith('.json')) continue
      queue.push(normalize(join(dirname(file), from)))
    }
  }
  return seen
}

/** The paths the Dockerfile's runtime stage copies from the build stage, relative to /app. */
function copied(): string[] {
  const runtime = readFileSync(join(ROOT, 'Dockerfile'), 'utf8').split(/^FROM /m).at(-1) ?? ''
  return [...runtime.matchAll(/^COPY --from=build (?:--chown=\S+ )?\/app\/(\S+) /gm)].map((match) => match[1] as string)
}

describe('runtimeImports', () => {
  it.each([
    ["import { a } from './a.ts'", ['./a.ts']],
    ["import a from '../src/a.ts'", ['../src/a.ts']],
    ["import { type A, b } from './a.ts'", ['./a.ts']],
    ["export { a } from './a.ts'", ['./a.ts']],
    ["export * from './a.ts'", ['./a.ts']],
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
  it('copies every module of src/ the server imports at runtime', () => {
    const copies = copied()
    expect(copies).toContain('server')
    const outside = [...serverModules()].filter((file) => !file.startsWith(`server/`)).map((file) => relative(ROOT, join(ROOT, file)))
    expect(outside.length).toBeGreaterThan(0)
    for (const file of outside) expect(copies, file).toContain(file)
  })
})
