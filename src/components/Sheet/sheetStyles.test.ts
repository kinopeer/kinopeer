import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse, type AtRule, type Node, type Rule } from 'postcss'
import { describe, expect, it } from 'vitest'

// Vitest runs from the project root (import.meta.url isn't a file URL under jsdom).
const read = (file: string) => parse(readFileSync(join(process.cwd(), file), 'utf8'))
/** The sheet's own stylesheet, and base.css, whose keyframes it may run. */
const SHEETS = [read('src/components/Sheet/Sheet.css'), read('src/styles/base.css')]

/** A transform that scales: the functions that can, or the `scale` property itself. */
const SCALES = /\b(scale(3d|X|Y|Z)?|matrix(3d)?)\(/
const scales = (prop: string, value: string) => prop === 'scale' ? value.trim() !== 'none' : prop === 'transform' && SCALES.test(value)

/** Where the parenthesis opened at `open` closes, counting the ones nested in it. */
const closing = (selector: string, open: number) => {
  for (let at = open, depth = 0; at < selector.length; at++) {
    if (selector[at] === '(') depth++
    else if (selector[at] === ')' && --depth === 0) return at
  }
  return selector.length
}

/** Splits at the commas outside parentheses: the alternatives of a list. */
const listed = (list: string) => {
  const parts: string[] = []
  let from = 0
  for (let at = 0, depth = 0; at < list.length; at++) {
    if (list[at] === '(') depth++
    else if (list[at] === ')') depth--
    else if (list[at] === ',' && depth === 0) [parts[parts.length], from] = [list.slice(from, at), at + 1]
  }
  return [...parts, list.slice(from)].map((part) => part.trim())
}

/**
 * The selectors a selector stands for, as plain compounds: `:has()` and `:not()` dropped with their
 * arguments, which say what else is there or isn't rather than what's picked, and each alternative
 * of an `:is()` or a `:where()` put in its place, which is what it picks.
 */
const spelledOut = (selector: string): string[] => {
  const filter = /:(has|not)\(/.exec(selector)
  if (filter) return spelledOut(selector.slice(0, filter.index) + selector.slice(closing(selector, filter.index + filter[0].length - 1) + 1))
  const either = /:(is|where)\(/.exec(selector)
  if (!either) return [selector]
  const open = either.index + either[0].length - 1
  const end = closing(selector, open)
  return listed(selector.slice(open + 1, end)).flatMap((alternative) => spelledOut(selector.slice(0, either.index) + alternative + selector.slice(end + 1)))
}

/**
 * Whether a selector picks the dialog itself: the last compound of one of the selectors it stands
 * for (`spelledOut`) has the dialog's class (`ks-sheet`, `ks-sheet-lg`) or the `dialog` element,
 * whatever pseudo-classes or attributes go with it. Left unread: a transform held in a custom
 * property (`transform: var(--x)`), which the test reads as no scale.
 */
const picksDialog = (selector: string) =>
  spelledOut(selector.trim()).some((each) => {
    const last = each.trim().split(/\s*[\s>+~]\s*/).at(-1) ?? ''
    return /\.ks-sheet(-lg)?(?![\w-])/.test(last) || /^dialog(?![\w-])/.test(last)
  })

/** Whether a node is in the desktop's media query, where the dialog isn't the scroller (`overflow: hidden`). */
const desktopOnly = (node: Node | undefined): boolean => {
  if (!node) return false
  if (node.type === 'atrule' && (node as AtRule).name === 'media' && (node as AtRule).params.trim() === '(min-width: 1024px)') return true
  return desktopOnly(node.parent as Node | undefined)
}

/** On a phone: the selectors that set a scaling transform, and the keyframes that do, by their name. */
function scaling() {
  const selectors: string[] = []
  const keyframes = new Set<string>()
  const animated: Array<{ selector: string; value: string }> = []
  for (const sheet of SHEETS) {
    sheet.walkDecls((decl) => {
      const rule = decl.parent as Rule
      if (desktopOnly(rule)) return
      const frames = rule.parent?.type === 'atrule' && /keyframes$/.test((rule.parent as AtRule).name)
      if (frames && scales(decl.prop, decl.value)) keyframes.add((rule.parent as AtRule).params.trim())
      else if (rule.type === 'rule' && scales(decl.prop, decl.value)) selectors.push(...rule.selectors.map((s) => s.trim()))
      else if (rule.type === 'rule' && (decl.prop === 'animation' || decl.prop === 'animation-name'))
        for (const selector of rule.selectors) animated.push({ selector: selector.trim(), value: decl.value })
    })
  }
  return { selectors, keyframes, animated }
}

describe('Sheet.css', () => {
  // On a phone the dialog is the sheet's scroller, and WebKit places a sticky element in a scaled
  // scroller against the scaled box, and again only at a later layout: the footer of a sheet
  // stepped back jumped as it came forward (#773). Translating the dialog is fine.
  it('scales the sheet inside the scroller as it steps back, never the scroller', () => {
    const { selectors, keyframes, animated } = scaling()
    expect(selectors.filter(picksDialog)).toEqual([])
    expect(selectors).toContain('.ks-sheet.is-behind > .ks-sheet-inner')
    // Nor by an animation it runs, such as its slide in.
    const runs = animated.filter(({ selector }) => picksDialog(selector))
    expect(runs.length).toBeGreaterThan(0)
    expect(runs.filter(({ value }) => [...keyframes].some((name) => new RegExp(`(^|[\\s,])${name}([\\s,]|$)`).test(value)))).toEqual([])
  })

  // On the sheet in the dialog, the scale moves with the dialog's translate, about the dialog's top in
  // view, and rounds that top while it's stepped back, as the dialog's own corners did when it scaled.
  it('scales the sheet as the dialog moves, about the dialog’s top in view, its top rounded there', () => {
    const declared = (selector: string, prop: string) => {
      const found: string[] = []
      for (const sheet of SHEETS)
        sheet.walkRules((rule) => {
          if (desktopOnly(rule) || !rule.selectors.map((s) => s.trim()).includes(selector)) return
          rule.walkDecls(prop, (decl) => void found.push(decl.value.replace(/\s+/g, ' ').trim()))
        })
      return found
    }
    const transformOf = (transition: string) => transition.split(/,(?![^(]*\))/).map((part) => part.trim()).find((part) => part.startsWith('transform '))
    const dialogs = declared('.ks-sheet', 'transition').map(transformOf).filter(Boolean)
    const sheets = declared('.ks-sheet-inner', 'transition').map(transformOf).filter(Boolean)
    expect(dialogs).toHaveLength(1)
    expect(sheets).toEqual(dialogs)
    expect(declared('.ks-sheet-inner', 'transform-origin')).toEqual(['50% var(--behind-top, 0px)'])
    expect(declared('.ks-sheet-inner', '--behind-clip')).toEqual(['inset(max(0px, var(--behind-top, 0px)) 0 0 round var(--sheet-radius))'])
    expect(declared('.ks-sheet.is-behind > .ks-sheet-inner', 'clip-path')).toEqual(['var(--behind-clip)'])
  })

  // As the sheet glides to a new height its content goes on under the footer (sheetResize.ts), on
  // desktop too, where the footer has nothing to stick to.
  it('keeps the footer over the content, with a background of its own, on both layouts', () => {
    const declared: string[] = []
    for (const sheet of SHEETS)
      sheet.walkRules((rule) => {
        if (rule.selectors.some((selector) => /\.ks-sheet-foot$/.test(selector.trim())))
          rule.walkDecls(/^(position|background(-color)?|z-index)$/, (decl) => void declared.push(`${decl.prop}: ${decl.value}`))
      })
    expect(declared).toEqual(['position: sticky', 'background: var(--raised)'])
  })

  it('tells the dialog’s rules from its content’s, in every way they’re written', () => {
    for (const selector of [
      '.ks-sheet.is-behind',
      'dialog.ks-sheet',
      '.ks-sheet:not(.x)',
      '.ks-sheet-lg',
      'dialog[open]',
      '.app .ks-sheet[open]',
      '.ks-sheet:has(> .ks-sheet-inner)',
      '.ks-sheet.is-behind:has(> .ks-sheet-foot)',
      '.ks-sheet:is(.a, :has(> .b ~ .c))',
      ':where(.ks-sheet.is-behind)',
      ':is(dialog)',
      '.app :is(.ks-sheet)',
      ':is(.x, .y > .ks-sheet:not(:is(.z)))',
    ])
      expect(picksDialog(selector), selector).toBe(true)
    for (const selector of ['.ks-sheet.is-behind > .ks-sheet-inner', '.ks-sheet-inner', '.ks-sheet .ks-sheet-foot', '.ks-sheet-head', '.ks-sheet:has(.x) > .ks-sheet-inner', ':is(.ks-sheet, dialog) > .ks-sheet-inner', '.x:not(.ks-sheet)'])
      expect(picksDialog(selector), selector).toBe(false)
    for (const [prop, value] of [['transform', 'scale(0.9)'], ['transform', 'translateY(1px) scaleY(2)'], ['transform', 'matrix(1, 0, 0, 1, 0, 0)'], ['scale', '0.9']])
      expect(scales(prop, value), `${prop}: ${value}`).toBe(true)
    for (const [prop, value] of [['transform', 'translateY(-16px)'], ['scale', 'none'], ['opacity', '0.5']])
      expect(scales(prop, value), `${prop}: ${value}`).toBe(false)
    const [desktop, phone] = ['@media (min-width: 1024px) { .a {} }', '@media not all and (min-width: 1024px) { .a {} }'].map((css) => parse(css).first as Node)
    expect(desktopOnly((desktop as Rule).first)).toBe(true)
    expect(desktopOnly((phone as Rule).first)).toBe(false)
  })
})
