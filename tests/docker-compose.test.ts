// docker-compose.yml is the install beside Umbrel's (#358): what the README and its guide tell people to download.
// What ties its services together is checked here, read with a YAML parser as Compose reads it: the
// scripts that set qBittorrent up on its first start and add FlareSolverr to Prowlarr, run in a shell,
// and the addresses, ports and mounts each service relies on in another. Starting it in Docker isn't: that needs the images and the
// network, so it's done by hand before a release (.claude/skills/release/checks.md).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { installWarning } from '../server/main.ts'
import { installMethod } from '../src/logic/installMethod.ts'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

interface Service {
  image?: string
  build?: string
  entrypoint?: string[]
  user?: string
  restart?: string
  depends_on?: string[]
  environment?: Record<string, string>
  ports?: string[]
  volumes?: string[]
  networks?: string[] | Record<string, { ipv4_address?: string } | null>
}

interface Compose {
  services: Record<string, Service>
  networks?: Record<string, { ipam?: { config?: { subnet?: string; ip_range?: string }[] } }>
}

const readCompose = (file: string): Compose => parse(readFileSync(join(ROOT, file), 'utf8')) as Compose
const compose = readCompose('docker-compose.yml')
const service = (name: string): Service => {
  const found = compose.services[name]
  if (!found) throw new Error(`docker-compose.yml has no ${name} service`)
  return found
}

/** The script qBittorrent's entrypoint runs, after the image's own init. */
const seedScript = (): string => {
  const entrypoint = service('qbittorrent').entrypoint ?? []
  // The image's entrypoint is tini, then /entrypoint.sh, which the script runs last.
  expect(entrypoint.slice(0, 5)).toEqual(['/sbin/tini', '-g', '--', '/bin/sh', '-c'])
  expect(entrypoint).toHaveLength(6)
  return entrypoint[5] ?? ''
}

/** A qBittorrent.conf as `[Section] Key=value` pairs, keyed `Section/Key`. */
const readConf = (text: string): Record<string, string> => {
  const values: Record<string, string> = {}
  let section = ''
  for (const line of text.split('\n')) {
    const header = /^\[(.+)\]$/.exec(line)
    if (header) section = header[1] ?? ''
    else if (line.includes('=')) values[`${section}/${line.slice(0, line.indexOf('='))}`] = line.slice(line.indexOf('=') + 1)
  }
  return values
}

const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

interface Start {
  /** A qBittorrent.conf already there. */
  existing?: string
  /** Who owns the downloads folder, as `stat -c %u:%g` says. */
  owner?: string
  /** The container's environment from Compose. */
  env?: Record<string, string>
}

/**
 * Runs the script as Compose hands it to the shell (`$$` turned into `$`), with /config moved into a
 * temporary folder and the image's entrypoint replaced by `env`, so what the script exports shows.
 * Returns the conf's path and the user the image would run qBittorrent as.
 */
const runSeed = ({ existing, owner = '1001:121', env = {} }: Start = {}): { conf: string; user: string } => {
  const folder = mkdtempSync(join(tmpdir(), 'kinopeer-seed-'))
  folders.push(folder)
  const conf = join(folder, 'qBittorrent/config/qBittorrent.conf')
  if (existing !== undefined) {
    execFileSync('mkdir', ['-p', dirname(conf)])
    writeFileSync(conf, existing)
  }
  // The image's busybox `stat`, answering only the call the script makes for the folder's owner
  // (macOS's own `stat` takes other options).
  const bin = join(folder, 'bin')
  execFileSync('mkdir', ['-p', bin])
  writeFileSync(join(bin, 'stat'), `#!/bin/sh\nif [ "$*" = "-c %u:%g /downloads" ]; then echo ${owner}; else exit 1; fi\n`, { mode: 0o755 })
  const script = seedScript().replaceAll('$$', '$')
  expect(script).toContain('/config/qBittorrent/config/qBittorrent.conf')
  expect(script.trimEnd().endsWith('exec /entrypoint.sh')).toBe(true)
  const shown = execFileSync('sh', ['-c', script.replaceAll('/config/qBittorrent/config', `${folder}/qBittorrent/config`).replace('exec /entrypoint.sh', 'exec env')], {
    env: { PATH: `${bin}:${process.env.PATH ?? ''}`, ...env },
    encoding: 'utf8',
  })
  const variable = (name: string) => shown.split('\n').find((line) => line.startsWith(`${name}=`))?.slice(name.length + 1)
  return { conf, user: `${variable('PUID') ?? ''}:${variable('PGID') ?? ''}` }
}

