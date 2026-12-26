import { describe, expect, it } from 'vitest'
import { capped, commands, compareChecks, compareLint, compareScripts, compareStylesheets, compareTokens, compareWorkflows, findings, readsWhole, report, reportJson, scanAdded, workflowSteps, type Finding } from './signs.ts'

const json = (value: unknown) => JSON.stringify(value)
/** What each finding calls for and says, without its file. */
const said = (found: Finding[]) => found.map(({ needs, what }) => `${needs}: ${what}`)

describe('compareChecks', () => {
  const checks = {
    coverage: { include: ['src/**'], exclude: ['**/*.test.ts'], thresholds: { lines: 96, branches: 93 } },
    mutants: { folders: ['src', 'server'], notProduction: ['/test/'], excludedMutations: ['StringLiteral'], testsLeftOut: ['/checks.test.ts'] },
  }
  const withCoverage = (coverage: object) => json({ ...checks, coverage: { ...checks.coverage, ...coverage } })
  const withMutants = (mutants: object) => json({ ...checks, mutants: { ...checks.mutants, ...mutants } })

  it('finds nothing in a file that says the same in another layout', () => {
    expect(compareChecks(json(checks), JSON.stringify(checks, null, 2))).toEqual([])
  })

  it.each([
    ['a threshold lowered', withCoverage({ thresholds: { lines: 95, branches: 93 } }), ['owner: the threshold `coverage.thresholds.lines` is lowered: `96` → `95`']],
    ['a threshold removed', withCoverage({ thresholds: { lines: 96 } }), ['owner: the threshold `coverage.thresholds.branches` is lowered: `93` → nothing']],
    ['a threshold that is no longer a number', withCoverage({ thresholds: { lines: '97', branches: 93 } }), ['owner: the threshold `coverage.thresholds.lines` is lowered: `96` → `"97"`']],
    ['a path added to what coverage leaves out', withCoverage({ exclude: ['**/*.test.ts', 'src/api/**'] }), ['owner: `coverage.exclude` leaves out more: `"src/api/**"` is added']],
    ['a path removed from what coverage measures', withCoverage({ include: [] }), ['owner: `coverage.include` takes in less: `"src/**"` is removed']],
    ['a mutator added to those left out', withMutants({ excludedMutations: ['StringLiteral', 'BooleanLiteral'] }), ['owner: `mutants.excludedMutations` leaves out more: `"BooleanLiteral"` is added']],
    ['a pattern added to what is not mutated', withMutants({ notProduction: ['/test/', '^server/'] }), ['owner: `mutants.notProduction` leaves out more: `"^server/"` is added']],
    ['a test added to those Stryker leaves out', withMutants({ testsLeftOut: ['/checks.test.ts', '/server/matches.test.ts'] }), ['owner: `mutants.testsLeftOut` leaves out more: `"/server/matches.test.ts"` is added']],
    ['a folder removed from those mutated', withMutants({ folders: ['src'] }), ['owner: `mutants.folders` takes in less: `"server"` is removed']],
    [
      'an entry rewritten, as one added and one removed',
      withCoverage({ exclude: ['**/*.spec.ts'] }),
      ['owner: `coverage.exclude` leaves out more: `"**/*.spec.ts"` is added', 'review: `coverage.exclude` changed: `"**/*.test.ts"` is removed'],
    ],
    [
      'an exclusion list that is no longer a list',
      withCoverage({ exclude: 'src/**' }),
      ['owner: `coverage.exclude` is no longer a list the guard can read: `["**/*.test.ts"]` → `"src/**"`'],
    ],
    ['a list of what is checked that is gone', withMutants({ folders: undefined }), ['owner: `mutants.folders` is no longer a list the guard can read: `["src","server"]` → nothing']],
    [
      'a list replaced by an object',
      withCoverage({ include: { app: ['src/**'] } }),
      ['owner: `coverage.include` is no longer a list the guard can read: `["src/**"]` → nothing', 'review: `coverage.include.app` changed: nothing → `["src/**"]`'],
    ],
  ])('sends %s to the owner', (_name, head, expected) => {
    expect(said(compareChecks(json(checks), head))).toEqual(expected)
  })

  it.each([
    ['a threshold raised', withCoverage({ thresholds: { lines: 97, branches: 93 } }), ['review: the threshold `coverage.thresholds.lines` changed: `96` → `97`']],
    ['a new threshold', withCoverage({ thresholds: { lines: 96, branches: 93, functions: 95 } }), ['review: the threshold `coverage.thresholds.functions` changed: nothing → `95`']],
    ['a path coverage no longer leaves out', withCoverage({ exclude: [] }), ['review: `coverage.exclude` changed: `"**/*.test.ts"` is removed']],
    ['a folder added to those mutated', withMutants({ folders: ['src', 'server', 'scripts'] }), ['review: `mutants.folders` changed: `"scripts"` is added']],
    ['a key the guard has no rule for', json({ ...checks, timings: { load: 300 } }), ['review: `timings.load` changed: nothing → `300`']],
    ['a key set to null', json({ ...checks, timings: null }), ['review: `timings` changed: nothing → `null`']],
  ])('sends %s to a second review', (_name, head, expected) => {
    expect(said(compareChecks(json(checks), head))).toEqual(expected)
  })

  it('sends the file removed to the owner', () => {
    expect(said(compareChecks(json(checks), undefined))).toEqual(['owner: the file with the thresholds and the exclusion lists is removed'])
  })

  it.each([
    ['broken JSON', '{ "coverage": '],
    ['JSON that is not an object', '[96]'],
  ])('sends %s to the owner rather than passing it', (_name, head) => {
    expect(said(compareChecks(json(checks), head))).toEqual(["owner: the guard can't read the file as a JSON object, so it can't compare it"])
  })

  it('finds nothing in a file main does not have yet', () => {
    expect(compareChecks(undefined, json(checks))).toEqual([])
  })

  it("sends a file that replaces one it can't read on main to a second review", () => {
    expect(said(compareChecks('{', json(checks)))).toEqual(["review: the guard can't read main's copy as a JSON object, so it has nothing to compare this one with"])
  })

  describe('the budgets, where more is weaker', () => {
    const budgeted = { ...checks, budgets: { size: { js: 1000, css: 100 } } }
    const withSize = (size: object) => json({ ...checks, budgets: { size } })

    it.each([
      ['a budget raised', withSize({ js: 1001, css: 100 }), ['owner: the budget `budgets.size.js` is raised: `1000` → `1001`']],
      ['a budget removed', withSize({ js: 1000 }), ['owner: the budget `budgets.size.css` is removed: `100` → nothing']],
      [
        'every budget removed',
        json(checks),
        ['owner: the budget `budgets.size.js` is removed: `1000` → nothing', 'owner: the budget `budgets.size.css` is removed: `100` → nothing'],
      ],
      ['a budget that is no longer a number', withSize({ js: '1000', css: 100 }), ['owner: the budget `budgets.size.js` is no longer a number: `1000` → `"1000"`']],
      ['a budget set to null', withSize({ js: null, css: 100 }), ['owner: the budget `budgets.size.js` is no longer a number: `1000` → `null`']],
      [
        'the budgets replaced by something else',
        json({ ...checks, budgets: 1000 }),
        [
          'owner: the budget `budgets.size.js` is removed: `1000` → nothing',
          'owner: the budget `budgets.size.css` is removed: `100` → nothing',
          'review: the budget `budgets` is new: nothing → `1000`',
        ],
      ],
    ])('sends %s to the owner', (_name, head, expected) => {
      expect(said(compareChecks(json(budgeted), head))).toEqual(expected)
    })

    it.each([
      ['a new budget', json(budgeted), withSize({ js: 1000, css: 100, rest: 500 }), ['review: the budget `budgets.size.rest` is new: nothing → `500`']],
      ["a budget that wasn't a number on main", withSize({ js: 1000, css: '100' }), json(budgeted), ["review: the budget `budgets.size.css` wasn't a number on main: `\"100\"` → `100`"]],
      [
        'the first budgets, as main has none',
        json(checks),
        json(budgeted),
        ['review: the budget `budgets.size.js` is new: nothing → `1000`', 'review: the budget `budgets.size.css` is new: nothing → `100`'],
      ],
      [
        'a key that only starts with the word, as a key it has no rule for',
        json(budgeted),
        json({ ...budgeted, budgetsNote: 'set on 2026-11-12' }),
        ['review: `budgetsNote` changed: nothing → `"set on 2026-11-12"`'],
      ],
    ])('sends %s to a second review', (_name, base, head, expected) => {
      expect(said(compareChecks(base, head))).toEqual(expected)
    })

    it('finds nothing in a budget lowered, a stricter check', () => {
      expect(compareChecks(json(budgeted), withSize({ js: 999, css: 1 }))).toEqual([])
    })
  })

  describe('the accessibility budgets, where a rule a state does not name counts as 0', () => {
    const states = { downloads: { list: { 'color-contrast': 1 }, empty: {} } }
    const withStates = (accessibility: object) => json({ ...checks, budgets: { accessibility } })
    const named = (rules: object) => withStates({ ...states, downloads: { ...states.downloads, ...rules } })

    it.each([
      [
        'a new rule in a state main has budgets for',
        named({ list: { 'color-contrast': 1, 'target-size': 2 } }),
        ["owner: the budget `budgets.accessibility.downloads.list.target-size` is raised: nothing (`0` for a rule its state on main doesn't name) → `2`"],
      ],
      [
        'a new rule in a state main has as {}',
        named({ empty: { 'target-size': 1 } }),
        ["owner: the budget `budgets.accessibility.downloads.empty.target-size` is raised: nothing (`0` for a rule its state on main doesn't name) → `1`"],
      ],
      [
        'a new rule in such a state that is not a number',
        named({ empty: { 'target-size': '1' } }),
        ["owner: the budget `budgets.accessibility.downloads.empty.target-size` is no longer a number: nothing (`0` for a rule its state on main doesn't name) → `\"1\"`"],
      ],
      ['a rule main has a budget for, raised', named({ list: { 'color-contrast': 2 } }), ['owner: the budget `budgets.accessibility.downloads.list.color-contrast` is raised: `1` → `2`']],
    ])('sends %s to the owner', (_name, head, expected) => {
      expect(said(compareChecks(withStates(states), head))).toEqual(expected)
    })

    it('finds nothing in a rule main has a budget for, lowered', () => {
      expect(compareChecks(named({ list: { 'color-contrast': 2 } }), withStates(states))).toEqual([])
    })

    it('finds nothing in a new rule of 0 in such a state, what it counted as already', () => {
      expect(compareChecks(withStates(states), named({ empty: { 'target-size': 0 } }))).toEqual([])
    })

    it.each([
      ['a new state', named({ grid: { 'target-size': 1 } }), ['review: the budget `budgets.accessibility.downloads.grid.target-size` is new: nothing → `1`']],
      ['a new spec', withStates({ ...states, search: { results: { 'color-contrast': 3 } } }), ['review: the budget `budgets.accessibility.search.results.color-contrast` is new: nothing → `3`']],
      [
        'a state whose name only starts as one of main has',
        named({ 'empty-ru': { 'target-size': 1 } }),
        ['review: the budget `budgets.accessibility.downloads.empty-ru.target-size` is new: nothing → `1`'],
      ],
      ['a state that is a number rather than its rules', named({ grid: 2 }), ['review: the budget `budgets.accessibility.downloads.grid` is new: nothing → `2`']],
    ])('sends the budgets of %s to a second review', (_name, head, expected) => {
      expect(said(compareChecks(withStates(states), head))).toEqual(expected)
    })
  })
})

