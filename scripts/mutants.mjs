// Runs Stryker over the lines this branch changes and prints what survived, as Markdown:
// `npm run test:mutants`. Stryker's progress goes to stderr, the report to stdout, which CI adds to
// the commit as its "Mutants report" check. Survivors don't fail the run, because some are mutants
// no test can tell from the original; the PR says what each one is (docs/TESTING.md → A test that
// can fail).
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mutate } from './mutants/run.ts'

const BASE = process.env.MUTANTS_BASE || 'origin/main'
const REPORT = 'reports/mutants.json'
const CONFIG = 'scripts/mutants/stryker.config.mjs'
const SOURCE = /\.tsx?$/
// Which folders are mutated and which of their files aren't production code sit in checks.json, as
// data, so the checks guard (scripts/guard/) marks a PR that mutates less.
const { mutants } = JSON.parse(readFileSync(new URL('../checks.json', import.meta.url), 'utf8'))
const NOT_PRODUCTION = new RegExp(mutants.notProduction.join('|'))

function git(...args) {
  const { status, stdout, stderr } = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 })
  if (status !== 0) throw new Error(`git ${args.join(' ')}: ${stderr}`)
  return stdout
}

// `file:first-last` for each hunk the branch added or changed. A hunk that only deletes has no lines
// on this side, and so nothing to mutate.
function changedRanges() {
  const ranges = []
  let file
  for (const line of git('diff', '-U0', `${BASE}...HEAD`, '--', ...mutants.folders).split('\n')) {
    if (line.startsWith('+++ ')) {
      const path = line.slice('+++ b/'.length)
      file = SOURCE.test(path) && !NOT_PRODUCTION.test(path) ? path : undefined
    }
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (hunk && file) {
      const [first, count] = [Number(hunk[1]), Number(hunk[2] ?? 1)]
      if (count > 0) ranges.push(`${file}:${first}-${first + count - 1}`)
    }
  }
  return ranges
}

function survivors({ files }) {
  return Object.entries(files).flatMap(([file, { source, mutants }]) =>
    mutants
      .filter(({ status }) => status === 'Survived' || status === 'NoCoverage')
      .map(({ location: { start, end }, mutatorName, replacement, status }) => {
        const first = source.split('\n')[start.line - 1]
        const original = first.slice(start.column - 1, start.line === end.line ? end.column - 1 : undefined).trim()
        const noTest = status === 'NoCoverage' ? ', no test runs it' : ''
        return `- \`${file}:${start.line}\` ${mutatorName}${noTest}: \`${original}\` → \`${replacement ?? ''}\``.replaceAll('\n', ' ')
      }),
  )
}

// Stryker's own binary, from this checkout's dev dependencies. Not through npx: without them it
// fetches the npm package named `stryker`, an old one that isn't Stryker, and runs it, and with
// `--no` it still runs one it fetched before (#351). Not through Node's lookup either, which walks up
// past the checkout: a Claude Code worktree sits inside the main clone and would take its Stryker,
// and with it the main clone's Vitest and dependencies.
function strykerBin() {
  const manifest = fileURLToPath(new URL('../node_modules/@stryker-mutator/core/package.json', import.meta.url))
  if (!existsSync(manifest)) {
    console.error("Stryker isn't installed in this checkout: run npm ci first.")
    process.exit(1)
  }
  return join(dirname(manifest), JSON.parse(readFileSync(manifest, 'utf8')).bin.stryker)
}

function stryker(args, env = {}) {
  const { status } = spawnSync(process.execPath, [strykerBin(), 'run', CONFIG, ...args], { stdio: ['ignore', 2, 2], env: { ...process.env, ...env } })
  if (status !== 0) process.exit(status ?? 1)
}

// In CI, the count for the workflow, which picks the check's conclusion by it rather than by
// reading the report's wording.
function survived(count) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `survived=${count}\n`)
}

const commit = git('rev-parse', '--short', 'HEAD').trim()
const ranges = changedRanges()
if (ranges.length === 0) {
  // Still a dry run, so a branch that changes only Stryker's settings or a dependency, such as a
  // Dependabot bump, finds out whether Stryker still runs (#285). It runs the whole suite, not only
  // the tests related to the files Stryker would mutate (scripts/mutants/stryker.config.mjs), so a test that can't
  // run in Stryker's sandbox fails on the PR that adds it (#467).
  stryker(['--dryRunOnly'], { MUTANTS_WHOLE_SUITE: '1' })
  console.log(`**Mutants at ${commit}:** nothing to mutate, no production lines changed since ${BASE}; Stryker's dry run of the whole suite passed.`)
  survived(0)
  process.exit(0)
}

rmSync(REPORT, { force: true })
const { report, wholeSuite } = mutate(ranges, stryker, () => (existsSync(REPORT) ? JSON.parse(readFileSync(REPORT, 'utf8')) : undefined))
const left = survivors(report)
const total = Object.values(report.files).reduce((sum, { mutants }) => sum + mutants.length, 0)
// Said in the report, so a run that takes the whole suite every time (Vitest's `related` broken by a
// bump) shows there rather than only as a slower check.
const over = wholeSuite ? ', over the whole suite, since no test imports their files' : ''
console.log(`**Mutants at ${commit}:** ${left.length} survived of ${total}, over ${ranges.length} changed ranges${over}.`)
if (left.length > 0) console.log(`\n${left.join('\n')}`)
survived(left.length)