/** The qBittorrent.conf the seed script writes on a first start, as `readConf` reads it. */
const seededConf = (): Record<string, string> => readConf(readFileSync(runSeed().conf, 'utf8'))

/** Compose's environment for qBittorrent with nothing in `.env`: `${PUID:-}` is empty. */
const composeEnv = (): Record<string, string> =>
  Object.fromEntries(Object.entries(service('qbittorrent').environment ?? {}).map(([name, value]) => [name, String(value).replace(/^\$\{\w+:-\}$/, '')]))

/** An IPv4 address as a number. */
const ipv4 = (address: string): number => address.split('.').reduce((value, part) => value * 256 + Number(part), 0)

/** Whether `address` is in the IPv4 range `cidr` (`172.30.97.0/24`). */
const inRange = (address: string, cidr: string): boolean => {
  const [base = '', bits = '32'] = cidr.split('/')
  const size = 2 ** (32 - Number(bits))
  const start = ipv4(base) - (ipv4(base) % size)
  return ipv4(address) >= start && ipv4(address) < start + size
}

/** A port mapping's port inside the container: `"6881:6881/udp"` → 6881. */
const containerPort = (mapping: string): number => Number(mapping.split('/')[0]?.split(':').at(-1))

const kinopeerAddress = (): string | undefined => {
  const networks = service('kinopeer').networks
  return Array.isArray(networks) ? undefined : networks?.kinopeer?.ipv4_address
}

describe("qBittorrent's first start", () => {
  it('writes the settings the image would, with Kinopeer’s address let in without a password, new torrents under automatic management and each written where it stays', () => {
    expect(seededConf()).toEqual({
      'BitTorrent/Session\\DefaultSavePath': '/downloads',
      // So a category's folder is used (#794).
      'BitTorrent/Session\\DisableAutoTMMByDefault': 'false',
      'BitTorrent/Session\\Port': '6881',
      'BitTorrent/Session\\TempPath': '/downloads/temp',
      // Off on a new install (#808): a download is written where it stays.
      'BitTorrent/Session\\TempPathEnabled': 'false',
      'Meta/MigrationVersion': '9999',
      'WebUI/Port': '8080',
      'WebUI/AuthSubnetWhitelistEnabled': 'true',
      'WebUI/AuthSubnetWhitelist': `${kinopeerAddress()}/32`,
    })
  })

  it('leaves settings that exist alone', () => {
    const { conf } = runSeed({ existing: '[WebUI]\nPassword_PBKDF2=x\n' })

    expect(readFileSync(conf, 'utf8')).toBe('[WebUI]\nPassword_PBKDF2=x\n')
  })

  it('writes every $ as $$, which Compose hands to the shell as $ rather than read as its variable', () => {
    expect(seedScript().replaceAll('$$', '')).not.toContain('$')
  })
})

describe('Who qBittorrent runs as', () => {
  it('is the downloads folder’s owner, with nothing in .env', () => {
    expect(composeEnv()).toMatchObject({ PUID: '', PGID: '' })
    expect(runSeed({ owner: '1001:121', env: composeEnv() }).user).toBe('1001:121')
  })

  it('is 1000:1000 rather than root, for a folder root owns', () => {
    // One Docker made itself because it was missing, or any folder on Docker Desktop.
    expect(runSeed({ owner: '0:0', env: composeEnv() }).user).toBe('1000:1000')
    expect(runSeed({ owner: '0:121', env: composeEnv() }).user).toBe('1000:1000')
  })

  it('is PUID and PGID when .env sets them, each on its own', () => {
    expect(runSeed({ owner: '1001:121', env: { ...composeEnv(), PUID: '1234', PGID: '99' } }).user).toBe('1234:99')
    expect(runSeed({ owner: '1001:121', env: { ...composeEnv(), PUID: '1234' } }).user).toBe('1234:121')
    expect(runSeed({ owner: '1001:121', env: { ...composeEnv(), PGID: '99' } }).user).toBe('1001:99')
    // Rootless Docker and Podman show the person's own folder as root's.
    expect(runSeed({ owner: '0:0', env: { ...composeEnv(), PUID: '0', PGID: '0' } }).user).toBe('0:0')
  })
})

