import { describe, expect, it } from 'vitest'
import { INSTALL_METHODS, PACKAGE_INSTALL_METHODS, installMethod } from './installMethod.ts'

describe('installMethod', () => {
  it('reads an unset or empty variable as the image run on its own', () => {
    expect(installMethod(undefined)).toBe('docker')
    expect(installMethod('')).toBe('docker')
    expect(installMethod('  ')).toBe('docker')
  })

  it.each(PACKAGE_INSTALL_METHODS)('takes the value a package sets, %s', (value) => {
    expect(installMethod(value)).toBe(value)
    expect(installMethod(` ${value}\n`)).toBe(value)
  })

  it.each(['webui', 'docker', 'other', 'Umbrel', 'truenas-scale', 'my server'])(
    'reports anything else, %j among it, as other rather than as typed',
    (value) => {
      expect(installMethod(value)).toBe('other')
    },
  )

  it('lists every value it can report', () => {
    expect(INSTALL_METHODS).toEqual(expect.arrayContaining([...PACKAGE_INSTALL_METHODS, 'docker', 'webui', 'other']))
  })
})
