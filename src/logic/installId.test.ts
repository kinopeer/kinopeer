import { describe, expect, it } from 'vitest'
import { installIdFrom, isInstallId } from './installId'

describe('installIdFrom', () => {
  it('writes 16 bytes as a version 4 UUID, its version and variant bits set', () => {
    expect(installIdFrom(new Uint8Array(16).fill(0xff))).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff')
    expect(installIdFrom(new Uint8Array(16))).toBe('00000000-0000-4000-8000-000000000000')
    expect(installIdFrom(Uint8Array.from({ length: 16 }, (_, index) => index))).toBe('00010203-0405-4607-8809-0a0b0c0d0e0f')
  })

  it('reads only the first 16 bytes of a longer array', () => {
    expect(installIdFrom(Uint8Array.from({ length: 20 }, (_, index) => index))).toBe('00010203-0405-4607-8809-0a0b0c0d0e0f')
  })
})

describe('isInstallId', () => {
  it('takes a version 4 UUID as Kinopeer makes them, and nothing else another web interface may keep there', () => {
    expect(isInstallId('00010203-0405-4607-8809-0a0b0c0d0e0f')).toBe(true)
    expect(isInstallId(installIdFrom(new Uint8Array(16).fill(0xa5)))).toBe(true)
    for (const value of ['', 'user@example.com', '00010203-0405-1607-8809-0a0b0c0d0e0f', '00010203-0405-4607-c809-0a0b0c0d0e0f', '00010203-0405-4607-8809-0A0B0C0D0E0F', ' 00010203-0405-4607-8809-0a0b0c0d0e0f', '00010203-0405-4607-8809-0a0b0c0d0e0f ', ['00010203-0405-4607-8809-0a0b0c0d0e0f'], 42, null, undefined]) {
      expect(isInstallId(value), String(value)).toBe(false)
    }
  })
})