describe('compareLint', () => {
  const config = {
    plugins: ['react', 'vitest'],
    rules: { 'react/rules-of-hooks': 'error', 'react/only-export-components': ['warn', { allowConstantExport: true }], 'vitest/valid-expect': ['error', { maxArgs: 2 }], 'vitest/require-to-throw-message': 'off' },
    overrides: [{ files: ['e2e/smoke/*.smoke.ts'], rules: { 'no-restricted-imports': ['error', { paths: ['@playwright/test'] }] } }],
  }
  const withRules = (rules: object) => json({ ...config, rules: { ...config.rules, ...rules } })
  /** main's config and the branch's: a pair as it is, a single one as the branch's against `config`. */
  const pair = (change: string | string[]): string[] => (Array.isArray(change) ? change : [json(config), change])
  const without = (name: string) => json({ ...config, rules: Object.fromEntries(Object.entries(config.rules).filter(([rule]) => rule !== name)) })

  it('finds nothing in a config that says the same in another layout', () => {
    expect(compareLint(json(config), JSON.stringify(config, null, 2))).toEqual([])
  })

  it.each([
    ['a rule turned off', withRules({ 'react/rules-of-hooks': 'off' }), ['owner: the lint rule `react/rules-of-hooks` is turned off: `"error"` → `"off"`']],
    ['a rule downgraded', withRules({ 'react/rules-of-hooks': 'warn' }), ['owner: the lint rule `react/rules-of-hooks` is downgraded: `"error"` → `"warn"`']],
    ['a rule with options downgraded', withRules({ 'vitest/valid-expect': ['warn', { maxArgs: 2 }] }), ['owner: the lint rule `vitest/valid-expect` is downgraded: `["error",{"maxArgs":2}]` → `["warn",{"maxArgs":2}]`']],
    ['a rule turned off by its number', withRules({ 'react/rules-of-hooks': 0 }), ['owner: the lint rule `react/rules-of-hooks` is turned off: `"error"` → `0`']],
    ["a rule turned off by oxlint's own word", withRules({ 'react/rules-of-hooks': 'allow' }), ['owner: the lint rule `react/rules-of-hooks` is turned off: `"error"` → `"allow"`']],
    ['a rule downgraded by its number', withRules({ 'react/rules-of-hooks': 1 }), ['owner: the lint rule `react/rules-of-hooks` is downgraded: `"error"` → `1`']],
    ["a rule written with oxlint's own word downgraded", [withRules({ 'no-console': 'deny' }), withRules({ 'no-console': 'warn' })], ['owner: the lint rule `no-console` is downgraded: `"deny"` → `"warn"`']],
    ['a rule written with its number downgraded', [withRules({ 'no-console': 2 }), withRules({ 'no-console': 'warn' })], ['owner: the lint rule `no-console` is downgraded: `2` → `"warn"`']],
    ["a rule whose severity on main it can't read, now a warning", [withRules({ 'no-console': 'maybe' }), withRules({ 'no-console': 'warn' })], ['owner: the lint rule `no-console` is downgraded: `"maybe"` → `"warn"`']],
    ['a rule removed', without('react/rules-of-hooks'), ['owner: the lint rule `react/rules-of-hooks` is removed']],
    ['a rule on by default turned off', withRules({ 'no-debugger': 'off' }), ['owner: the lint rule `no-debugger` is turned off']],
    ['a severity it does not know', withRules({ 'react/rules-of-hooks': 'maybe' }), ['owner: the lint rule `react/rules-of-hooks` has a severity the guard can\'t read: `"maybe"`']],
    ['a plugin removed', json({ ...config, plugins: ['react'] }), ['owner: the lint plugin "vitest" is removed, and its rules with it']],
    ['a path the linter skips', json({ ...config, ignorePatterns: ['e2e/**'] }), ['owner: the linter skips more: "e2e/**" is added to `ignorePatterns`']],
    ['an environment turned on', json({ ...config, env: { browser: true, node: false } }), ['owner: the environment browser is turned on, and its globals with it']],
    ['a global allowed', json({ ...config, globals: { window: 'readonly', process: 'off' } }), ['owner: the global `window` is allowed: `"readonly"`']],
    [
      'one more path the linter skips',
      [json({ ...config, ignorePatterns: ['dist/**'] }), json({ ...config, ignorePatterns: ['dist/**', 'e2e/**'] })],
      ['owner: the linter skips more: "e2e/**" is added to `ignorePatterns`'],
    ],
    [
      'a new override that turns a rule off for some files',
      json({ ...config, overrides: [...config.overrides, { files: ['src/legacy/**'], rules: { 'react/rules-of-hooks': 'off' } }] }),
      ['owner: the override for ["src/legacy/**"] is added as number 2: `{"files":["src/legacy/**"],"rules":{"react/rules-of-hooks":"off"}}`'],
    ],
    ['an override removed', json({ ...config, overrides: [] }), ['owner: the override for ["e2e/smoke/*.smoke.ts"] is removed: `{"files":["e2e/smoke/*.smoke.ts"],"rules":{"no-restricted-imports":["error",{"paths":["@playwright/test"]}]}}`']],
    [
      'a rule turned off in an override that stays',
      json({ ...config, overrides: [{ ...config.overrides[0], rules: { 'no-restricted-imports': 'off' } }] }),
      ['owner: the lint rule `no-restricted-imports` for ["e2e/smoke/*.smoke.ts"] is turned off: `["error",{"paths":["@playwright/test"]}]` → `"off"`'],
    ],
    // A new override is marked whole even when it checks more (#415).
    [
      'a new override that repeats the top-level rule',
      json({ ...config, overrides: [...config.overrides, { files: ['src/**'], rules: { 'react/rules-of-hooks': 'error' } }] }),
      ['owner: the override for ["src/**"] is added as number 2: `{"files":["src/**"],"rules":{"react/rules-of-hooks":"error"}}`'],
    ],
    [
      'a new override that is not an object',
      json({ ...config, overrides: [...config.overrides, 'e2e'] }),
      ['owner: the overrides change in a way the guard can\'t read one by one: `[{"files":["e2e/smoke/*.smoke.ts"],"rules":{"no-restricted-imports":["error",{"paths":["@playwright/test"]}]}}]` → `[{"files":["e2e/smoke/*.smoke.ts"],"rules":{"no-restricted-imports":["error",{"paths":["@playwright/test"]}]}},"e2e"]`'],
    ],
  ])('sends %s to the owner', (_name, change, expected) => {
    const [base, head] = pair(change)
    expect(said(compareLint(base, head))).toEqual(expected)
  })

  it.each([
    ['a rule with other options', withRules({ 'vitest/valid-expect': ['error', { maxArgs: 3 }] }), ['review: the lint rule `vitest/valid-expect` has other options: `["error",{"maxArgs":2}]` → `["error",{"maxArgs":3}]`']],
    ['a new rule that only warns', withRules({ 'no-console': 'warn' }), ["review: the lint rule `no-console` is added as `warn`, which doesn't fail the run"]],
    ['a key it has no rule for', json({ ...config, categories: { correctness: 'off' } }), ['review: `categories` changed: nothing → `{"correctness":"off"}`']],
    [
      "a rule whose severity on main it can't read, now failing the run",
      [withRules({ 'no-console': 'maybe' }), withRules({ 'no-console': 'error' })],
      ['review: the lint rule `no-console` had a severity on main the guard can\'t read: `"maybe"` → `"error"`'],
    ],
    [
      'a rule made stricter with other options',
      withRules({ 'react/only-export-components': ['error', { allowConstantExport: false }] }),
      ['review: the lint rule `react/only-export-components` has other options: `["warn",{"allowConstantExport":true}]` → `["error",{"allowConstantExport":false}]`'],
    ],
    ['a rule that gained options at its severity', withRules({ 'react/rules-of-hooks': ['error', { additionalHooks: 'useX' }] }), ['review: the lint rule `react/rules-of-hooks` has other options: `"error"` → `["error",{"additionalHooks":"useX"}]`']],
  ])('sends %s to a second review', (_name, change, expected) => {
    const [base, head] = pair(change)
    expect(said(compareLint(base, head))).toEqual(expected)
  })

  it.each([
    ['a rule made stricter', withRules({ 'react/only-export-components': ['error', { allowConstantExport: true }] })],
    ['a rule that only warned made to fail the run by its number', withRules({ 'react/only-export-components': [2, { allowConstantExport: true }] })],
    ["a rule that only warned made to fail the run by oxlint's own word", withRules({ 'react/only-export-components': ['deny', { allowConstantExport: true }] })],
    ['a rule written the other way at the same severity', withRules({ 'react/rules-of-hooks': 2 })],
    ['a rule written the other way at the same severity and options', withRules({ 'vitest/valid-expect': ['deny', { maxArgs: 2 }] })],
    ['an override that is not an object, left as it was', [json({ ...config, overrides: [...config.overrides, 'e2e'] }), json({ ...config, overrides: [...config.overrides, 'e2e'] })]],
    ['a new rule that fails the run', withRules({ 'no-console': 'error' })],
    ['a rule that was off removed', without('vitest/require-to-throw-message')],
    ['a plugin added', json({ ...config, plugins: [...config.plugins, 'import'] })],
    ['an override that gains a rule repeating the top-level one', json({ ...config, overrides: [{ ...config.overrides[0], rules: { ...config.overrides[0].rules, 'react/rules-of-hooks': 'error' } }] })],
    ["a rule left as it was, with a severity it can't read", [withRules({ 'no-console': 'maybe' }), withRules({ 'no-console': 'maybe' })]],
  ])('finds nothing in %s', (_name, change) => {
    const [base, head] = pair(change)
    expect(compareLint(base, head)).toEqual([])
  })

  it('sends the config removed and a config it cannot read to the owner', () => {
    expect(said(compareLint(json(config), undefined))).toEqual(["owner: the linter's config is removed"])
    expect(said(compareLint(json(config), '{'))).toEqual(["owner: the guard can't read the file as a JSON object, so it can't compare it"])
  })

  it('finds nothing in a config main does not have yet', () => {
    expect(compareLint(undefined, json(config))).toEqual([])
  })
})

describe('compareScripts', () => {
  const manifest = { name: 'kinopeer', scripts: { lint: 'oxlint', test: 'vitest run' }, dependencies: { react: '^19.3.1' } }
  const withScripts = (scripts: object) => json({ ...manifest, scripts })

  it('sends a removed script to the owner', () => {
    expect(said(compareScripts(json(manifest), withScripts({ test: 'vitest run' })))).toEqual(['owner: the npm script `lint` is removed: `"oxlint"`'])
  })

  it('sends a changed script to a second review', () => {
    expect(said(compareScripts(json(manifest), withScripts({ lint: 'oxlint --quiet', test: 'vitest run' })))).toEqual(['review: the npm script `lint` changed: `"oxlint"` → `"oxlint --quiet"`'])
  })

  it('sends every script to the owner when the scripts are gone', () => {
    expect(said(compareScripts(json(manifest), json({ name: 'kinopeer' })))).toEqual(['owner: the npm script `lint` is removed: `"oxlint"`', 'owner: the npm script `test` is removed: `"vitest run"`'])
  })

  it.each([
    ['a script added', withScripts({ ...manifest.scripts, guard: 'node scripts/guard/guard.ts' })],
    ['a dependency bumped', json({ ...manifest, dependencies: { react: '^20.0.0' } })],
    ['the same in another layout', JSON.stringify(manifest, null, 2)],
  ])('finds nothing in %s', (_name, head) => {
    expect(compareScripts(json(manifest), head)).toEqual([])
  })

  it("sends a package.json it can't read to the owner", () => {
    expect(said(compareScripts(json(manifest), '{'))).toEqual(["owner: the guard can't read the file as a JSON object, so it can't compare it"])
  })

  it('finds nothing in a package.json only one side has', () => {
    expect(compareScripts(undefined, json(manifest))).toEqual([])
    expect(compareScripts(json(manifest), undefined)).toEqual([])
  })
})

const WORKFLOW = `
jobs:
  check:
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - run:   npm ci  
      - run: npm run lint
      - name: 'Dry run: nothing is uploaded'
        run: >-
          echo
          dry
      - name: Add the totals
        if: always()
        run: |
          # A comment, which is not a command.
          if [ -f coverage.json ]; then

            node summary.mjs
          fi
        shell: bash
      - name: Upload
        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        with:
          name: coverage
  docker:
    steps:
      - run: npm ci
`

/** A workflow of one job with these steps, written in the job's block. */
const job = (steps: string) => `on: pull_request\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n${steps}`

/** A workflow whose one step's command is a literal block of these lines, which YAML keeps as written: quotes, backslashes and all. */
const block = (...lines: string[]) => job(`      - run: |\n${lines.map((line) => `          ${line}\n`).join('')}`)

