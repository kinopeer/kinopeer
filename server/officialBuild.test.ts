import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { OFFICIAL_BUILD_TAG } from '../src/logic/telemetryConfig.ts'
import { isOfficialBuild } from './officialBuild.ts'

it('takes a build for an official one by the mark in its index.html alone (#838)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'kinopeer-build-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  // Nothing built yet.
  expect(await isOfficialBuild(root)).toBe(false)
  await writeFile(join(root, 'index.html'), '<head><title>Kinopeer</title></head>')
  expect(await isOfficialBuild(root)).toBe(false)
  await writeFile(join(root, 'index.html'), `<head>${OFFICIAL_BUILD_TAG}</head>`)
  expect(await isOfficialBuild(root)).toBe(true)
})
