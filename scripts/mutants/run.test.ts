import { describe, expect, it } from 'vitest'
import { mutate, type Report } from './run.ts'

const report: Report = { files: {} }

/** A Stryker that writes the given reports, one a run, and records how it was run. */
function fakeStryker(reports: (Report | undefined)[]) {
  const runs: { args: string[]; env: Record<string, string> }[] = []
  let written: Report | undefined
  return {
    runs,
    stryker: (args: string[], env: Record<string, string>) => {
      runs.push({ args, env })
      written = reports[runs.length - 1]
    },
    readReport: () => written,
  }
}

describe('mutate', () => {
  it("returns the related tests' report when they ran, after one run", () => {
    const fake = fakeStryker([report])
    expect(mutate(['src/a.ts:1-2', 'src/b.ts:3-3'], fake.stryker, fake.readReport)).toStrictEqual({ report, wholeSuite: false })
    expect(fake.runs).toStrictEqual([{ args: ['--mutate', 'src/a.ts:1-2,src/b.ts:3-3', '--allowEmpty'], env: { MUTANTS_WHOLE_SUITE: '' } }])
  })

  // #700: a comment in a file no test imports, which Stryker ended with "No tests were executed".
  it('runs the ranges again over the whole suite when no related test ran and Stryker wrote no report', () => {
    const fake = fakeStryker([undefined, report])
    expect(mutate(['src/api/settings/types.ts:168-171'], fake.stryker, fake.readReport)).toStrictEqual({ report, wholeSuite: true })
    expect(fake.runs).toStrictEqual([
      { args: ['--mutate', 'src/api/settings/types.ts:168-171', '--allowEmpty'], env: { MUTANTS_WHOLE_SUITE: '' } },
      { args: ['--mutate', 'src/api/settings/types.ts:168-171'], env: { MUTANTS_WHOLE_SUITE: '1' } },
    ])
  })

  it('fails rather than report nothing when the run over the whole suite writes no report either', () => {
    const fake = fakeStryker([undefined, undefined])
    expect(() => mutate(['src/a.ts:1-2'], fake.stryker, fake.readReport)).toThrow('Stryker wrote no report on a run over the whole suite.')
  })
})