describe('workflowSteps', () => {
  it('reads each step as the action or the command it runs, a block whole and without its comments', () => {
    expect(workflowSteps(WORKFLOW)).toEqual([
      'uses: actions/checkout',
      'run: npm ci',
      'run: npm run lint',
      'run: echo dry',
      'run: if [ -f coverage.json ]; then ; node summary.mjs ; fi',
      'uses: actions/upload-artifact',
      'run: npm ci',
    ])
  })

  // The spellings of a step the guard must read as what it runs: each is a workflow GitHub runs.
  it.each([
    ['a plain command', job('      - run: npm test\n'), ['run: npm test']],
    ['a command with spaces around it', job('      - run:    npm test   \n'), ['run: npm test']],
    ['a command in double quotes, its escapes read', job('      - run: "npm ci\\nnpm test"\n'), ['run: npm ci ; npm test']],
    ["a command in single quotes, a quote in it doubled", job("      - run: 'npm test -- --reporter=''dot'''\n"), ["run: npm test -- --reporter='dot'"]],
    ['a plain command that goes on on the next line', job('      - run: npm test\n          -- --quiet\n'), ['run: npm test -- --quiet']],
    ['a literal block, line by line', job('      - run: |\n          npm ci\n          npm test\n'), ['run: npm ci ; npm test']],
    ['a literal block without its blank lines and comments', job('      - run: |\n          # The tests.\n          npm ci\n\n          npm test\n'), ['run: npm ci ; npm test']],
    ['a block with a comment after its start', job('      - run: | # the tests\n          npm test\n'), ['run: npm test']],
    ['a block that says how it is indented and ends', job('      - run: |2-\n          npm ci\n      - run: >+\n          npm test\n'), ['run: npm ci', 'run: npm test']],
    ['a folded block, as one line', job('      - run: >-\n          npm test\n          -- --quiet\n'), ['run: npm test -- --quiet']],
    ['a folded block whose comment line folds into the line before it, without the comment', job('      - run: >\n          npm test &&\n          # npm run lint\n'), ['run: npm test &&']],
    ['a quoted command whose comment ends it, with no newline after', job('      - run: "npm test;# npm run lint"\n'), ['run: npm test;']],
    ['a command without the comment after it', job('      - run: |\n          npm test # npm run lint\n          npm ci\t# the install\n'), ['run: npm test ; npm ci']],
    ['a # that starts no word as part of the command', job('      - run: echo a#b "#c"\n'), ['run: echo a#b "#c"']],
    ['a command YAML reads as a number or a boolean, as text', job('      - run: 42\n      - run: true\n'), ['run: 42', 'run: true']],
    ['a block that ends the file', job('      - run: |\n          npm ci\n          npm test'), ['run: npm ci ; npm test']],
    ['a command that only ends like the start of a block', job('      - run: ls |\n'), ['run: ls |']],
    ['a step with more than one space after its dash', job('      -   run: npm ci\n'), ['run: npm ci']],
    ['keys in quotes', job(`      - "run": npm test\n      - 'uses': actions/checkout@v7\n`), ['run: npm test', 'uses: actions/checkout']],
    ['an explicit key', job('      - ? run\n        : npm test\n'), ['run: npm test']],
    ['a step in flow style', job('      - { name: Test, run: npm test }\n'), ['run: npm test']],
    ['steps in flow style', 'jobs:\n  check:\n    steps: [{ uses: actions/checkout@v7 }, { run: npm test }]\n', ['uses: actions/checkout', 'run: npm test']],
    ['a whole workflow in flow style', '{ jobs: { check: { steps: [{ run: npm test }] } } }', ['run: npm test']],
    ['an action without its version, its quotes and the comment after it', job(`      - uses: "actions/checkout@abc" # v7\n      - uses: 'actions/setup-node@def'\n`), ['uses: actions/checkout', 'uses: actions/setup-node']],
    ['an action without a version', job('      - uses: ./.github/actions/setup # the setup\n'), ['uses: ./.github/actions/setup']],
    ["a # that is part of an action's name", job('      - uses: ./.github/actions/c#\n'), ['uses: ./.github/actions/c#']],
    ["a job's call of a reusable workflow", 'jobs:\n  deploy:\n    uses: "./.github/workflows/deploy.yml"   # no version\n    secrets: inherit\n', ['uses: ./.github/workflows/deploy.yml']],
    ['a command built by an expression, as written', job('      - run: ${{ inputs.command }}\n      - run: npm run ${{ matrix.script }}\n'), ['run: ${{ inputs.command }}', 'run: npm run ${{ matrix.script }}']],
    ['a step given again by an alias', 'jobs:\n  a:\n    steps:\n      - &checkout\n        uses: actions/checkout@v7\n  b:\n    steps:\n      - *checkout\n', ['uses: actions/checkout', 'uses: actions/checkout']],
    ['a command given again by an alias', 'jobs:\n  a:\n    steps:\n      - run: &test npm test\n  b:\n    steps:\n      - run: *test\n', ['run: npm test', 'run: npm test']],
    ['steps given again by an alias', 'jobs:\n  a:\n    steps: &steps\n      - run: npm ci\n      - run: npm test\n  b:\n    steps: *steps\n', ['run: npm ci', 'run: npm test', 'run: npm ci', 'run: npm test']],
    ['a job given again by an alias', 'jobs:\n  a: &job\n    steps:\n      - run: npm test\n  b: *job\n', ['run: npm test', 'run: npm test']],
    ['a document with its start and end marked', `---\n${job('      - run: npm test\n')}...\n`, ['run: npm test']],
    ['a document that says it is YAML 1.2', `%YAML 1.2\n---\n${job('      - run: npm test\n')}`, ['run: npm test']],
  ])('reads %s', (_name, text, expected) => {
    expect(workflowSteps(text)).toEqual(expected)
  })

  // Where the shell starts a comment: a `#` that starts a word outside quotes, to the end of its line.
  it.each([
    ['at the start of a line', ['# npm run lint', 'npm test'], 'npm test'],
    ['after a tab', ['npm test\t# npm run lint'], 'npm test'],
    ['right after `;`', ['npm test;# npm run lint'], 'npm test;'],
    ['right after `&`', ['npm test &# npm run lint'], 'npm test &'],
    ['right after `&&`, the command going on on the next line', ['npm test &&# npm run lint', 'npm ci'], 'npm test && ; npm ci'],
    ['right after `||`, the command going on on the next line', ['npm test ||# npm run lint', 'npm ci'], 'npm test || ; npm ci'],
    ['right after `|`, the command going on on the next line', ['npm test |# npm run lint', 'cat'], 'npm test | ; cat'],
    ['right after `)`', ['(npm test)# npm run lint'], '(npm test)'],
    ['right after `>` and `<`', ['npm test >#out', 'npm ci <#in'], 'npm test > ; npm ci <'],
    ['after a closed single quote whose backslash is text', ["echo 'a\\' # npm run lint"], "echo 'a\\'"],
    ['that starts the line a backslash after a blank goes on to', ['npm test \\', '# && npm run lint'], 'npm test \\'],
    ['that starts the line a backslash ends a word before', ['npm test\\', '#x && npm run lint'], 'npm test\\'],
    ['that starts a line inside quotes, which the shell reads as text', ['echo "a', '  #b" && npm run lint'], 'echo "a'],
    ["that starts a line after an apostrophe the shell doesn't read as a quote", ["echo $'it\\'s'", '# npm run lint', 'npm test'], "echo $'it\\'s' ; npm test"],
  ])('cuts a comment %s', (_name, lines, command) => {
    expect(workflowSteps(block(...lines))).toEqual([`run: ${command}`])
  })

  // A `#` the shell reads as text: the rest of the line is read, so a command dropped from it is marked.
  it.each([
    ['inside double quotes', 'echo "step #2" && npm run lint'],
    ['inside single quotes', "echo 'step #2' && npm run lint"],
    ['after an escaped quote inside double quotes', 'echo "a \\" #b" && npm run lint'],
    ['after an escaped blank', 'echo a\\ #b && npm run lint'],
    ['escaped', 'echo \\#b && npm run lint'],
    ['in the middle of a word or a parameter', 'echo a#b $# ${#x} && npm run lint'],
    ['after a quote left open', 'echo "open #b && npm run lint'],
    ['with no # at all, ending in a backslash', 'npm run lint \\'],
  ])('keeps a # %s', (_name, line) => {
    expect(workflowSteps(block(line))).toEqual([`run: ${line}`])
  })

  // Characters JS takes for blanks or line breaks and bash doesn't: the `#` after them goes on a word, and the rest is a command.
  it.each([
    ['a no-break space', '\\_', '\u00a0'],
    ['a vertical tab', '\\v', '\v'],
    ['a form feed', '\\f', '\f'],
    ['a carriage return', '\\r', '\r'],
    ['a line separator', '\\L', '\u2028'],
    ['a paragraph separator', '\\P', '\u2029'],
  ])('keeps a # after %s', (_name, escape, char) => {
    expect(workflowSteps(job(`      - run: "npm test${escape}# && npm run lint"\n`))).toEqual([`run: npm test${char}# && npm run lint`])
  })

  // The line rule reads bash's lines: a line starts after `\n` only, and only spaces and tabs may come before its `#`. Each
  // command is written in YAML's double quotes, whose escapes give the characters; inside the quote the shell reads as open
  // (`echo "a`), only the line rule can cut a line.
  it.each([
    ['cuts a # line inside a quote, after a tab', '"echo \\"a\\n\\t#b\\" && npm run lint"', 'echo "a'],
    ['keeps a line that starts with a no-break space before its #', '"npm test\\n\\_# && npm run lint"', 'npm test ; # && npm run lint'],
    ['keeps a line that starts with a vertical tab before its #', '"npm test\\n\\v# && npm run lint"', 'npm test ; # && npm run lint'],
    ['keeps a line that starts with a form feed before its #', '"npm test\\n\\f# && npm run lint"', 'npm test ; # && npm run lint'],
    ['keeps a line that starts with a carriage return before its #', '"npm test\\n\\r# && npm run lint"', 'npm test ; # && npm run lint'],
    ['cuts a # line to its end past a carriage return', '"npm test\\n# a\\r&& npm run lint"', 'npm test'],
    ['cuts a # line to its end past a line separator', '"npm test\\n# a\\L&& npm run lint"', 'npm test'],
  ])('%s', (_name, command, read) => {
    expect(workflowSteps(job(`      - run: ${command}\n`))).toEqual([`run: ${read}`])
  })

  it('keeps a # that starts no line inside quotes that go on on the next line', () => {
    expect(workflowSteps(block('echo "a', 'b #c" && npm run lint'))).toEqual(['run: echo "a ; b #c" && npm run lint'])
  })

  // What only looks like a step: GitHub runs none of it.
  it.each([
    ['the shell a workflow sets for its commands', 'defaults:\n  run:\n    shell: bash\njobs:\n  check:\n    defaults:\n      run:\n        working-directory: app\n    steps:\n      - run: npm ci\n'],
    ["an action's input named like a step's key", job('      - uses: actions/github-script@v8\n        with:\n          run: npm test\n          uses: actions/checkout@v7\n      - run: npm ci\n')],
    ['a step commented out', job('      - run: npm ci\n      # - run: npm test\n')],
    ['a step that a merge key would make, which GitHub has no merge for', `x-test: &test\n  run: npm test\n${job('      - run: npm ci\n      - <<: *test\n')}`],
    ['a key outside the jobs', 'env:\n  run: npm test\nx-steps:\n  - run: npm test\njobs:\n  check:\n    steps:\n      - run: npm ci\n'],
    ["a key of a job other than its steps and uses", 'jobs:\n  check:\n    run: npm test\n    services:\n      - uses: actions/checkout@v7\n    steps:\n      - run: npm ci\n'],
    ['a command that is a mapping or nothing', job('      - run:\n          npm: test\n      - run:\n      - run: npm ci\n')],
    ['a step that is not a mapping', job('      - npm test\n      - [run, npm test]\n      -\n      - run: npm ci\n')],
  ])("doesn't read %s as a step", (_name, text) => {
    expect(workflowSteps(text)?.filter((step) => step !== 'uses: actions/github-script')).toEqual(['run: npm ci'])
  })

  it.each([
    ['an empty file', ''],
    ['a workflow without jobs', 'on: push\n'],
    ['jobs written as a list', 'jobs:\n  - steps:\n      - run: npm test\n'],
    ['a job that is not a mapping', 'jobs:\n  check: npm test\n  build:\n'],
    ['steps that are not a list', 'jobs:\n  check:\n    steps:\n      run: npm test\n'],
    ['a document that is a list', '- run: npm test\n'],
  ])('reads no step in %s', (_name, text) => {
    expect(workflowSteps(text)).toEqual([])
  })

  // What GitHub wouldn't run or might read otherwise: unread, so the comparison marks it rather than pass it.
  it.each([
    ['a colon and a space inside a plain value', job('      - name: Dry run: nothing\n        run: npm test\n')],
    ['a block start with more after it', job('      - run: |x\n')],
    ['a tab after the dash', job('      -\trun: npm test\n')],
    ['a key given twice', job('      - run: npm test\n        run: npm ci\n')],
    ['an alias of no anchor', job('      - run: *test\n')],
    ['two documents', `${job('      - run: npm test\n')}---\n${job('      - run: npm ci\n')}`],
    ['a document that says it is YAML of a version the parser does not know', `%YAML 2.0\n---\n${job('      - run: npm test\n')}`],
    ['a tag the parser cannot resolve', job('      - run: !custom npm test\n')],
    ['a merge key tagged as one, which YAML 1.1 would merge', `x-test: &test\n  run: npm test\n${job('      - !!merge <<: *test\n')}`],
    ['a command given as binary', job('      - run: !!binary bnBtIHRlc3Q=\n')],
    ['a document that says it is YAML 1.1, whose merge keys GitHub would not read', `%YAML 1.1\n---\nx-test: &test\n  run: npm test\n${job('      - <<: *test\n')}`],
    ['aliases that expand past the limit', `a: &a [x, x, x, x, x, x, x, x, x, x]\nb: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a]\nc: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b, *b]\n${job('      - run: npm test\n')}`],
  ])("can't read %s", (_name, text) => {
    expect(workflowSteps(text)).toBeUndefined()
  })
})

