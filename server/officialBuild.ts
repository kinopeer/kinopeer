import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { OFFICIAL_BUILD_TAG } from '../src/logic/telemetryConfig.ts'

/**
 * Whether the build in `root` is an official one, a release's or an edge build's, whose page and server
 * send telemetry (#838): its index.html carries the mark `officialBuildPlugin` (vite.config.ts) puts
 * there. One that can't be read isn't, so the server sends nothing.
 */
export async function isOfficialBuild(root: string): Promise<boolean> {
  return (await readFile(join(root, 'index.html'), 'utf8').catch(() => '')).includes(OFFICIAL_BUILD_TAG)
}