describe('Kinopeer’s place on the network', () => {
  const range = compose.networks?.kinopeer?.ipam?.config?.[0] ?? {}

  it('is a fixed address in the network’s fixed range', () => {
    const address = kinopeerAddress() ?? ''

    expect(range.subnet).toMatch(/^\d+\.\d+\.\d+\.0\/24$/)
    expect(inRange(address, range.subnet ?? '')).toBe(true)
    // Not the range's own address, Docker's gateway (its first) or its broadcast address.
    expect(address).not.toMatch(/\.(0|1|255)$/)
  })

  it('is outside the range Docker gives the other containers their addresses from', () => {
    // Otherwise a recreated container could take it, Kinopeer wouldn't start, and that container
    // would get into qBittorrent without a password.
    const address = kinopeerAddress() ?? ''

    expect(range.ip_range).toMatch(/^\d+\.\d+\.\d+\.\d+\/\d+$/)
    expect(inRange(range.ip_range?.split('/')[0] ?? '', range.subnet ?? '')).toBe(true)
    expect(inRange(address, range.ip_range ?? '')).toBe(false)
  })

  it('is the network the other services are on', () => {
    for (const name of ['qbittorrent', 'prowlarr', 'flaresolverr', 'prowlarr-setup']) expect(service(name).networks).toEqual(['kinopeer'])
  })
})

describe('Kinopeer’s environment', () => {
  const environment = service('kinopeer').environment ?? {}

  it('names qBittorrent at the port its first start sets', () => {
    expect(environment.QBITTORRENT_URL).toBe(`http://qbittorrent:${seededConf()['WebUI/Port']}`)
  })

  it('names Prowlarr at the port its image listens at', () => {
    const published = (service('prowlarr').ports ?? []).map(containerPort)

    expect(environment.PROWLARR_URL).toBe('http://prowlarr:9696')
    expect(published).toEqual([9696])
  })

  it('reads Prowlarr’s key from its config folder, mounted read-only', () => {
    const configVolume = (service('prowlarr').volumes ?? []).find((volume) => volume.endsWith(':/config'))?.split(':')[0]

    expect(environment.PROWLARR_CONFIG_XML).toBe('/prowlarr/config.xml')
    expect(service('kinopeer').volumes).toContain(`${configVolume}:/prowlarr:ro`)
  })

  it('says the install is Compose, a value the server knows', () => {
    expect(installMethod(environment.KINOPEER_INSTALL)).toBe('compose')
    expect(installWarning(environment)).toBeUndefined()
  })
})

describe("qBittorrent's ports", () => {
  it('offer the web UI at the port qBittorrent itself listens at, since it refuses an address with another', () => {
    // The line is a comment until the person uncomments it, so it's read as they'd leave it.
    const uncommented = readFileSync(join(ROOT, 'docker-compose.yml'), 'utf8').replace(/^( +)# (- "\d+:\d+")$/m, '$1$2')
    const webUi = `${seededConf()['WebUI/Port']}:${seededConf()['WebUI/Port']}`

    expect((parse(uncommented) as Compose).services.qbittorrent?.ports).toEqual(['6881:6881', '6881:6881/udp', webUi])
    // The image writes this one over the settings' port.
    expect(service('qbittorrent').environment).not.toHaveProperty('QBT_WEBUI_PORT')
  })

  it('publish the peers’ port, not the web UI, which lets Kinopeer’s address in without a password', () => {
    expect((service('qbittorrent').ports ?? []).map(containerPort)).toEqual([6881, 6881])
    expect(seededConf()['BitTorrent/Session\\Port']).toBe('6881')
  })
})

interface Step {
  name?: string
  uses?: string
  run?: string
  with?: Record<string, unknown>
}

/** The release workflow's step that `match` picks, read with the YAML parser. */
const releaseStep = (match: (step: Step) => boolean): Step => {
  const workflow = parse(readFileSync(join(ROOT, '.github/workflows/release.yml'), 'utf8')) as { jobs: Record<string, { steps?: Step[] }> }
  const step = Object.values(workflow.jobs)
    .flatMap((job) => job.steps ?? [])
    .find(match)
  if (!step) throw new Error('release.yml has no such step')
  return step
}

describe("Kinopeer's image", () => {
  it('is the newest release of the version’s major, which the release workflow tags', () => {
    const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }
    const tags = String(releaseStep((step) => step.uses?.startsWith('docker/metadata-action@') ?? false).with?.tags ?? '')

    expect(service('kinopeer').image).toBe(`ghcr.io/kinopeer/kinopeer:${version.split('.')[0]}`)
    // The metadata action's tags, one per line.
    expect(tags.split('\n').map((line) => line.trim())).toContain('type=semver,pattern={{major}}')
  })

  it('comes with the file, attached to each GitHub Release, which the README downloads', () => {
    const run = releaseStep((step) => step.name === 'Create the GitHub Release').run ?? ''
    // The shell command's words: the files after the options are the release's assets.
    const create = run.split('\n').find((line) => line.trim().startsWith('gh release create')) ?? ''

    expect(create.trim().split(/\s+/)).toContain('docker-compose.yml')
  })

  it('is built from the checkout with scripts/docker-compose.build.yml', () => {
    expect(readCompose('scripts/docker-compose.build.yml').services.kinopeer).toEqual({ build: '.', image: 'kinopeer:local' })
  })
})