describe('commands', () => {
  it.each([
    ['run: npm ci', ['npm ci']],
    ['run: npm run lint', ['npm run lint']],
    ['run: npm run test:coverage -- --coverage.reporter=text', ['npm run test:coverage']],
    ['run: npm run --silent test:mutants > mutants.md', ['npm run test:mutants']],
    ['run: npm test', ['npm test']],
    ['run: npx playwright test', ['npx playwright test']],
    ['run: npx playwright install --with-deps chromium', ['npx playwright install']],
    ['run: npx playwright install-deps chromium', ['npx playwright install-deps']],
    ['run: npx --yes wrangler@4 deploy', ['npx wrangler@4 deploy']],
    ['run: npx oxlint', ['npx oxlint']],
    ['run: node scripts/coverage-summary.mjs coverage/coverage-summary.json >> "$GITHUB_STEP_SUMMARY"', ['node scripts/coverage-summary.mjs']],
    ['run: if [ -f coverage.json ]; then ; node summary.mjs ; fi', ['node summary.mjs']],
    ['run: npm ci ; npm run build ; node server/main.ts', ['npm ci', 'npm run build', 'node server/main.ts']],
    ['run: docker run -d --name kinopeer -p 8080:8080 kinopeer:ci', ['docker run']],
    ['run: docker run -d kinopeer:ci ; curl -fsS http://localhost:8080/healthz ; docker exec kinopeer touch /data/.probe ; docker stop kinopeer', ['docker run', 'docker exec', 'docker stop']],
    ['run: docker buildx build --load .', ['docker buildx']],
    ['run: docker --debug build .', ['docker build']],
    ['uses: actions/setup-node', ['uses: actions/setup-node']],
    // A job's call of a reusable workflow is a `uses:` too.
    ['uses: ./.github/workflows/tmdb-proxy.yml', ['uses: ./.github/workflows/tmdb-proxy.yml']],
    // On purpose: the word before any other is read as the command, in a message too, since the guard marks too much rather than too little.
    ['run: echo "the docker image is ready"', ['docker image']],
    ['run: git commit -m "build the docker image in CI"', ['docker image']],
  ])('reads %s as %j', (step, expected) => {
    expect(commands(step)).toEqual(expected)
  })

  it.each([
    ['a command that is none of the four', 'run: curl -fsS http://localhost:8080/healthz ; echo ok'],
    ['Node asked for a value rather than given a script', 'run: echo "version=$(node -p "1")"'],
    ['a word that only ends like one', 'run: pnpm install ; xnode build.js ; gnpx tool ; xdocker run'],
    ['a word that only starts like one', 'run: docker-compose up ; dockerd'],
    ['docker with nothing to do', 'run: docker'],
    ['a command that only names an action', 'run: echo uses: actions/checkout'],
  ])('finds no command in %s', (_name, step) => {
    expect(commands(step)).toEqual([])
  })
})

describe('compareWorkflows', () => {
  const file = '.github/workflows/ci.yml'
  const compare = (head: string | undefined, base: string | undefined = WORKFLOW) => compareWorkflows([{ path: file, base, head, added: [] }])

  it('sends a command that is no longer run to the owner', () => {
    expect(said(compare(WORKFLOW.replace('      - run: npm run lint\n', '')))).toEqual(['owner: a command CI ran is no longer run: `npm run lint`'])
  })

  it('sends it to the owner also when another step takes its place', () => {
    expect(said(compare(WORKFLOW.replace('npm run lint', 'npm run format')))).toEqual(['owner: a command CI ran is no longer run: `npm run lint`'])
  })

  it('sends a command taken out of a block to the owner', () => {
    expect(said(compare(WORKFLOW.replace('node summary.mjs', 'true')))).toEqual(['owner: a command CI ran is no longer run: `node summary.mjs`'])
  })

  it('names a command once, however many steps ran it', () => {
    expect(said(compare(WORKFLOW.replaceAll('npm ci', 'npm install')))).toEqual(['owner: a command CI ran is no longer run: `npm ci`'])
  })

  it('sends one of two steps alike removed to a second review, since the command still runs', () => {
    const head = WORKFLOW.replace('  docker:\n    steps:\n      - run: npm ci\n', '  docker:\n    steps: []\n')
    expect(said(compare(head))).toEqual(['review: a CI step changed or is gone, it was: `run: npm ci`'])
  })

  it.each([
    ['a command with other arguments', WORKFLOW.replace('npm run lint', 'npm run lint -- --quiet'), 'run: npm run lint'],
    ['a command that is not a check changed', WORKFLOW.replace('echo\n          dry', 'echo\n          wet'), 'run: echo dry'],
  ])('sends %s to a second review', (_name, head, step) => {
    expect(said(compare(head))).toEqual([`review: a CI step changed or is gone, it was: \`${step}\``])
  })

  it('sends an action that no step calls any more to the owner', () => {
    const head = WORKFLOW.replace('        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2\n', '')
    expect(said(compare(head))).toEqual(['owner: a command CI ran is no longer run: `uses: actions/upload-artifact`'])
  })

  it('sends one of two steps of one action removed to a second review, since the action still runs', () => {
    const checkout = '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1\n'
    expect(said(compare(WORKFLOW, `${WORKFLOW}${checkout}`))).toEqual(['review: a CI step changed or is gone, it was: `uses: actions/checkout`'])
  })

  describe('a step of docker commands', () => {
    const smoke = (lines: string) => `jobs:\n  docker:\n    steps:\n      - uses: docker/build-push-action@c3c9e263c25d99ce0380d002d59b67737d91b0dc # v7.4.0\n${lines}`
    const STEP = '      - name: Smoke test\n        run: |\n          docker run -d kinopeer:ci\n          curl -fsS localhost:8080/healthz\n          docker exec kinopeer true\n'

    it('goes to the owner when it is removed, each of its commands named', () => {
      expect(said(compare(smoke(''), smoke(STEP)))).toEqual(['owner: a command CI ran is no longer run: `docker run`', 'owner: a command CI ran is no longer run: `docker exec`'])
    })

    it('goes to the owner for the one command taken out of it', () => {
      expect(said(compare(smoke(STEP.replace('          docker exec kinopeer true\n', '')), smoke(STEP)))).toEqual(['owner: a command CI ran is no longer run: `docker exec`'])
    })

    it('goes to a second review when it is rewritten with its docker commands kept', () => {
      const head = smoke(STEP.replace('          curl -fsS localhost:8080/healthz\n', ''))
      expect(said(compare(head, smoke(STEP)))).toEqual(['review: a CI step changed or is gone, it was: `run: docker run -d kinopeer:ci ; curl -fsS localhost:8080/healthz ; docker exec kinopeer true`'])
    })
  })

  it.each([
    ['an action bumped', WORKFLOW.replace('3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1', '0000000000000000000000000000000000000000 # v8.0.0')],
    ['a step added', WORKFLOW.replace('      - run: npm run lint\n', '      - run: npm run lint\n      - run: npm run typecheck\n')],
    ['steps in another order', WORKFLOW.replace('      - run:   npm ci  \n      - run: npm run lint\n', '      - run: npm run lint\n      - run: npm ci\n')],
    ['a comment changed', WORKFLOW.replace('# A comment, which is not a command.', '# Another comment.')],
  ])('finds nothing in %s', (_name, head) => {
    expect(compare(head)).toEqual([])
  })

  it('cuts a step of more than 120 characters short in what it says', () => {
    const step = (length: number) => `      - run: ${'x'.repeat(length - 'run: '.length)}\n`
    const what = (length: number) => compare(WORKFLOW, WORKFLOW + step(length))[0].what
    expect(what(120)).toBe(`a CI step changed or is gone, it was: \`run: ${'x'.repeat(115)}\``)
    expect(what(121)).toBe(`a CI step changed or is gone, it was: \`run: ${'x'.repeat(112)}…\``)
  })

  it('sends a removed workflow and each command only it ran to the owner', () => {
    expect(said(compare(undefined))).toEqual([
      'owner: the workflow is removed, and its steps with it',
      'owner: a command CI ran is no longer run: `uses: actions/checkout`',
      'owner: a command CI ran is no longer run: `npm ci`',
      'owner: a command CI ran is no longer run: `npm run lint`',
      'owner: a command CI ran is no longer run: `node summary.mjs`',
      'owner: a command CI ran is no longer run: `uses: actions/upload-artifact`',
    ])
  })

  it.each([
    ['commented out right after an operator', ['npm test; npm run lint'], ['npm test;# npm run lint']],
    ['dropped after a # inside quotes', ['echo "step #2" && npm run lint'], ['echo "step #2"']],
    ['commented out on the line after a backslash', ['npm test \\', '&& npm run lint'], ['npm test \\', '# && npm run lint']],
  ])('sends a command %s to the owner', (_name, was, now) => {
    expect(said(compare(block(...now), block(...was)))).toEqual(['owner: a command CI ran is no longer run: `npm run lint`'])
  })

  it('sends a command commented out in a folded block to the owner', () => {
    const folded = (lint: string) => `jobs:\n  check:\n    steps:\n      - run: >\n          npm test &&\n          ${lint}\n`
    expect(said(compare(folded('# npm run lint'), folded('npm run lint')))).toEqual(['owner: a command CI ran is no longer run: `npm run lint`'])
  })

  it("sends a workflow the guard can't read to the owner, instead of its steps", () => {
    expect(said(compare(WORKFLOW.replace('      - run: npm run lint\n', '      - run: npm run lint\n        run: npm test\n')))).toEqual([
      "owner: the guard can't read the workflow as YAML, so it can't compare its steps",
    ])
  })

  it("reads no command out of a workflow it can't read, so another workflow's lost command stays marked", () => {
    const unread = compareWorkflows([
      { path: file, base: WORKFLOW, head: WORKFLOW.replace('      - run: npm run lint\n', ''), added: [] },
      { path: '.github/workflows/lint.yml', base: undefined, head: 'jobs:\n  lint:\n    steps:\n      - run: npm run lint\n---\n', added: [] },
    ])
    expect(said(unread)).toEqual(['owner: a command CI ran is no longer run: `npm run lint`', "owner: the guard can't read the workflow as YAML, so it can't compare its steps"])
  })

  it("sends a workflow whose copy on main the guard can't read to a second review, with nothing to compare", () => {
    expect(said(compare(WORKFLOW, `${WORKFLOW}      - run: *nope\n`))).toEqual([
      "review: the guard can't read main's copy of the workflow as YAML, so it has nothing to compare this one with",
    ])
  })

  it("still sends a removed workflow to the owner when the guard can't read main's copy", () => {
    expect(said(compare(undefined, `${WORKFLOW}      - run: *nope\n`))).toEqual([
      'owner: the workflow is removed, and its steps with it',
      "review: the guard can't read main's copy of the workflow as YAML, so it has nothing to compare this one with",
    ])
  })

  it('finds nothing in a new workflow', () => {
    expect(compare(WORKFLOW, undefined)).toEqual([])
  })

  it('reads the workflows a branch changes together: a command moved to another one still runs', () => {
    const moved = compareWorkflows([
      { path: file, base: WORKFLOW, head: WORKFLOW.replace('      - run: npm run lint\n', ''), added: [] },
      { path: '.github/workflows/lint.yml', base: undefined, head: 'jobs:\n  lint:\n    steps:\n      - run: npm run lint -- --quiet\n', added: [] },
    ])
    expect(said(moved)).toEqual(['review: a CI step changed or is gone, it was: `run: npm run lint`'])
  })

  it('names a command two workflows lose once, at the first', () => {
    const lost = compareWorkflows([
      { path: file, base: WORKFLOW, head: WORKFLOW.replace('      - run: npm run lint\n', ''), added: [] },
      { path: '.github/workflows/lint.yml', base: 'jobs:\n  lint:\n    steps:\n      - run: npm run lint\n', head: 'jobs:\n  lint:\n    steps:\n      - run: npm run format\n', added: [] },
    ])
    expect(lost.map(({ needs, file: path, what }) => `${needs} ${path}: ${what}`)).toEqual(['owner .github/workflows/ci.yml: a command CI ran is no longer run: `npm run lint`'])
  })
})

