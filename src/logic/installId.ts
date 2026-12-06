// The install's random ID for telemetry (#642), as the WebUI build makes and reads it in qBittorrent's
// store. The server makes its own with node:crypto's randomUUID, in the same shape.

const INSTALL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/**
 * A random UUID, version 4, from 16 random bytes (`crypto.getRandomValues`): the browser's own
 * `crypto.randomUUID` needs a secure context, which qBittorrent serving Kinopeer over plain HTTP isn't.
 */
export function installIdFrom(bytes: Uint8Array): string {
  const hex = Array.from(bytes.slice(0, 16), (byte, index) => {
    // The version (4) and the variant (10xx), as RFC 9562 sets them.
    const value = index === 6 ? (byte & 0x0f) | 0x40 : index === 8 ? (byte & 0x3f) | 0x80 : byte
    return value.toString(16).padStart(2, '0')
  }).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * Whether `value` is an install ID as Kinopeer makes them. qBittorrent's store is shared with other
 * web interfaces, so anything else under its key is taken as none rather than sent.
 */
export function isInstallId(value: unknown): value is string {
  return typeof value === 'string' && INSTALL_ID.test(value)
}