describe('The downloads folder, by default in the checkout when the build is checked', () => {
  // `${DOWNLOADS_DIR:-./downloads}`: the folder qBittorrent downloads into, by default.
  const folder = (service('qbittorrent').volumes ?? []).find((volume) => volume.endsWith(':/downloads'))?.match(/:-\.\/([^}]+)\}/)?.[1]

  it('stays out of the image’s build context', () => {
    const ignored = readFileSync(join(ROOT, '.dockerignore'), 'utf8').split('\n').map((line) => line.trim())

    expect(folder).toBe('downloads')
    expect(ignored).toContain(folder)
  })

  it('stays out of Stryker’s sandbox', async () => {
    // By its URL, since the config is plain JavaScript without types.
    const { default: stryker } = (await import(pathToFileURL(join(ROOT, 'scripts/mutants/stryker.config.mjs')).href)) as { default: { ignorePatterns: string[] } }

    expect(stryker.ignorePatterns).toContain(`/${folder}`)
  })
})

/** The script prowlarr-setup runs, which adds FlareSolverr to Prowlarr once. */
const flareScript = (): string => {
  const entrypoint = service('prowlarr-setup').entrypoint ?? []
  expect(entrypoint.slice(0, 2)).toEqual(['/bin/sh', '-c'])
  expect(entrypoint).toHaveLength(3)
  return entrypoint[2] ?? ''
}

/**
 * Prowlarr's API as the script calls it through curl, a shell script in curl's place (a process per
 * call, so a shell's start rather than Node's: the script makes up to 180 of them). It writes each
 * call's arguments down for `runFlare` to read, answers from a state folder as Prowlarr does, JSON
 * indented by two spaces and a tag that exists as it is, and fails as `curl -sS --fail-with-body`
 * does, its message on stderr: 7 while the `down` file counts (nothing answers), 22 with Prowlarr's
 * answer on stdout for the tag while the `refuse-tag` file counts and for a proxy while the
 * `refuse-proxy` file counts (Prowlarr's check of FlareSolverr failing), and 22 for any other call. The script never passes
 * `-o`: every answer goes to stdout.
 */