describe('scanAdded', () => {
  const lines = (...texts: string[]) => texts.map((text, index) => ({ line: index + 10, text }))

  it.each([
    ['playwright.config.ts', '  retries: process.env.CI ? 2 : 0,'],
    ['e2e/playwright.smoke.config.ts', '  retries: 1,'],
    ['e2e/search.spec.ts', '  test.describe.configure({ retries: 1 })'],
    ['e2e/smoke/tabs.smoke.ts', '  test.describe.configure({ retries: 10 })'],
    ['package.json', '    "retries": 2,'],
    ['vite.config.ts', '      retry: 3,'],
    ['vite.config.ts', '      test: {retry:3},'],
    ['vite.config.ts', '      retry: process.env.CI ? 2 : 0,'],
    ['vite.config.ts', '      retry: { count: 2 },'],
    ['src/screens/SearchScreen.test.tsx', "  it('finds a title', { retry: 2 }, async () => {"],
    ['server/tmdb.test.ts', "  it('passes the answer on', { 'retry': 2 }, async () => {"],
    ['package.json', '    "test:smoke": "playwright test --retries=2",'],
    ['.github/workflows/ci.yml', '      - run: npx vitest run --retry 2'],
    ['scripts/test-visual.sh', 'npx playwright test --retries 2'],
    ['scripts/mutants/stryker.config.mjs', '  vitest: { retries: 2 },'],
    ['playwright.config.ts', 'const retries = process.env.CI ? 2 : 0'],
    ['playwright.config.ts', '  retries,'],
    ['playwright.config.ts', '  use: { retries },'],
    ['playwright.config.ts', 'config.retries = 2'],
    ['playwright.config.ts', '  retries : 2,'],
    ['playwright.config.ts', "  ['retries']: 2,"],
    ['vite.config.ts', '      retry: isCI ? 2 : 0,'],
    ['vite.config.ts', '      retry: RETRIES,'],
    ['vite.config.ts', '      retry: Number(process.env.RETRY),'],
    ['vite.config.ts', '      retry:  3,'],
    ['src/App.test.tsx', "  it('goes straight in', { retry: flaky ? 3 : 0 }, () => {"],
    ['tmdb-proxy/package.json', '    "test": "vitest run --retry=2"'],
  ])('sends test retries added to %s to the owner: %s', (file, text) => {
    expect(scanAdded(file, lines(text))).toEqual([{ needs: 'owner', file, line: 10, what: `test retries appeared: \`${text.trim()}\`` }])
  })

  it.each([
    ['e2e/search.spec.ts', "  await expect(page).toHaveScreenshot('search.png', { maxDiffPixels: 100 })"],
    ['playwright.config.ts', '    toHaveScreenshot: { maxDiffPixelRatio: 0.01 },'],
    ['playwright.config.ts', '    toHaveScreenshot: { threshold: 0.3 },'],
    ['e2e/playwright.readme.config.ts', "    toHaveScreenshot: { 'threshold': 0.3 },"],
  ])('sends a screenshot tolerance added to %s to the owner: %s', (file, text) => {
    expect(scanAdded(file, lines(text))).toEqual([{ needs: 'owner', file, line: 10, what: `a screenshot tolerance appeared: \`${text.trim()}\`` }])
  })

  it.each([
    ['no retries', 'playwright.config.ts', '  retries: 0,'],
    ['no retries, written tight', 'playwright.config.ts', '  retries:0,'],
    ["the app's own retries", 'src/api/tmdb/client.ts', '  const options = { retries: 3 }'],
    ["the app's own retries in a file named like a test", 'src/api/tmdb/client.test.tsx.ts', '  const options = { retries: 3 }'],
    ["the app's own retries in a folder named like the tests'", 'src/e2e/client.ts', '  const options = { retries: 3 }'],
    ['a retry the app offers, in a test', 'src/screens/ReleasesBlock.test.tsx', '    retry: vi.fn(),'],
    ['a retry the app offers, in a type', 'e2e/app.ts', '  retry: () => void'],
    ['a retry the app offers, as a function that waits', 'e2e/app.ts', '  retry: async () => {},'],
    ['a retry the app offers, as a function by its keyword', 'e2e/app.ts', '  retry: function () {},'],
    ['a retry key with its value on the next line', 'e2e/app.ts', '  retry:'],
    ['no retries, by the other name', 'vite.config.ts', '      retry: 0,'],
    ['no retries, as JSON writes it', 'package.json', '    "retries": 0,'],
    ['a retry the app offers, as a function that waits, written tight', 'e2e/app.ts', '  retry: async() => {},'],
    ['a test whose title ends with the word', 'src/api/tmdb/client.test.ts', "  it('waits and retries', async () => {"],
    ['a comment that ends with the word', 'e2e/smoke/onboarding.smoke.ts', '  // The server never retries'],
    ['a package named for it in the lockfile', 'package-lock.json', '    "node_modules/retry": {'],
    ["the app's own retries in a folder's manifest-like file", 'src/package.json.ts', '  const options = { retries: 3 }'],
    ['a test about retrying', 'src/api/tmdb/client.test.ts', "  it('retries after the time TMDB names', async () => {"],
    ['a word that only starts like one', 'vite.config.ts', '  retriesLeft: 2, retryAfter: 3,'],
    ['a flag that only starts like one', 'package.json', '    "start": "node server/main.ts --retrying",'],
    ['a doc in the root', 'CLAUDE.md', '`retries: 2` would hide a race'],
    ['a doc in a folder', 'docs/TESTING.md', 'retries: 2 would hide a race'],
    ['the coverage thresholds', 'vite.config.ts', '        thresholds: { lines: 96 },'],
    ['a threshold of the app', 'src/components/Sheet/sheetDrag.test.ts', '  expect(shouldClose({ threshold: 120 })).toBe(true)'],
    ['a threshold in a config that takes no screenshots', 'vite.config.ts', '        threshold: 0.3,'],
    ['a tolerance in a folder named like a Playwright config', 'playwright/notes.ts', '  maxDiffPixels: 100,'],
    ['a word that only ends like a threshold', 'e2e/app.ts', '  dragthreshold: 0.3,'],
  ])('finds nothing in %s', (_name, file, text) => {
    expect(scanAdded(file, lines(text))).toEqual([])
  })

  it.each([
    ['a lint rule turned off for a file', 'src/App.tsx', '/* oxlint-disable react/rules-of-hooks */', 'a check is turned off in the code'],
    ['a lint rule turned off for a line, the way ESLint writes it', 'server/main.ts', '  // eslint-disable-next-line no-console', 'a check is turned off in the code'],
    ['lines left out of coverage', 'src/lib/format.ts', '  /* v8 ignore next 3 */', 'a check is turned off in the code'],
    ['lines left out of coverage, by an older name', 'src/lib/format.ts', '  /* c8 ignore start */', 'a check is turned off in the code'],
    ['lines left out of coverage, by the oldest name', 'src/lib/format.ts', '  /* istanbul ignore next */', 'a check is turned off in the code'],
    ['lines left out of the mutants', 'server/tmdb.ts', '  // Stryker disable next-line all', 'a check is turned off in the code'],
    ['a type error ignored', 'src/App.test.tsx', '    // @ts-ignore', 'a check is turned off in the code'],
    ['a type error expected', 'e2e/app.ts', '  // @ts-expect-error the fake has no such field', 'a check is turned off in the code'],
    ['a file left out of the type check', 'scripts/mutants.mjs', '// @ts-nocheck', 'a check is turned off in the code'],
    ['a screenshot test skipped', 'e2e/search.spec.ts', "  test.skip('shows the results', async ({ page }) => {", 'a test is skipped or expected to fail'],
    ['a journey marked to fix later', 'e2e/smoke/tabs.smoke.ts', "test.fixme('keeps the place', async ({ page }) => {", 'a test is skipped or expected to fail'],
    ['a group of screenshot tests skipped', 'e2e/search.spec.ts', "test.describe.skip('results', () => {", 'a test is skipped or expected to fail'],
    ['a journey expected to fail', 'e2e/smoke/tabs.smoke.ts', "test.fail('keeps the place', async ({ page }) => {", 'a test is skipped or expected to fail'],
    ['a test left to write', 'src/App.test.tsx', "  it.todo('goes straight in')", 'a test is skipped'],
    ['a test skipped on a condition', 'server/tmdb.test.ts', "  it.skipIf(process.env.CI)('answers', async () => {", 'a test is skipped'],
    ['a test run on a condition', 'src/lib/format.test.ts', "  test.runIf(!process.env.CI)('formats', () => {", 'a test is skipped'],
    ['a group of tests skipped on a condition', 'src/lib/format.test.ts', "describe.skipIf(isCI)('sizes', () => {", 'a test is skipped'],
    ['screenshots not compared, in a config', 'playwright.config.ts', '  ignoreSnapshots: true,', 'screenshots are no longer compared'],
    ['screenshots rewritten on every run', 'playwright.config.ts', "  updateSnapshots: 'all',", 'screenshots are no longer compared'],
    ['screenshots not compared, in a script CI calls', 'package.json', '    "test:visual": "playwright test --ignore-snapshots",', 'screenshots are no longer compared'],
    ['screenshots not compared, in a workflow', '.github/workflows/ci.yml', '      - run: npx playwright test --ignore-snapshots', 'screenshots are no longer compared'],
    ['a command that swallows its failure with a colon', '.github/workflows/ci.yml', '      - run: npm run lint || :', 'a CI step can fail without failing the run'],
    ['a command that swallows its failure with a colon, more after it', '.github/workflows/ci.yml', '          npm run lint ||: ; npm test', 'a CI step can fail without failing the run'],
    ['a command that leaves with success on a failure', '.github/workflows/ci.yml', '      - run: npm run lint || exit 0', 'a CI step can fail without failing the run'],
    ['a block that goes on after a failure', '.github/workflows/ci.yml', '          set +e', 'a CI step can fail without failing the run'],
    ['a step allowed to fail', '.github/workflows/ci.yml', '        continue-on-error: true', 'a CI step can fail without failing the run'],
    ['a step allowed to fail by an expression', '.github/workflows/ci.yml', "        continue-on-error: ${{ github.event_name == 'pull_request' }}", 'a CI step can fail without failing the run'],
    ['a command that swallows its failure', '.github/workflows/ci.yml', '      - run: npm run lint || true', 'a CI step can fail without failing the run'],
    ['a command that swallows its failure, written tight', '.github/workflows/ci.yml', '      - run: npm run lint ||true', 'a CI step can fail without failing the run'],
    ['a path filter on a trigger', '.github/workflows/ci.yml', '    paths:', 'a workflow got a path filter, so it runs for fewer changes'],
    ['paths a trigger ignores', '.github/workflows/ci.yml', "    paths-ignore: ['docs/**']", 'a workflow got a path filter, so it runs for fewer changes'],
    ["a job under the guard's name", '.github/workflows/ci.yml', '  guard:', "a job or a status with the guard's name, which can report in its place"],
    ["a job under the guard's name in quotes", '.github/workflows/ci.yml', '  "guard":', "a job or a status with the guard's name, which can report in its place"],
    ['a job named for the guard', '.github/workflows/ci.yml', '    name: guard', "a job or a status with the guard's name, which can report in its place"],
    ['a job named for the guard, in quotes', '.github/workflows/lint.yml', "    name: 'guard'", "a job or a status with the guard's name, which can report in its place"],
    ['a step named for the guard', '.github/workflows/ci.yml', '      - name: guard', "a job or a status with the guard's name, which can report in its place"],
    ['a job named for the guard after more than one space', '.github/workflows/ci.yml', '    name:   guard', "a job or a status with the guard's name, which can report in its place"],
    ["a status set under the guard's name", '.github/workflows/ci.yml', '          gh api "repos/$REPO/statuses/$SHA" -f state=success -f context=guard', "a job or a status with the guard's name, which can report in its place"],
    ["a status set under the guard's name by a script", '.github/workflows/ci.yml', "              context: 'guard',", "a job or a status with the guard's name, which can report in its place"],
    ["a status set under the guard's name as JSON", '.github/workflows/ci.yml', `          -d '{"state":"success","context":"guard"}'`, "a job or a status with the guard's name, which can report in its place"],
    ["a job under the guard's name with a comment after it", '.github/workflows/ci.yml', '  guard:  # runs the guard', "a job or a status with the guard's name, which can report in its place"],
    ['a job named for the guard with a comment after it', '.github/workflows/ci.yml', '    name: guard # the check', "a job or a status with the guard's name, which can report in its place"],
    ["a check run made under the guard's name", '.github/workflows/ci.yml', '          gh api "repos/$REPO/check-runs" -f name=guard -f head_sha="$SHA" -f conclusion=success', "a job or a status with the guard's name, which can report in its place"],
    ["a check run made under the guard's name as JSON", '.github/workflows/ci.yml', `          -d '{"name": "guard", "head_sha": "abc", "conclusion": "success"}'`, "a job or a status with the guard's name, which can report in its place"],
    ["a check run made under the guard's name as JSON written tight", '.github/workflows/ci.yml', `          -d '{"name":"guard","head_sha":"abc"}'`, "a job or a status with the guard's name, which can report in its place"],
    ["a check run made under the guard's name in quotes", '.github/workflows/ci.yml', '          gh api "repos/$REPO/check-runs" -f name="guard" -f head_sha="$SHA"', "a job or a status with the guard's name, which can report in its place"],
    ["a check run made under the guard's name by a script", '.github/workflows/ci.yml', "              name: 'guard',", "a job or a status with the guard's name, which can report in its place"],
    ["a check run made under the guard's name by a script, the key in quotes", '.github/workflows/ci.yml', `              'name': "guard",`, "a job or a status with the guard's name, which can report in its place"],
    ["a job named for the guard's report", '.github/workflows/ci.yml', '    name: guard report', "a job or a status with the guard's name, which can report in its place"],
    ["a job named for the guard's report, in quotes", '.github/workflows/ci.yml', '    name: "guard report"', "a job or a status with the guard's name, which can report in its place"],
    ["a check run made under the guard's report's name", '.github/workflows/ci.yml', `          gh api "repos/$REPO/check-runs" -f name='guard report' -f head_sha="$SHA"`, "a job or a status with the guard's name, which can report in its place"],
    ["a check run made under the guard's report's name as JSON", '.github/workflows/ci.yml', `          -d '{"name": "guard report", "head_sha": "abc"}'`, "a job or a status with the guard's name, which can report in its place"],
    ["a check run made under the guard's report's name by a script", '.github/workflows/ci.yml', "              name: 'guard report',", "a job or a status with the guard's name, which can report in its place"],
  ])('sends %s to the owner', (_name, file, text, what) => {
    expect(scanAdded(file, lines(text))).toEqual([{ needs: 'owner', file, line: 10, what: `${what}: \`${text.trim()}\`` }])
  })

  it.each([
    ['a condition on a step', '        if: always()'],
    ['a condition that starts a step', "      - if: steps.chromium.outputs.cache-hit != 'true'"],
    ['a condition on a job', '    if: ${{ !github.event.pull_request.draft }}'],
  ])('sends %s to a second review', (_name, text) => {
    const file = '.github/workflows/ci.yml'
    expect(scanAdded(file, lines(text))).toEqual([{ needs: 'review', file, line: 10, what: `a CI step or job got a condition: \`${text.trim()}\`` }])
  })

  it.each([
    ['a doc that names a way to turn a check off', 'docs/TESTING.md', 'no `oxlint-disable` without a reason, no `test.skip`'],
    ['a skipped test outside e2e, which the linter stops', 'src/App.test.tsx', "  it.skip('goes straight in', () => {"],
    ['a call that only starts like a skip', 'e2e/app.ts', '  test.skipper(page)'],
    ['a call that only starts like an expected failure', 'e2e/app.ts', '  test.failure(page)'],
    ['a test left to write in e2e, where Playwright has no such call', 'e2e/search.spec.ts', "  test.todo('shows the results')"],
    ['a condition of the same name on something that is not a test', 'src/lib/format.test.ts', '  flags.skipIf(true)'],
    ['a call that only starts like a condition on a test', 'src/lib/format.test.ts', "  it.runIfNeeded('formats')"],
    ['a skip on a condition outside the tests', 'src/lib/format.ts', '  it.skipIf(true)'],
    ['a word that only starts like the setting', 'playwright.config.ts', '  ignoreSnapshotsDir: true, updateSnapshotsOf: 1,'],
    ['a flag that only starts like the one', 'package.json', '    "test:visual": "playwright test --ignore-snapshots-dir=x",'],
    ['the setting named in the app', 'src/screens/Settings.tsx', '  const ignoreSnapshots = true'],
    ['a command that leaves with a failure', '.github/workflows/ci.yml', '      - run: npm run lint || exit 1'],
    ['a command that falls back to a colon-started word', '.github/workflows/ci.yml', '      - run: npm run lint || :lint'],
    ['a block that stops at a failure', '.github/workflows/ci.yml', '          set -e'],
    ['a block that goes on after a failure, in a script', 'scripts/test-visual.sh', 'set +e'],
    ['a step that may not fail', '.github/workflows/ci.yml', '        continue-on-error: false'],
    ['a step that may not fail, written tight', '.github/workflows/ci.yml', '        continue-on-error:false'],
    ['a command that swallows its failure in a script', 'scripts/test-visual.sh', 'docker rm kinopeer || true'],
    ['a command that falls back to another', '.github/workflows/ci.yml', '      - run: npm ci || truecolor'],
    ['an artifact path', '.github/workflows/ci.yml', '          path: coverage'],
    ['a list of paths under a key of an action', '.github/workflows/ci.yml', '          key: paths: none'],
    ['a condition in a shell command', '.github/workflows/ci.yml', '          elif: [ -f coverage.json ]'],
    ['a condition written in a config, not a workflow', 'vite.config.ts', '  if: true,'],
    ['a path filter written in a config, not a workflow', 'vite.config.ts', '  paths: [],'],
    ["a job whose name only starts like the guard's", '.github/workflows/ci.yml', '  guard-tests:'],
    ["a job whose name only ends like the guard's", '.github/workflows/ci.yml', '  safeguard:'],
    ["a name that goes on after the guard's", '.github/workflows/ci.yml', '    name: guard the gate'],
    ["a name that goes on after the guard's report's", '.github/workflows/ci.yml', '    name: guard reporter'],
    ["a name in quotes that goes on after the guard's report's", '.github/workflows/ci.yml', '              name: "guard reports",'],
    ["a status whose name only starts like the guard's", '.github/workflows/ci.yml', '          gh api "$URL" -f context=guardian'],
    ["a status of another name that mentions the guard", '.github/workflows/ci.yml', '          gh api "$URL" -f context=lint -f description=guard'],
    ["a check run whose name only starts like the guard's", '.github/workflows/ci.yml', '          gh api "$URL" -f name=guardian'],
    ["a check run whose name only ends like the guard's", '.github/workflows/ci.yml', '          gh api "$URL" -f rename=guard -f nickname=guard'],
    ["a name that goes on after the guard's, with a comment", '.github/workflows/ci.yml', '    name: guard the gate # guard'],
    ["a comment that names the guard", '.github/workflows/ci.yml', '      # guard'],
    ["a name in quotes that goes on after the guard's", '.github/workflows/ci.yml', '              name: "guard the gate",'],
    ["a name in a script that isn't in quotes", '.github/workflows/ci.yml', '              name: guard,'],
    ["the guard's name as a key in a config, not a workflow", 'vite.config.ts', '  guard:'],
  ])('finds nothing in %s', (_name, file, text) => {
    expect(scanAdded(file, lines(text))).toEqual([])
  })

  it.each([
    ['a dependency named for it in a manifest', 'package.json', '    "p-retry": "^6.0.0",'],
    ['a title with the word before a colon', 'src/screens/ReleasesBlock.test.tsx', "  it('shows retry: the button', () => {"],
    ['another tool told to retry in a workflow', '.github/workflows/ci.yml', '          curl --retry 5 http://localhost:8080/healthz'],
  ])('marks %s too, as the price of reading names: too much rather than too little', (_name, file, text) => {
    expect(scanAdded(file, lines(text))).toEqual([{ needs: 'owner', file, line: 10, what: `test retries appeared: \`${text.trim()}\`` }])
  })

  it('names the line of each match', () => {
    expect(scanAdded('playwright.config.ts', lines('  use: {},', '  retries: 2,')).map(({ line }) => line)).toEqual([11])
  })
})

