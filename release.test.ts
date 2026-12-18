// A release's own text: release.yml makes the GitHub Release from `release-notes/<version>.md`, what the
// version brings for a user, with the changelog's section folded under it, and fails at the tag without it. These tests say so in the release PR, which
// adds the changelog's section, rather than first at the tag (.claude/skills/release/SKILL.md → 3. The release PR).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'

const ROOT = import.meta.dirname

/** The last version released without notes of its own, whose GitHub Release took the changelog's section; release.yml asks every
 * version after it for notes, a patch of an older one too, so this test asks the same ones. */
const LAST_WITHOUT_NOTES = '1.4.0'

const parts = (version: string): number[] => version.split('.').map(Number)

/** Whether `a` comes after `b`, both `major.minor.patch`. */
const after = (a: string, b: string): boolean => {
  const [x, y] = [parts(a), parts(b)]
  const differs = x.findIndex((part, i) => part !== y[i])
  return differs !== -1 && x[differs] > y[differs]
}

/** The versions `changelog` has a `## x.y.z` section for, after `last`. */
const versionsSince = (changelog: string, last: string): string[] =>
  [...changelog.matchAll(/^## (\d+\.\d+\.\d+)(?: |$)/gm)].map((match) => match[1]).filter((version) => after(version, last))

const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')

/** A version's notes, or nothing when the file isn't there. */
const notes = (version: string): string => {
  try {
    return read(`release-notes/${version}.md`)
  } catch {
    return ''
  }
}

describe('versionsSince', () => {
  it('takes the released sections after the last version without notes, a patch of an older one too, not Unreleased or the ones before', () => {
    const changelog = ['# Changelog', '## Unreleased', '## 1.10.0 - 2027-03-01', '## 1.4.1 - 2026-12-20', '## 1.5.0 - 2026-12-18', '## 1.4.0 - 2026-12-10', '## 0.9.0 - 2026-10-01'].join('\n')

    expect(versionsSince(changelog, '1.4.0')).toEqual(['1.10.0', '1.4.1', '1.5.0'])
  })
})

describe('The release notes', () => {
  it('are there for every version the changelog has a section for, after the last without notes', () => {
    const missing = versionsSince(read('CHANGELOG.md'), LAST_WITHOUT_NOTES).filter((version) => !/\S/.test(notes(version)))

    expect(missing).toEqual([])
  })

  it('are the file the release workflow makes the GitHub Release from', () => {
    const workflow = parse(read('.github/workflows/release.yml')) as { jobs: Record<string, { steps?: { name?: string; run?: string }[] }> }
    const steps = Object.values(workflow.jobs).flatMap((job) => job.steps ?? [])
    const step = (name: string) => steps.find((each) => each.name === name)?.run

    const check = step('Check the tag, the changelog and the release notes')
    expect(check).toContain('notes="release-notes/$version.md"')
    expect(check).toMatch(/cat "\$notes"[\s\S]*> release-body\.md/)
    expect(step('Create the GitHub Release')).toContain('--notes-file release-body.md')
  })
})