const FAKE_PROWLARR = String.raw`#!/bin/sh
cd "$FAKE_STATE"
printf '%s\037' "$@" >> calls
printf '\036' >> calls
down=$(cat down)
if [ "$down" -gt 0 ]; then
  echo $((down - 1)) > down
  echo 'curl: (7) Failed to connect to prowlarr port 9696: Connection refused' >&2
  exit 7
fi
method=GET; data=; url=
while [ $# -gt 0 ]; do
  case "$1" in
    -X) method=$2; shift ;;
    -d) data=$2; shift ;;
    -H|--max-time) shift ;;
    -*) ;;
    *) url=$1 ;;
  esac
  shift
done
case "$method $url" in
  'GET '*/api/v1/indexerproxy) cat proxies ;;
  'POST '*/api/v1/tag)
    refuse=$(cat refuse-tag)
    if [ "$refuse" -gt 0 ]; then
      echo $((refuse - 1)) > refuse-tag
      printf '{\n  "message": "Database is locked"\n}'
      echo 'curl: (22) The requested URL returned error: 500' >&2
      exit 22
    fi
    [ -f tag ] || printf '{\n  "label": "flaresolverr",\n  "id": 4\n}' > tag
    cat tag ;;
  'POST '*/api/v1/indexerproxy)
    refuse=$(cat refuse-proxy)
    if [ "$refuse" -gt 0 ]; then
      echo $((refuse - 1)) > refuse-proxy
      printf '[\n  {\n    "errorMessage": "Unable to connect to proxy"\n  }\n]'
      echo 'curl: (22) The requested URL returned error: 400' >&2
      exit 22
    fi
    printf '%s\036' "$data" >> posted
    printf '{\n  "id": 9\n}' ;;
  *) echo 'curl: (22) The requested URL returned error: 404' >&2; exit 22 ;;
esac
`

interface FlareStart {
  /** Prowlarr's config.xml, or none yet. */
  configXml?: string
  /** The marker of an earlier run is there. */
  marker?: boolean
  /** Indexer proxies Prowlarr already has. */
  proxies?: object[]
  /** How many calls nothing answers before Prowlarr does. */
  down?: number
  /** How many times Prowlarr fails to make the tag. */
  refuseTag?: number
  /** How many times Prowlarr refuses the proxy, as it does while FlareSolverr doesn't answer its check. */
  refuseProxy?: number
  /** How many seconds `date` moves on with each call: the script asks it once, then after each try. */
  secondsPerTry?: number
}

interface Call {
  method: string
  url: string
  headers: string[]
  data?: string
}

/** A call's curl arguments as the call. */
const readCall = (args: string[]): Call => {
  const call: Call = { method: 'GET', url: '', headers: [] }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    const next = () => args[++i] ?? ''
    if (arg === '-H') call.headers.push(next())
    else if (arg === '-X') call.method = next()
    else if (arg === '-d') call.data = next()
    else if (arg === '--max-time') next()
    else if (!arg.startsWith('-')) call.url = arg
  }
  return call
}

interface Proxy {
  name: string
  implementation: string
  configContract: string
  tags: number[]
  fields: { name: string; value: unknown }[]
}

const CONFIG_XML = '<Config>\n  <Port>9696</Port>\n  <ApiKey>0123abcd</ApiKey>\n</Config>\n'

/**
 * Runs the script as Compose hands it to the shell, with /config and the script's log moved into a
 * temporary folder of the run's own, curl answered by `FAKE_PROWLARR`, sleep doing nothing and
 * `date +%s` a clock from 0 that moves `secondsPerTry` with each call.
 */
