import { createHash } from 'node:crypto'
import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * qBittorrent's download folder, which scripts/test-smoke-webui.sh mounts at the same path here, so
 * a journey puts a torrent's files there and sees what's left of them.
 */
export const DOWNLOADS = '/downloads'

const PIECE = 64 * 1024

/** A torrent whose files a journey writes to disk whole: its info hash and .torrent, and each file's bytes by its path. */
export interface DiskTorrent {
  name: string
  hash: string
  torrent: Buffer
  files: Record<string, Buffer>
}

/** Bencode, in latin1 so a string's length is its bytes'. */
function bencode(value: unknown): string {
  if (typeof value === 'number') return `i${value}e`
  if (typeof value === 'string') return `${value.length}:${value}`
  if (Array.isArray(value)) return `l${value.map(bencode).join('')}e`
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1))
  return `d${entries.map(([key, item]) => bencode(key) + bencode(item)).join('')}e`
}

const sha1 = (bytes: Buffer) => createHash('sha1').update(bytes)

/** A torrent of these files (their sizes in bytes, by their names in its folder), its pieces hashed for real, so a recheck reads them as qBittorrent's own. */
export function diskTorrent(name: string, sizes: Record<string, number>): DiskTorrent {
  const contents = Object.entries(sizes).map(([path, size], index) => ({ path, bytes: Buffer.alloc(size, `${name} ${index} `) }))
  const whole = Buffer.concat(contents.map((file) => file.bytes))
  const pieces = Array.from({ length: Math.ceil(whole.length / PIECE) }, (_, index) => sha1(whole.subarray(index * PIECE, (index + 1) * PIECE)).digest().toString('latin1'))
  const info = {
    name,
    'piece length': PIECE,
    pieces: pieces.join(''),
    files: contents.map((file) => ({ length: file.bytes.length, path: [file.path] })),
  }
  return {
    name,
    hash: sha1(Buffer.from(bencode(info), 'latin1')).digest('hex'),
    torrent: Buffer.from(bencode({ info }), 'latin1'),
    files: Object.fromEntries(contents.map((file) => [file.path, file.bytes])),
  }
}

/** Puts these files in a folder of qBittorrent's downloads, which it can write to whatever user it runs as. */
export async function writeFiles(folder: string, files: Record<string, Buffer>): Promise<void> {
  const path = join(DOWNLOADS, folder)
  await mkdir(path, { recursive: true })
  await chmod(path, 0o777)
  for (const [name, bytes] of Object.entries(files)) {
    await writeFile(join(path, name), bytes)
    await chmod(join(path, name), 0o666)
  }
}

/**
 * The path in it of every file under a folder of qBittorrent's downloads, sorted. Names alone: while
 * qBittorrent moves or deletes files, one listed here may be gone by the time it's read.
 */
export async function filesIn(folder: string): Promise<string[]> {
  const path = join(DOWNLOADS, folder)
  const found = (await readdir(path, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile())
  return found.map((entry) => join(entry.parentPath, entry.name).slice(path.length + 1)).sort()
}

/** What one file in a folder of qBittorrent's downloads holds, once qBittorrent is done with it. */
export const readFrom = (folder: string, name: string) => readFile(join(DOWNLOADS, folder, name))

export const removeFolder = (folder: string) => rm(join(DOWNLOADS, folder), { recursive: true, force: true })