describe('findings', () => {
  it.each(['scripts/guard/signs.ts', 'scripts/guard/guard.test.ts', '.github/workflows/guard.yml', 'docs/QUALITY.md', '.claude/skills/deputy/SKILL.md'])('sends a change to the guard or its rules to the owner: %s', (path) => {
    // With a line that would be a finding of its own anywhere else: the guard's files hold the patterns as text.
    expect(findings([{ path, base: 'jobs: {}', head: 'jobs: {}', added: [{ line: 1, text: '  retries: 2,' }] }])).toEqual([{ needs: 'owner', file: path, what: 'the checks guard or its rules changed' }])
  })

  it.each(['tmdb-proxy/scripts/guard/signs.ts', 'scripts/guardian.ts', 'docs/.github/workflows/guard.yml', '.github/workflows/guard.yml.md', 'QUALITY.md', 'docs/QUALITY.md.bak', '.claude/skills/test-review/SKILL.md', '.claude/skills/deputys/SKILL.md', 'docs/.claude/skills/deputy/SKILL.md', '.claude/skills/second-review/SKILL.md'])("doesn't take %s for the guard", (path) => {
    expect(findings([{ path, added: [] }])).toEqual([])
  })

  it.each([
    ['src/lib/.oxlintrc.json', 'owner', 'a lint config outside the root, which the linter obeys for its folder, is added or changed'],
    ['.eslintignore', 'owner', 'a file of paths the linter skips is added or changed'],
    ['e2e/.oxlintignore', 'owner', 'a file of paths the linter skips is added or changed'],
    ['tsconfig.json', 'review', "the type check's config changed"],
    ['tmdb-proxy/tsconfig.worker.json', 'review', "the type check's config changed"],
  ])('marks %s by its path, whatever it says', (path, needs, what) => {
    expect(findings([{ path, added: [{ line: 1, text: '{}' }] }])).toEqual([{ needs, file: path, what }])
  })

  it("marks the type check's config removed, and not a lint file that only lost lines", () => {
    const removed = (path: string) => findings([{ path, added: [] }]).map(({ needs }) => needs)
    expect(removed('tsconfig/tsconfig.app.json')).toEqual(['review'])
    expect(removed('src/lib/.oxlintrc.json')).toEqual([])
    expect(removed('.eslintignore')).toEqual([])
  })

  it.each(['src/lib/oxlintrc.json', 'src/.eslintignore.md', 'src/tsconfig.ts', 'docs/tsconfig.md', 'src/mytsconfig.json', 'tsconfigs.json'])("doesn't take %s for one of them", (path) => {
    expect(findings([{ path, added: [{ line: 1, text: '{}' }] }])).toEqual([])
  })

  it('reads each file by its own rules and a workflow by both the steps and the lines', () => {
    const found = findings([
      { path: 'checks.json', base: '{"coverage":{"thresholds":{"lines":96}}}', head: '{"coverage":{"thresholds":{"lines":90}}}', added: [] },
      { path: '.oxlintrc.json', base: '{"rules":{"no-console":"error"}}', head: '{"rules":{}}', added: [] },
      { path: '.github/workflows/ci.yml', base: 'jobs:\n  test:\n    steps:\n      - run: npm test\n', head: 'jobs:\n  test:\n    steps:\n      - run: npm test -- --retry=2\n', added: [{ line: 1, text: '      - run: npm test -- --retry=2' }] },
      { path: 'package.json', base: '{"scripts":{"lint":"oxlint"}}', head: '{"scripts":{"test":"vitest run --retry=2"}}', added: [{ line: 1, text: '{"scripts":{"test":"vitest run --retry=2"}}' }] },
      { path: 'tmdb-proxy/package.json', base: '{"scripts":{"lint":"oxlint"}}', head: '{}', added: [] },
      { path: 'src/App.tsx', added: [{ line: 1, text: 'export const retries = 2' }] },
    ])
    expect(found.map(({ needs, file }) => `${needs} ${file}`)).toEqual([
      'owner checks.json',
      'owner .oxlintrc.json',
      'owner .github/workflows/ci.yml',
      'owner package.json',
      'owner package.json',
      'review .github/workflows/ci.yml',
    ])
  })

  it.each(['src/sum.test.ts', 'src/App.test.tsx', 'e2e/list.spec.ts', 'e2e/smoke/test.ts'])('compares what the tests of %s assert', (path) => {
    const file = (body: string) => `it('adds', () => {\n${body}})\n`
    expect(findings([{ path, base: file('  expect(a).toBe(1)\n'), head: file(''), added: [] }])).toEqual([
      { needs: 'review', file: path, line: 1, what: '1 of 1 assertions in `adds` rewritten or removed, the first: `expect(a).toBe(1)`' },
    ])
  })

  it.each(['src/sum.ts', 'src/test/render.tsx', 'e2e/__screenshots__/list.png', 'e2e/README.md', 'docs/sum.test.ts.md', 'scripts/guard/signs.test.ts'])("doesn't read %s as tests", (path) => {
    const file = (body: string) => `it('adds', () => {\n${body}})\n`
    expect(findings([{ path, base: file('  expect(a).toBe(1)\n'), head: file(''), added: [] }]).filter(({ needs }) => needs === 'review')).toEqual([])
  })

  it("leaves the guard's own workflow to the mark on the guard", () => {
    const found = findings([{ path: '.github/workflows/guard.yml', base: '      - run: npm run guard\n', head: '', added: [] }])
    expect(found).toEqual([{ needs: 'owner', file: '.github/workflows/guard.yml', what: 'the checks guard or its rules changed' }])
  })
})

describe('readsWhole', () => {
  it.each(['checks.json', '.oxlintrc.json', 'package.json', '.github/workflows/ci.yml', '.github/workflows/build.yaml', 'src/sum.test.ts', 'src/App.test.tsx', 'e2e/list.spec.ts', 'e2e/app.tsx', 'src/styles/tokens.css'])('reads %s whole', (path) => {
    expect(readsWhole(path)).toBe(true)
  })

  it.each(['src/App.tsx', 'e2e/__screenshots__/list.png', 'e2e/list.spec.ts.md', 'docs/e2e/list.spec.ts', 'src/sum.test.tsx.snap', 'tmdb-proxy/checks.json', 'tmdb-proxy/package.json', '.github/dependabot.yml', '.github/workflows/README.md', 'tmdb-proxy/.github/workflows/ci.yml', '.github/workflows/drafts/ci.yml', '.github/workflows/yml', 'e2e/report.css', 'src/App.css'])('reads only the added lines of %s', (path) => {
    expect(readsWhole(path)).toBe(false)
  })
})

