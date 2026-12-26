import { digest, toHex } from './digest'

/** A torrent made up to describe files already on disk (`temporaryTorrent`). */
export interface TemporaryTorrent {
  /** The hash qBittorrent lists it by. */
  hash: string
  /** The bytes of its .torrent file. */
  bytes: Uint8Array
}

/** The largest usual piece: a season's worth of files stays a few kilobytes of made-up hashes. */
const PIECE_BYTES = 16 * 1024 * 1024
const SHA1_BYTES = 20

type Encodable = number | string | Uint8Array | Encodable[] | { [key: string]: Encodable }

/** Bencode, the encoding of .torrent files; `readTorrentFile` reads it back. */
function bencode(value: Encodable): Uint8Array[] {
  const text = (content: string) => new TextEncoder().encode(content)
  if (typeof value === 'number') return [text(`i${value}e`)]
  if (typeof value === 'string') return bencode(text(value))
  if (ArrayBuffer.isView(value)) return [text(`${value.length}:`), value as Uint8Array]
  if (Array.isArray(value)) return [text('l'), ...value.flatMap(bencode), text('e')]
  // The keys here are plain ASCII, whose order as text is the order of their bytes that bencode asks for.
  const keys = Object.keys(value).sort()
  return [text('d'), ...keys.flatMap((key) => [...bencode(key), ...bencode(value[key])]), text('e')]
}

function joined(parts: Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    bytes.set(part, at)
    at += part.length
  }
  return bytes
}

/**
 * A .torrent describing exactly `files`, each by its path with "/" between folders, under a folder
 * named `name`, which qBittorrent leaves out when the torrent is added with no subfolder. Its pieces'
 * hashes are made up, so it's only for adding as already complete, never for checking or sharing, and
 * random, so another one of the same files is another torrent to qBittorrent.
 */
export async function temporaryTorrent(name: string, files: readonly { path: string; size: number }[]): Promise<TemporaryTorrent> {
  const total = files.reduce((sum, file) => sum + file.size, 0)
  const pieces = new Uint8Array(Math.ceil(total / PIECE_BYTES) * SHA1_BYTES)
  crypto.getRandomValues(pieces.subarray(0, SHA1_BYTES))
  const info = joined(
    bencode({
      name,
      files: files.map((file) => ({ length: file.size, path: file.path.split('/') })),
      'piece length': PIECE_BYTES,
      pieces,
      private: 1,
    }),
  )
  const edge = (text: string) => new TextEncoder().encode(text)
  return { hash: toHex(await digest('SHA-1', info)), bytes: joined([edge('d4:info'), info, edge('e')]) }
}
