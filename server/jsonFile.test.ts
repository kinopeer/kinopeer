import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { JsonFile } from './jsonFile.ts'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'kinopeer-json-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('JsonFile', () => {
  it('starts empty, writes the file readable only by the server and reads it back', async () => {
    const file = new JsonFile<Record<string, number>>(join(dir, 'nested'), 'data.json')
    expect(await file.load()).toEqual({})
    expect(file.current).toEqual({})

    await file.change((current) => ({ ...current, a: 1 }))

    const path = join(dir, 'nested', 'data.json')
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ a: 1 })
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    expect(file.current).toEqual({ a: 1 })
    expect(await new JsonFile(join(dir, 'nested'), 'data.json').load()).toEqual({ a: 1 })
  })

  it('treats a broken or non-object file as empty, saying it couldn’t be read until a change writes it anew', async () => {
    await writeFile(join(dir, 'broken.json'), '{ not json')
    await writeFile(join(dir, 'list.json'), '[1, 2]')
    const broken = new JsonFile<Record<string, number>>(dir, 'broken.json')
    const list = new JsonFile(dir, 'list.json')
    expect(await broken.load()).toEqual({})
    expect(await list.load()).toEqual({})
    expect(broken.unreadable).toBe(true)
    expect(list.unreadable).toBe(true)
    await broken.change(() => ({ a: 1 }))
    expect(broken.unreadable).toBe(false)
    // A missing file is a fresh start, not one that couldn't be read.
    const missing = new JsonFile(dir, 'missing.json')
    await missing.load()
    expect(missing.unreadable).toBe(false)
  })

  it('with strict, takes only a missing file for an empty one, and reads it again after a failure', async () => {
    expect(await new JsonFile(dir, 'missing.json', { strict: true }).load()).toEqual({})
    await writeFile(join(dir, 'broken.json'), '{ not json')
    await writeFile(join(dir, 'list.json'), '[1, 2]')
    await expect(new JsonFile(dir, 'broken.json', { strict: true }).load()).rejects.toThrow()
    await expect(new JsonFile(dir, 'list.json', { strict: true }).load()).rejects.toThrow('not a JSON object')
    for (const [name, json] of [['number.json', '5'], ['text.json', '"text"'], ['null.json', 'null']]) {
      await writeFile(join(dir, name), json)
      await expect(new JsonFile(dir, name, { strict: true }).load(), json).rejects.toThrow('not a JSON object')
    }
    // A file it can't read, root or not: a directory in its place.
    await mkdir(join(dir, 'unreadable.json'))
    const unreadable = new JsonFile<Record<string, number>>(dir, 'unreadable.json', { strict: true })
    await expect(unreadable.load()).rejects.toThrow()
    await expect(unreadable.change((current) => ({ ...current, a: 1 }))).rejects.toThrow()

    await rm(join(dir, 'unreadable.json'), { recursive: true })
    await writeFile(join(dir, 'unreadable.json'), '{"a": 2}')
    expect(await unreadable.load()).toEqual({ a: 2 })
  })

  it('applies changes made at the same time one after another, losing none', async () => {
    const file = new JsonFile<Record<string, number>>(dir, 'data.json')
    await Promise.all(['a', 'b', 'c'].map((key) => file.change((current) => ({ ...current, [key]: 1 }))))
    expect(JSON.parse(await readFile(join(dir, 'data.json'), 'utf8'))).toEqual({ a: 1, b: 1, c: 1 })
  })

  it('writes nothing when the change returns the contents unchanged', async () => {
    const file = new JsonFile<Record<string, number>>(dir, 'data.json')
    const loaded = await file.load()
    expect(await file.change((current) => current)).toBe(loaded)
    await expect(stat(join(dir, 'data.json'))).rejects.toThrow()
  })

  it('keeps working after a failed write', async () => {
    const file = new JsonFile<Record<string, number>>(dir, 'data.json')
    await expect(
      file.change(() => {
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    await expect(file.change(() => ({ a: 1 }))).resolves.toEqual({ a: 1 })
  })
})
