// How scripts/mutants.mjs runs Stryker over a branch's changed lines and gets its report. It takes
// Stryker and the report's reader as arguments, so its test runs neither.

/** Stryker's JSON report, as far as scripts/mutants.mjs reads it. */
export interface Report {
  files: Record<string, { source: string; mutants: { status: string; location: { start: { line: number; column: number }; end: { line: number; column: number } }; mutatorName: string; replacement?: string }[] }>
}

/** Runs Stryker with these arguments and environment; ends the process when Stryker fails. */
export type Stryker = (args: string[], env: Record<string, string>) => void

/**
 * Mutates `ranges` and returns Stryker's report, and whether it took the whole suite. The first run takes only the tests Vitest's
 * `related` finds for the files mutated. When it finds none, Stryker would stop with "No tests were
 * executed" (#700), so it runs with `--allowEmpty`, which instead ends the run with no report at all,
 * not even for a mutant no test runs. Then the ranges run again over the whole suite, whose report
 * lists each mutant, one in a file no test imports as `NoCoverage`, and a comment's ranges as none.
 * That no report means no test ran rests on Stryker 10's `MutationTestExecutor`, which returns
 * before reporting when `allowEmpty` let an empty dry run through.
 */
export function mutate(ranges: string[], stryker: Stryker, readReport: () => Report | undefined): { report: Report; wholeSuite: boolean } {
  const args = ['--mutate', ranges.join(',')]
  // The whole suite is for the second run only, so one left set in the shell doesn't make each mutant run it.
  stryker([...args, '--allowEmpty'], { MUTANTS_WHOLE_SUITE: '' })
  const related = readReport()
  if (related) return { report: related, wholeSuite: false }
  stryker(args, { MUTANTS_WHOLE_SUITE: '1' })
  const whole = readReport()
  if (!whole) throw new Error('Stryker wrote no report on a run over the whole suite.')
  return { report: whole, wholeSuite: true }
}
