import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'postcss'
import { describe, expect, it } from 'vitest'

// Vitest runs from the project root (import.meta.url isn't a file URL under jsdom).
const SHEET_CSS = parse(readFileSync(join(process.cwd(), 'src/components/Sheet/Sheet.css'), 'utf8'))

/** Every selector of the stylesheet that sets a transform, with the transform. */
function transforms(): Array<{ selector: string; value: string }> {
  const found: Array<{ selector: string; value: string }> = []
  SHEET_CSS.walkRules((rule) => {
    rule.each((node) => {
      if (node.type === 'decl' && node.prop === 'transform') for (const selector of rule.selectors) found.push({ selector: selector.trim(), value: node.value })
    })
  })
  return found
}

/** Whether a selector picks the dialog itself: `.ks-sheet` in its last compound. */
const picksDialog = (selector: string) => /(^|[\s>+~])[^\s>+~]*\.ks-sheet(?![\w-])[^\s>+~]*$/.test(selector)

describe('Sheet.css', () => {
  // On a phone the dialog is the sheet's scroller, and WebKit places a sticky element in a scaled
  // scroller against the scaled box, and again only at a later layout: the footer of a sheet
  // stepped back jumped as it came forward (#773). Translating the dialog is fine.
  it('scales the sheet inside the scroller as it steps back, never the scroller', () => {
    const scaled = transforms().filter(({ value }) => value.includes('scale('))
    expect(scaled.filter(({ selector }) => picksDialog(selector))).toEqual([])
    expect(scaled.map(({ selector }) => selector)).toContain('.ks-sheet.is-behind > .ks-sheet-inner')
  })
})