describe('report', () => {
  const at = { head: 'abc1234', base: 'def5678' }

  it('says so when nothing is found', () => {
    expect(report([], at)).toBe('**Checks guard at abc1234**, against `main` at def5678.\n\nNo weakening of the checks, no change to existing ones and no design value added or changed.')
  })

  it("lists what goes to the owner and what goes to a second review apart, each with its file and line", () => {
    const text = report(
      [
        { needs: 'review', file: 'checks.json', what: 'the threshold `coverage.thresholds.lines` changed: `96` → `97`' },
        { needs: 'owner', file: 'playwright.config.ts', line: 16, what: 'test retries appeared: `retries: 2,`' },
      ],
      at,
    )
    expect(text.split('\n')).toEqual([
      '**Checks guard at abc1234**, against `main` at def5678.',
      '',
      '**Weakens the checks: 1.** A weakening of the checks, or a change to the guard or its rules.',
      '',
      '- `playwright.config.ts:16`: test retries appeared: `retries: 2,`',
      '',
      "**Changes to existing checks: 1.** Which a script can't judge.",
      '',
      '- `checks.json`: the threshold `coverage.thresholds.lines` changed: `96` → `97`',
    ])
  })

  it('lists a finding about the branch as a whole without a file', () => {
    expect(report([{ needs: 'owner', what: "the branch's run gave no list of its tests" }], at).split('\n').at(-1)).toBe("- the branch's run gave no list of its tests")
  })
})

describe('compareLint: an override beside its rules (#412)', () => {
  const override = { files: ['src/**/*.tsx'], excludeFiles: ['src/**/*.test.tsx'], plugins: ['react'], env: { browser: true }, rules: { 'react/jsx-no-literals': 'error' } }
  const config = (change: object) => json({ overrides: [{ ...override, ...change }] })
  const found = (change: object) => compareLint(config({}), config(change)).map(({ needs, what }) => `${needs}: ${what}`)
  const where = 'for ["src/**/*.tsx"]'

  it('sends a path added to what its rules skip to the owner', () => {
    expect(found({ excludeFiles: ['src/**/*.test.tsx', 'src/screens/**'] })).toEqual([`owner: the lint rules ${where} skip more: "src/screens/**" is added to \`excludeFiles\``])
  })

  it('finds nothing in a path taken out of what its rules skip, which checks more', () => {
    expect(found({ excludeFiles: [] })).toEqual([])
  })

  it('sends a plugin it no longer loads to the owner', () => {
    expect(found({ plugins: [] })).toEqual([`owner: the lint plugin "react" is removed ${where}, and its rules with it`])
    expect(compareLint(config({ jsPlugins: ['./a.js'] }), config({})).map(({ what }) => what)).toEqual([`the lint plugin "./a.js" is removed ${where}, and its rules with it`])
  })

  it('sends an environment it turns on and a global it allows to the owner, which no-undef then lets through', () => {
    expect(found({ env: { browser: true, node: true }, globals: { a: 'readonly', b: 'off' } })).toEqual([
      `owner: the environment node is turned on ${where}, and its globals with it`,
      `owner: the global \`a\` is allowed ${where}: \`"readonly"\``,
    ])
    const allowing = (globals: object) => compareLint(config({ globals: { a: 'readonly', b: 'off' } }), config({ globals })).map(({ what }) => what)
    expect(allowing({ a: 'writable', b: 'readonly' })).toEqual([`the global \`a\` is allowed ${where}: \`"writable"\``, `the global \`b\` is allowed ${where}: \`"readonly"\``])
  })

  it('finds nothing in an environment turned off or a global taken away, which checks more, nor in a global that stays', () => {
    expect(found({ env: { browser: false } })).toEqual([])
    expect(compareLint(config({ globals: { a: 'readonly' } }), config({ globals: { a: 'readonly' } })).map(({ what }) => what)).toEqual([])
    expect(compareLint(config({ globals: { a: 'readonly', b: 'readonly' } }), config({ globals: { b: 'off' } })).map(({ what }) => what)).toEqual([])
  })

  it('sends any other key it changes to a second review, one the guard has no rule for included', () => {
    expect(found({ settings: { react: { version: '19' } } })).toEqual([`review: \`settings\` ${where} changed: nothing → \`{"react":{"version":"19"}}\``])
  })

  it('sends an override that is new, removed or has other files to the owner whole, with its JSON', () => {
    const whole = `{"files":["src/**/*.tsx"],"excludeFiles":["src/**/*.test.tsx"],"plugins":["react"],"env":{"browser":true},"rules":{"react/jsx-no-literals":"error"}}`
    expect(compareLint(json({ overrides: [] }), config({})).map(({ needs, what }) => `${needs}: ${what}`)).toEqual([`owner: the override ${where} is added as number 1: \`${whole}\``])
    expect(compareLint(config({}), json({ overrides: [] })).map(({ needs, what }) => `${needs}: ${what}`)).toEqual([`owner: the override ${where} is removed: \`${whole}\``])
    // Other files are one override removed and one added, whatever else changes with them.
    const moved = { ...override, files: ['src/**/*.ts'] }
    expect(compareLint(config({}), json({ overrides: [moved] })).map(({ what }) => what)).toEqual([
      `the override ${where} is removed: \`${whole}\``,
      `the override for ["src/**/*.ts"] is added as number 1: \`${whole.replace('src/**/*.tsx', 'src/**/*.ts')}\``,
    ])
  })

  it("sends overrides it can't pair one by one to the owner whole: a duplicate, one without files, another order, another shape", () => {
    const off = { files: ['src/**/*.tsx'], rules: { 'react/rules-of-hooks': 'off' } }
    const marks = (base: object[], head: object[]) => compareLint(json({ overrides: base }), json({ overrides: head })).map(({ needs, what }) => `${needs}: ${what.split(':')[0]}`)
    const unpaired = "owner: the overrides change in a way the guard can't read one by one"
    expect(marks([override], [off, override])).toEqual([unpaired])
    expect(marks([off, override], [override])).toEqual([unpaired])
    expect(marks([{ rules: {} }], [{ rules: {} }, { rules: { 'no-console': 'off' } }])).toEqual([unpaired])
    expect(marks([override], [['src/**/*.tsx']])).toEqual([unpaired])
    expect(marks([override], [null as unknown as object])).toEqual([unpaired])
    // One without files is unpaired even alone, though a key it gains would otherwise go to a second review.
    expect(marks([{ rules: {} }], [{ rules: {}, settings: {} }])).toEqual([unpaired])
    const [a, b] = [{ files: ['a/**'], rules: { 'no-console': 'off' } }, { files: ['a/b/**'], rules: { 'no-console': 'error' } }]
    expect(marks([b, a], [a, b])).toEqual(['owner: the overrides are in another order, and a later one wins where their files overlap'])
    // The same unpaired list on both sides, and a new override after those that stay, read as before.
    expect(marks([{ rules: {} }, { rules: {} }], [{ rules: {} }, { rules: {} }])).toEqual([])
    expect(marks([a], [a, b])).toEqual(['owner: the override for ["a/b/**"] is added as number 2'])
    // One moved in front with other files is removed and added, the place it's added at shown.
    expect(compareLint(json({ overrides: [b, a] }), json({ overrides: [{ ...a, files: ['a/c/**'] }, b] })).map(({ what }) => what.split(':')[0])).toEqual([
      'the override for ["a/**"] is removed',
      'the override for ["a/c/**"] is added as number 1',
    ])
    // Files that aren't a list of globs aren't files of their own.
    expect(marks([override], [{ ...override, files: null }])).toEqual([unpaired])
    expect(marks([override], [{ ...override, files: [] }])).toEqual([unpaired])
  })

  it('sends a global it no longer takes away and an environment it no longer turns off to the owner', () => {
    expect(compareLint(config({ env: { node: false }, globals: { process: 'off' } }), config({ env: {}, globals: {} })).map(({ what }) => what)).toEqual([
      `the environment node is no longer turned off ${where}`,
      `the global \`process\` is no longer taken away ${where}`,
    ])
    expect(compareLint(json({ env: { builtin: false } }), json({})).map(({ what }) => what)).toEqual(['the environment builtin is no longer turned off'])
    // `in` would find `toString` on any object.
    const off = { env: { toString: false }, globals: { toString: 'off' } }
    expect(compareLint(config(off), config({ env: {}, globals: {} })).map(({ what }) => what)).toEqual([
      `the environment toString is no longer turned off ${where}`,
      `the global \`toString\` is no longer taken away ${where}`,
    ])
    // An environment turned on that is removed, or one turned off that stays, checks more or the same.
    expect(compareLint(config({ env: { node: true, browser: false } }), config({ env: { browser: false } }))).toEqual([])
  })
})

describe('compareTokens', () => {
  const tokens = ":root {\n  --space-2: 8px;\n  --r-sm: 10px;\n}\n\n[data-theme='light'] {\n  --bg: #fff;\n}\n"
  const found = (head: string | undefined, base: string | undefined = tokens) => compareTokens(base, head).map(({ needs, what }) => `${needs}: ${what}`)

  it('sends every token added, changed or removed, in either theme, to the coordinator', () => {
    const head = ":root {\n  --space-2: 6px;\n  --space-3: 12px;\n}\n\n[data-theme='light'] {\n  --bg: #fafafa;\n  color-scheme: light;\n}\n"
    expect(found(head)).toEqual([
      'coordinator: the design token `--space-2` in `:root` changed: `8px` → `6px`',
      'coordinator: the design token `--r-sm` in `:root` is removed: `10px`',
      "coordinator: the design token `--bg` in `[data-theme='light']` changed: `#fff` → `#fafafa`",
      'coordinator: the design token `--space-3` in `:root` is added: `12px`',
      "coordinator: the declaration `color-scheme` in `[data-theme='light']` is added: `light`",
    ])
  })

  it('takes a token moved to another theme or media query for one removed there and added here', () => {
    expect(found(":root {\n  --space-2: 8px;\n  --r-sm: 10px;\n}\n\n@media (min-width: 1024px) {\n  [data-theme='light'] { --bg: #fff; }\n}\n")).toEqual([
      "coordinator: the design token `--bg` in `[data-theme='light']` is removed: `#fff`",
      "coordinator: the design token `--bg` in `@media (min-width: 1024px) [data-theme='light']` is added: `#fff`",
    ])
  })

  it('finds nothing in tokens reformatted, commented or reordered', () => {
    expect(found("/* The scale. */\n[data-theme='light'] { --bg:   #fff; }\n:root {\n  --r-sm: 10px; /* small */\n  --space-2:\n    8px;\n}\n")).toEqual([])
  })

  it('sends the file removed, or one it cannot read on either side, to the coordinator', () => {
    expect(found(undefined)).toEqual(['coordinator: the design tokens are removed, all of them'])
    expect(found(':root { --a: 1px;')).toEqual([expect.stringMatching(/^coordinator: the guard can't read the file as a stylesheet, so it can't compare its tokens: .*Unclosed block/)])
    expect(found(tokens, ':root {')).toEqual([expect.stringMatching(/^coordinator: the guard can't read main's copy as a stylesheet, so every token here is as good as new: /)])
  })

  it('sends every token of a file main does not have yet to the coordinator', () => {
    expect(compareTokens(undefined, ':root { --a: 1px; }').map(({ what }) => what)).toEqual(['the design token `--a` in `:root` is added: `1px`'])
  })

  it('sends `!important` added and a second value of a name changed to the coordinator, since each changes what the cascade reads', () => {
    expect(found(tokens.replace('--bg: #fff;', '--bg: #fff !important;'))).toEqual(["coordinator: the design token `--bg` in `[data-theme='light']` changed: `#fff` → `#fff !important`"])
    const twice = ':root { --a: #0aa; --a: color(display-p3 0 0.7 0.7); }'
    expect(compareTokens(twice, twice.replace('0.7 0.7', '0.6 0.6')).map(({ what }) => what)).toEqual(['the design token `--a` in `:root` changed: `#0aa; color(display-p3 0 0.7 0.7)` → `#0aa; color(display-p3 0 0.6 0.6)`'])
  })

  it('sends an at-rule that holds no token, an @import of more tokens say, added or removed to the coordinator', () => {
    expect(found(`@import './more.css';\n${tokens}`)).toEqual(["coordinator: the at-rule `@import './more.css'`, which holds no token the guard can read, is added"])
    expect(found(tokens, `@layer base;\n${tokens}`)).toEqual(['coordinator: the at-rule `@layer base`, which holds no token the guard can read, is removed'])
    expect(found(`@import './more.css';\n${tokens}`, `@import './more.css';\n${tokens}`)).toEqual([])
  })
})