const runFlare = ({ configXml = CONFIG_XML, marker = false, proxies = [], down = 0, refuseTag = 0, refuseProxy = 0, secondsPerTry = 1 }: FlareStart = {}) => {
  const folder = mkdtempSync(join(tmpdir(), 'kinopeer-flare-'))
  folders.push(folder)
  const config = join(folder, 'config')
  const state = join(folder, 'state')
  const bin = join(folder, 'bin')
  for (const dir of [config, state, bin]) execFileSync('mkdir', ['-p', dir])
  if (configXml) writeFileSync(join(config, 'config.xml'), configXml)
  if (marker) writeFileSync(join(config, 'kinopeer-flaresolverr-added'), '')
  writeFileSync(join(state, 'proxies'), JSON.stringify(proxies, null, 2))
  writeFileSync(join(state, 'down'), String(down))
  writeFileSync(join(state, 'refuse-tag'), String(refuseTag))
  writeFileSync(join(state, 'refuse-proxy'), String(refuseProxy))
  writeFileSync(join(bin, 'curl'), FAKE_PROWLARR, { mode: 0o755 })
  writeFileSync(join(bin, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  writeFileSync(join(state, 'clock'), '0')
  writeFileSync(join(bin, 'date'), `#!/bin/sh\nnow=$(cat "$FAKE_STATE/clock")\necho $((now + ${secondsPerTry})) > "$FAKE_STATE/clock"\necho "$now"\n`, { mode: 0o755 })
  const script = flareScript().replaceAll('$$', '$')
  expect(script).toContain('/config/config.xml')
  expect(script).toContain('/tmp/prowlarr-setup.log')
  let status = 0
  let stderr = ''
  try {
    execFileSync('sh', ['-c', script.replaceAll('/config/', `${config}/`).replace('/tmp/prowlarr-setup.log', `${folder}/prowlarr-setup.log`)], {
      env: { PATH: `${bin}:${process.env.PATH ?? ''}`, FAKE_STATE: state },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (error) {
    status = (error as { status: number }).status
    stderr = String((error as { stderr: string }).stderr)
  }
  const records = (name: string) => (existsSync(join(state, name)) ? readFileSync(join(state, name), 'utf8').split('\x1e').slice(0, -1) : [])
  const posted = records('posted').map((data) => JSON.parse(data) as Proxy)
  return {
    status,
    stderr,
    marked: existsSync(join(config, 'kinopeer-flaresolverr-added')),
    calls: records('calls').map((record) => readCall(record.split('\x1f').slice(0, -1))),
    proxies: [...(proxies as Proxy[]), ...posted],
    /** The tag Prowlarr made, if asked to. */
    tagged: existsSync(join(state, 'tag')),
  }
}

describe('FlareSolverr in Prowlarr', () => {
  it('is added on the first start as an indexer proxy with the flaresolverr tag, and marked as done', () => {
    const run = runFlare()

    expect(run.status).toBe(0)
    expect(run.calls.find((call) => call.url.endsWith('/api/v1/tag'))).toMatchObject({ method: 'POST', data: '{"label":"flaresolverr"}' })
    expect(run.proxies).toHaveLength(1)
    expect(run.proxies[0]).toMatchObject({ name: 'FlareSolverr', implementation: 'FlareSolverr', configContract: 'FlareSolverrSettings', tags: [4] })
    expect(run.marked).toBe(true)
  })

  it('points at the FlareSolverr service, at the port its image listens at, with Prowlarr’s default timeout', () => {
    const fields = Object.fromEntries((runFlare().proxies[0]?.fields ?? []).map((field) => [field.name, field.value]))

    // FlareSolverr listens at 8191 (its README's PORT); Prowlarr's own default timeout is 60 seconds.
    expect(fields).toEqual({ host: 'http://flaresolverr:8191/', requestTimeout: 60 })
    expect(compose.services.flaresolverr).toBeDefined()
  })

  it('calls Prowlarr where Kinopeer does, with the key from its config.xml', () => {
    const { calls } = runFlare()
    const prowlarr = service('kinopeer').environment?.PROWLARR_URL ?? ''

    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      expect(call.url.startsWith(`${prowlarr}/api/v1/`)).toBe(true)
      expect(call.headers).toContain('X-Api-Key: 0123abcd')
    }
  })

  it('isn’t added again once marked, so a proxy deleted in Prowlarr stays deleted', () => {
    const run = runFlare({ marker: true })

    expect(run.status).toBe(0)
    expect(run.calls).toEqual([])
    expect(run.proxies).toEqual([])
  })

  it('leaves a FlareSolverr proxy already in Prowlarr as it is, and marks it as done', () => {
    const own = { id: 1, name: 'Mine', implementation: 'FlareSolverr', tags: [9], fields: [{ name: 'host', value: 'http://elsewhere:8191/' }] }
    const run = runFlare({ proxies: [own] })

    expect(run.status).toBe(0)
    expect(run.proxies).toEqual([own])
    expect(run.tagged).toBe(false)
    expect(run.marked).toBe(true)
  })

  it('leaves another proxy named FlareSolverr as it is, since Prowlarr takes no second one by that name', () => {
    const own = { id: 1, name: 'flaresolverr', implementation: 'Http', tags: [] }
    const run = runFlare({ proxies: [own] })

    expect(run.status).toBe(0)
    expect(run.proxies).toEqual([own])
    expect(run.tagged).toBe(false)
    expect(run.marked).toBe(true)
  })

  it('adds it beside another kind of proxy', () => {
    const run = runFlare({ proxies: [{ id: 1, name: 'Socks', implementation: 'Socks5', tags: [] }] })

    expect(run.proxies.map((proxy) => proxy.implementation)).toEqual(['Socks5', 'FlareSolverr'])
  })

  it('waits for Prowlarr to answer, then adds it once', () => {
    const run = runFlare({ down: 5 })

    expect(run.status).toBe(0)
    expect(run.proxies).toHaveLength(1)
    expect(run.tagged).toBe(true)
  })

  it('waits for Prowlarr’s config.xml, which it writes on its first start', () => {
    const run = runFlare({ configXml: '', secondsPerTry: 50 })

    // No key within five minutes, so no call either.
    expect(run.status).toBe(1)
    expect(run.calls).toEqual([])
    expect(run.stderr).toContain("Prowlarr's config.xml has no API key yet.")
    expect(run.marked).toBe(false)
  })

  it('waits for FlareSolverr, which Prowlarr checks before it takes the proxy, then adds it once', () => {
    const run = runFlare({ refuseProxy: 3 })

    expect(run.status).toBe(0)
    expect(run.proxies).toHaveLength(1)
    expect(run.calls.filter((call) => call.method === 'POST' && call.url.endsWith('/indexerproxy'))).toHaveLength(4)
    expect(run.marked).toBe(true)
  })

  it('gives up once five minutes have passed, unmarked, saying what the last try met', () => {
    // 50 seconds a try: the deadline is at 300, which the sixth failure reaches.
    const run = runFlare({ down: 1000, secondsPerTry: 50 })

    expect(run.status).toBe(1)
    expect(run.calls).toHaveLength(6)
    expect(run.stderr).toContain("FlareSolverr isn't in Prowlarr yet")
    expect(run.stderr).toContain('curl: (7) Failed to connect to prowlarr port 9696')
    expect(run.marked).toBe(false)
    expect(run.proxies).toEqual([])
  })

  it('posts no proxy without the tag, which no indexer could then share, and tries again', () => {
    const run = runFlare({ refuseTag: 1000, secondsPerTry: 50 })

    // A proxy with no tag reaches no indexer, and the marker would keep it that way.
    expect(run.status).toBe(1)
    // Each of the six tries until the deadline asks for the tag again.
    expect(run.calls.filter((call) => call.method === 'POST' && call.url.endsWith('/tag'))).toHaveLength(6)
    expect(run.stderr).toContain("FlareSolverr isn't in Prowlarr yet")
    expect(run.stderr).toContain('curl: (22) The requested URL returned error: 500')
    expect(run.proxies).toEqual([])
    expect(run.calls.filter((call) => call.method === 'POST' && call.url.endsWith('/indexerproxy'))).toEqual([])
    expect(run.marked).toBe(false)
  })

  it('adds it once Prowlarr makes the tag', () => {
    const run = runFlare({ refuseTag: 2 })

    expect(run.status).toBe(0)
    expect(run.proxies[0]?.tags).toEqual([4])
    expect(run.marked).toBe(true)
  })

  it('says why Prowlarr refused the proxy when it gives up', () => {
    const run = runFlare({ refuseProxy: 1000, secondsPerTry: 50 })

    expect(run.status).toBe(1)
    expect(run.stderr).toContain('"errorMessage": "Unable to connect to proxy"')
    expect(run.marked).toBe(false)
  })

  it('is started again by Docker twice after it gives up, and not once it’s done', () => {
    // on-failure:2: a run that exits 1 is restarted twice, then left until the next docker compose up;
    // one that exits 0, the marked one, isn't.
    expect(service('prowlarr-setup').restart).toBe('on-failure:2')
  })

  it('writes every $ as $$, which Compose hands to the shell as $ rather than read as its variable', () => {
    expect(flareScript().replaceAll('$$', '')).not.toContain('$')
  })

  it('runs on Prowlarr’s image, as Prowlarr’s user, in Prowlarr’s config folder', () => {
    const prowlarr = service('prowlarr')
    const setup = service('prowlarr-setup')
    const configVolume = (prowlarr.volumes ?? []).find((volume) => volume.endsWith(':/config'))

    expect(setup.image).toBe(prowlarr.image)
    expect(setup.user).toBe(`${prowlarr.environment?.PUID}:${prowlarr.environment?.PGID}`)
    expect(setup.volumes).toEqual([configVolume])
    expect(setup.depends_on).toEqual(['prowlarr', 'flaresolverr'])
  })
})
