/**
 * Ms of the stylesheet's transition on a property: the duration in the same place in the list as the
 * property (or `all`) in the properties, else the first. Zero with reduced motion, which cuts
 * transitions out. The browser reports it in seconds whatever unit the token uses.
 */
export function transitionDuration(style: CSSStyleDeclaration, name: string): number {
  const properties = style.transitionProperty.split(',').map((property) => property.trim())
  const durations = style.transitionDuration.split(',')
  // The last entry wins, as in the browser.
  const index = Math.max(0, properties.findLastIndex((property) => property === name || property === 'all'))
  return parseFloat(durations[index % durations.length]) * 1000
}
