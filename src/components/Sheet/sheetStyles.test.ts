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

/**
 * Whether a selector picks the dialog itself: its last compound has the dialog's class (`ks-sheet`,
 * `ks-sheet-lg`) or the `dialog` element, whatever pseudo-classes or attributes go with it.
 */
const picksDialog = (selector: string) => {
  const last = selector.trim().split(/\s*[\s>+~]\s*/).at(-1) ?? ''
  return /\.ks-sheet(-lg)?(?![\w-])/.test(last) || /^dialog(?![\w-])/.test(last)
}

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

  it('tells the dialog’s rules from its content’s, in every way they’re written', () => {
    for (const selector of ['.ks-sheet.is-behind', 'dialog.ks-sheet', '.ks-sheet:not(.x)', '.ks-sheet-lg', 'dialog[open]', '.app .ks-sheet[open]'])
      expect(picksDialog(selector), selector).toBe(true)
    for (const selector of ['.ks-sheet.is-behind > .ks-sheet-inner', '.ks-sheet-inner', '.ks-sheet .ks-sheet-foot', '.ks-sheet-head'])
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