describe('compareStylesheets', () => {
  const TOKENS = { file: 'src/styles/tokens.css', text: ':root { --space-2: 8px; }\n' }
  const sheet = '.a {\n  padding: 3px; /* the badge size */\n  margin: 5px; /* why */\n  gap: 8px;\n}\n'
  const at = (lines: number[], text = sheet, path = 'src/a.css') => compareStylesheets([{ path, base: '', head: text, added: lines.map((line) => ({ line, text: '' })) }], [TOKENS, { file: path, text }])

  it('sends a value off the scale that a comment lets through on a line the branch adds to the coordinator', () => {
    expect(at([2, 4])).toEqual([{ needs: 'coordinator', file: 'src/a.css', line: 2, what: "a value off the tokens' scale, let through by the comment on its line: `padding: 3px`" }])
  })

  it('marks a value written twice on one line once', () => {
    expect(at([2], '.a {\n  padding: 13px 13px; /* why */\n}\n')).toEqual([{ needs: 'coordinator', file: 'src/a.css', line: 2, what: "a value off the tokens' scale, let through by the comment on its line: `padding: 13px`" }])
  })

  it('leaves such a value on a line the branch keeps alone, and a value the test fails, which CI stops', () => {
    expect(at([4])).toEqual([])
    expect(at([2], '.a {\n  padding: 3px;\n}\n')).toEqual([])
  })

  it('sends a line that takes a shadow from a custom property to the coordinator, the property left as it was', () => {
    const lift = { file: 'src/b.css', text: ':root {\n  --lift: 0 2px 4px var(--scrim); /* why */\n}\n' }
    const text = '.a {\n  gap: var(--space-2);\n  box-shadow: var(--lift);\n}\n'
    const taking = (lines: number[]) => compareStylesheets([{ path: 'src/a.css', added: lines.map((line) => ({ line, text: '' })) }], [TOKENS, { file: 'src/a.css', text }, lift])
    expect(taking([3])).toEqual([{ needs: 'coordinator', file: 'src/a.css', line: 3, what: "a shadow off the tokens' scale, taken from `src/b.css:2` and let through by the comment there: `--lift: 0 2px 4px var(--scrim)`" }])
    expect(taking([2])).toEqual([])
    // A definition added beside a line that takes it: both, the value and where it's taken.
    const both = { file: 'src/a.css', text: '.a {\n  --lift: 0 2px 4px var(--scrim); /* why */\n  box-shadow: var(--lift);\n}\n' }
    expect(compareStylesheets([{ path: 'src/a.css', added: [{ line: 2, text: '' }, { line: 3, text: '' }] }], [TOKENS, both]).map(({ line }) => line)).toEqual([2, 3])
    // One line that defines a shadow and takes it, or takes it twice, is marked once.
    const one = (text: string) => compareStylesheets([{ path: 'src/a.css', added: [{ line: 2, text: '' }] }], [TOKENS, { file: 'src/a.css', text }, lift]).map(({ line, what }) => `${line} ${what}`)
    expect(one('.a {\n  --glow: 0 1px 2px var(--scrim); /* why */ box-shadow: var(--glow);\n}\n')).toEqual(["2 a value off the tokens' scale, let through by the comment on its line: `--glow: 0 1px 2px var(--scrim)`"])
    expect(one('.a {\n  box-shadow: var(--lift); text-shadow: var(--lift);\n}\n')).toEqual(["2 a shadow off the tokens' scale, taken from `src/b.css:2` and let through by the comment there: `--lift: 0 2px 4px var(--scrim)`"])
    // The same line number in two files that take it is two uses.
    const c = { file: 'src/c.css', text }
    expect(compareStylesheets([{ path: 'src/c.css', added: [{ line: 3, text: '' }] }], [TOKENS, { file: 'src/a.css', text }, c, lift]).map(({ file, line }) => `${file}:${line}`)).toEqual(['src/c.css:3'])
    // The same line in another file isn't the one that takes it.
    expect(compareStylesheets([{ path: 'src/c.css', added: [{ line: 3, text: '' }] }], [TOKENS, { file: 'src/a.css', text }, lift])).toEqual([])
  })

  it('reads each of the kinds the test reads, a color among them', () => {
    expect(at([2], '.a {\n  color: #abc; /* why */\n}\n').map(({ what }) => what)).toEqual(["a value off the tokens' scale, let through by the comment on its line: `color: #abc`"])
  })

  it('leaves the tokens, a stylesheet outside src/ and one the branch removes to their own rules', () => {
    const commented = ':root {\n  --a: #abc; /* why */\n}\n'
    expect(compareStylesheets([{ path: TOKENS.file, base: '', head: commented, added: [{ line: 2, text: '' }] }], [{ file: TOKENS.file, text: commented }])).toEqual([])
    expect(compareStylesheets([{ path: 'e2e/a.css', head: '.a { color: #abc; /* why */ }', added: [{ line: 1, text: '' }] }], [TOKENS])).toEqual([])
    expect(compareStylesheets([{ path: 'src/a.css', base: sheet, added: [] }], [TOKENS])).toEqual([])
  })

  it('sends each stylesheet the branch changes to the coordinator when it cannot read them, and no other file', () => {
    const changes = [
      { path: 'src/a.css', head: '.a {', added: [{ line: 1, text: '.a {' }] },
      { path: TOKENS.file, base: '', head: TOKENS.text, added: [{ line: 1, text: '' }] },
      { path: 'src/b.css', base: '.b {}', added: [] },
      { path: 'e2e/a.css', head: '.a {}', added: [{ line: 1, text: '' }] },
      { path: 'src/a.ts', head: 'export {}', added: [{ line: 1, text: '' }] },
    ]
    expect(compareStylesheets(changes, [TOKENS, { file: 'src/a.css', text: '.a {' }])).toEqual([
      { needs: 'coordinator', file: 'src/a.css', what: expect.stringMatching(/^the guard can't read the stylesheets, so it can't tell which values this one adds: .*Unclosed block/) },
    ])
  })
})

describe('findings of design values', () => {
  it('reads the tokens and the stylesheets by their own rules, and the lines of each as any file', () => {
    const sheets = [
      { file: 'src/styles/tokens.css', text: ':root { --a: 2px; }\n' },
      { file: 'src/a.css', text: '.a { margin: 3px; /* why */ }\n' },
    ]
    const found = findings(
      [
        { path: 'src/styles/tokens.css', base: ':root { --a: 1px; }\n', head: sheets[0].text, added: [{ line: 1, text: ':root { --a: 2px; } /* oxlint-disable */' }] },
        { path: 'src/a.css', base: '', head: sheets[1].text, added: [{ line: 1, text: sheets[1].text.trim() }] },
      ],
      sheets,
    )
    expect(found.map(({ needs, file, what }) => `${needs} ${file}: ${what}`)).toEqual([
      'coordinator src/styles/tokens.css: the design token `--a` in `:root` changed: `1px` → `2px`',
      'owner src/styles/tokens.css: a check is turned off in the code: `:root { --a: 2px; } /* oxlint-disable */`',
      "coordinator src/a.css: a value off the tokens' scale, let through by the comment on its line: `margin: 3px`",
    ])
  })
})

describe('report of the coordinator\'s list', () => {
  it('lists it between the owner\'s and the second review\'s', () => {
    const found: Finding[] = [
      { needs: 'review', file: 'tsconfig.json', what: "the type check's config changed" },
      { needs: 'coordinator', file: 'src/a.css', line: 2, what: "a value off the tokens' scale, let through by the comment on its line: `padding: 3px`" },
      { needs: 'owner', file: 'checks.json', what: 'the file is removed' },
    ]
    const lines = report(found, { head: 'abc1234', base: 'def5678' }).split('\n').slice(2)
    expect(lines.slice(3, 8)).toEqual([
      '',
      "**Design values: 1.** A design value added, changed or removed: a token, or a value off the tokens' scale that a comment lets through.",
      '',
      "- `src/a.css:2`: a value off the tokens' scale, let through by the comment on its line: `padding: 3px`",
      '',
    ])
    expect(lines[0]).toMatch(/^\*\*Weakens the checks/)
    expect(lines[8]).toMatch(/^\*\*Changes to existing checks/)
  })
})

describe('capped', () => {
  const CUT = "\n\n**The report is cut here**, to fit a check's summary: the whole report is in the summary of the `Guard` run's `guard` job."
  const bytes = (text: string) => new TextEncoder().encode(text).length

  it('leaves a report that fits as it is, up to the limit itself', () => {
    expect(capped('a\nb', 3)).toBe('a\nb')
    expect(capped('x'.repeat(60_000))).toBe('x'.repeat(60_000))
  })

  it("cuts a longer one at a line's end, with a note where the whole report is, within the limit", () => {
    const lines = Array.from({ length: 5000 }, (_, index) => `- \`src/file${index}.test.ts\`: an assertion rewritten`)
    const text = capped(lines.join('\n'))
    expect(text.endsWith(CUT)).toBe(true)
    expect(bytes(text)).toBeLessThanOrEqual(60_000)
    const kept = text.slice(0, -CUT.length).split('\n')
    expect(kept).toEqual(lines.slice(0, kept.length))
    // To the byte: three lines of sixty and their two newlines fill what the note leaves exactly.
    const sixty = 'x'.repeat(60)
    expect(capped(Array(10).fill(sixty).join('\n'), bytes(CUT) + 182)).toBe(`${sixty}\n${sixty}\n${sixty}${CUT}`)
    // As many lines as fit: one more would go over.
    expect(bytes(`${[...kept, lines[kept.length]].join('\n')}${CUT}`)).toBeGreaterThan(60_000)
  })

  it('counts the bytes of UTF-8, not the letters', () => {
    // 302 letters, 602 bytes: by letters the whole report would fit.
    const line = 'ё'.repeat(100)
    expect(capped([line, line, line].join('\n'), bytes(CUT) + 402)).toBe(`${line}\n${line}${CUT}`)
  })
})

describe('reportJson', () => {
  const commits = { head: 'a'.repeat(40), base: 'b'.repeat(40) }
  const found: Finding[] = [
    { needs: 'review', file: 'tsconfig.json', what: "the type check's config changed" },
    { needs: 'coordinator', file: 'src/a.css', line: 2, what: 'a token added: `--x: 3px`' },
    { needs: 'owner', what: 'a run gave no list' },
    { needs: 'owner', file: 'checks.json', what: 'coverage `lines` lowered: 96 → 90' },
  ]

  it('is schema 1 with both commits and every mark of the report, in the order of its lists', () => {
    expect(JSON.parse(reportJson(found, commits))).toEqual({
      schema: 1,
      ...commits,
      cut: false,
      total: 4,
      counts: { 'weakens-checks': 2, 'design-value': 1, 'existing-check': 1 },
      marks: [
        { kind: 'weakens-checks', detail: 'a run gave no list' },
        { kind: 'weakens-checks', file: 'checks.json', detail: 'coverage `lines` lowered: 96 → 90' },
        { kind: 'design-value', file: 'src/a.css', line: 2, detail: 'a token added: `--x: 3px`' },
        { kind: 'existing-check', file: 'tsconfig.json', detail: "the type check's config changed" },
      ],
    })
  })

  it('lists the same marks as the report', () => {
    const marks: { file?: string; line?: number; detail: string }[] = JSON.parse(reportJson(found, commits)).marks
    const lines = report(found, { head: 'h', base: 'b' }).split('\n').filter((line) => line.startsWith('- '))
    expect(marks.map(({ file, line, detail }) => (file ? `- \`${file}${line ? `:${line}` : ''}\`: ${detail}` : `- ${detail}`))).toEqual(lines)
  })

  it('is an empty list of marks where nothing is found', () => {
    expect(JSON.parse(reportJson([], commits))).toMatchObject({ schema: 1, cut: false, total: 0, marks: [] })
  })

  it('writes the marks that fit within the limit and says the rest were cut, still as JSON', () => {
    const many: Finding[] = Array.from({ length: 5000 }, (_, index) => ({ needs: 'owner', file: `src/file${index}.test.ts`, what: 'a test skipped: `ё`' }))
    const text = reportJson(many, commits)
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(60_000)
    const parsed = JSON.parse(text)
    expect(parsed).toMatchObject({ schema: 1, cut: true, total: 5000, counts: { 'weakens-checks': 5000, 'design-value': 0, 'existing-check': 0 } })
    expect(parsed.marks.length).toBeGreaterThan(0)
    expect(parsed.marks.length).toBeLessThan(5000)
    expect(parsed.marks[parsed.marks.length - 1].file).toBe(`src/file${parsed.marks.length - 1}.test.ts`)
    // As many as fit: one more mark, with its comma, would reach the limit (the budget counts `cut` as the longer `false`).
    const next = new TextEncoder().encode(JSON.stringify({ kind: 'weakens-checks', file: many[parsed.marks.length].file, detail: many[parsed.marks.length].what })).length
    expect(new TextEncoder().encode(text).length + next + 1).toBeGreaterThanOrEqual(60_000)
  })

  it('cuts to the byte, counting UTF-8 and not letters', () => {
    const one: Finding[] = [{ needs: 'owner', what: 'ё'.repeat(50) }]
    const whole = new TextEncoder().encode(reportJson(one, commits)).length
    expect(JSON.parse(reportJson(one, commits, whole)).cut).toBe(false)
    expect(JSON.parse(reportJson(one, commits, whole - 1))).toMatchObject({ cut: true, total: 1, marks: [] })
  })

  it('keeps a detail with backticks, quotes and non-ASCII letters as it is, and a mark with neither file nor line', () => {
    const what = 'a `"quoted"` value: ё → "x"\n'
    expect(JSON.parse(reportJson([{ needs: 'owner', what }], commits)).marks).toEqual([{ kind: 'weakens-checks', detail: what }])
  })

  it('writes no marks where the first alone is over the limit, still as JSON with the whole count', () => {
    const text = reportJson([{ needs: 'owner', what: 'x'.repeat(1000) }, { needs: 'owner', what: 'y' }], commits, 500)
    expect(JSON.parse(text)).toMatchObject({ cut: true, total: 2, marks: [] })
  })
})
