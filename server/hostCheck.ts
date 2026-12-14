import type { IncomingHttpHeaders } from 'node:http'
import type { NotifyLanguage } from '../src/api/settings/types.ts'
import en from './locales/en.json' with { type: 'json' }
import ru from './locales/ru.json' with { type: 'json' }
import type { Middleware } from './prowlarr.ts'

/**
 * The host names Kinopeer's server answers at (#356). A page whose own host name an attacker
 * points at Kinopeer's address (DNS rebinding) is same-origin with it, so the browser lets it send
 * the `X-Kinopeer` header and read the answers; what tells it apart is the `Host` it sends, its own
 * name. So the server answers only for names such a page can't have: names no public DNS answers
 * for, which an attacker can't register (`isPrivateHost`), and the ones `KINOPEER_ALLOWED_HOSTS`
 * adds, such as a reverse proxy's domain, with the ones saved from Settings (#745).
 */
export interface AllowedHosts {
  /** `*`: every host name, for a server behind a sign-in proxy that does this already (Umbrel's). */
  any: boolean
  /** Names allowed as written. */
  names: string[]
  /** Domains whose names are allowed, each with its leading dot: `.example.com`. */
  domains: string[]
}

/**
 * Suffixes of names that public DNS never answers for: `localhost` (browsers resolve it themselves),
 * mDNS's `.local`, Tor's `.onion` (RFC 6761, 6762, 7686), `.home.arpa` for home networks (RFC 8375)
 * and `.internal`, which ICANN reserved for private use in 2024. Not `.lan`, `.home` or `.box`:
 * routers use them, but they aren't reserved, and `.box` is a public TLD.
 */
const PRIVATE_SUFFIXES = ['.localhost', '.local', '.onion', '.home.arpa', '.internal']

/**
 * Reads `KINOPEER_ALLOWED_HOSTS`: host names separated by commas or spaces, `.example.com` (or
 * `*.example.com`) for a domain and every name under it, `*` for any. A port or a trailing dot is
 * ignored, and a name in another script is taken in its ASCII form, as browsers send it. What isn't
 * a host name (a URL with a path, say) goes to `invalid` as written, and a domain of one label to
 * `tooBroad` as read (`.LAN:80` as `.lan`), both for a warning at startup.
 */
export function allowedHosts(value: string | undefined): { allowed: AllowedHosts; invalid: string[]; tooBroad: string[] } {
  const allowed: AllowedHosts = { any: false, names: [], domains: [] }
  const invalid: string[] = []
  const tooBroad: string[] = []
  for (const entry of (value ?? '').split(/[\s,]+/).filter(Boolean)) {
    if (entry === '*') {
      allowed.any = true
      continue
    }
    const domain = /^\*?\./.exec(entry)
    const name = hostName(domain ? entry.slice(domain[0].length) : entry)
    if (!name || name.startsWith('.') || name.includes('*')) invalid.push(entry)
    // A domain of one label (`.com`) would let in every name under a public suffix; one a router
    // uses (`.lan`) is listed name by name. Kept as read, for the warning's hint.
    else if (domain && !name.includes('.')) tooBroad.push(`.${name}`)
    else if (domain) allowed.domains.push(`.${name}`)
    else allowed.names.push(name)
  }
  return { allowed, invalid, tooBroad }
}

/** What the server warns about at startup: the entries of `KINOPEER_ALLOWED_HOSTS` it ignores, and why. */
export function allowedHostsWarning(value: string | undefined): string | undefined {
  const { invalid, tooBroad } = allowedHosts(value)
  const warnings = [
    invalid.length ? `not host names, ignored: ${invalid.join(', ')}` : '',
    tooBroad.length ? `domains of one label are too broad, ignored: ${tooBroad.map(tooBroadHint).join(', ')}` : '',
  ].filter(Boolean)
  return warnings.length ? `KINOPEER_ALLOWED_HOSTS: ${warnings.join('; ')}` : undefined
}

/** A too-broad domain (`.lan`, as read) with what to do instead: list its names, unless the check answers them by default. */
function tooBroadHint(domain: string): string {
  const example = `kinopeer${domain}`
  return isPrivateHost(example) ? `${domain} (its names are allowed already)` : `${domain} (list its names instead, such as ${example})`
}

/**
 * The host name a `Host` header (or an allowed entry) names, as the URL parser reads it: lowercase,
 * ASCII, an IPv4 address in its usual form, an IPv6 one in brackets, with no port or trailing dot.
 * Undefined for what isn't one alone, such as a value with a path or a login.
 */
export function hostName(value: string): string | undefined {
  let url: URL
  try {
    url = new URL(`http://${value}`)
  } catch {
    return undefined
  }
  if (url.pathname !== '/' || url.username || url.password || url.search || url.hash) return undefined
  return url.hostname.replace(/\.$/, '') || undefined
}

/** Whether a page can have `name` (from `hostName`) only on the person's own machine or network. */
export function isPrivateHost(name: string): boolean {
  // An address isn't a name DNS can point elsewhere. The URL parser reads a name whose last label is
  // a number as an IPv4 address, so only an address has this form.
  if (/^\d+\.\d+\.\d+\.\d+$/.test(name)) return true
  // A name of one label (`nas`, a Docker service's) only the network's own DNS answers for: public
  // DNS has no addresses for top-level domains. An IPv6 address in brackets has no dot either.
  if (!name.includes('.')) return true
  return PRIVATE_SUFFIXES.some((suffix) => name.endsWith(suffix))
}

/** Whether Kinopeer answers a request that names the host `value` (a `Host` header's value). */
export function isAllowedHost(value: string | undefined, allowed: AllowedHosts): boolean {
  if (allowed.any) return true
  const name = value === undefined ? undefined : hostName(value)
  if (!name) return false
  return isPrivateHost(name) || allowed.names.includes(name) || allowed.domains.some((domain) => `.${name}`.endsWith(domain))
}

/**
 * The first host a request names that Kinopeer doesn't answer at, or undefined when it answers it:
 * its `Host` and, when a proxy in front added one, each host in `X-Forwarded-Host`. The latter
 * can't let a request through that its `Host` doesn't, since every one must be allowed, while it
 * catches a proxy that sends the upstream's address as `Host` and the page's name in it. A proxy
 * that sends neither the page's `Host` nor `X-Forwarded-Host` (nginx's default) hides the name, and
 * the check sees only the upstream's, which it allows if the proxy works at all: there only the
 * proxy can refuse a rebound name (nginx: a catch-all `default_server` that returns 444).
 */
export function refusedHost(headers: IncomingHttpHeaders, allowed: AllowedHosts): string | undefined {
  const forwarded = String(headers['x-forwarded-host'] ?? '')
    .split(',')
    .map((host) => host.trim())
    .filter(Boolean)
  const hosts = [headers.host, ...forwarded]
  for (const host of hosts) if (!isAllowedHost(host, allowed)) return host ?? ''
  return undefined
}

/** Both lists at once: every name and domain of either, and any host when either says so. */
export function mergeAllowed(a: AllowedHosts, b: AllowedHosts): AllowedHosts {
  return { any: a.any || b.any, names: [...a.names, ...b.names], domains: [...a.domains, ...b.domains] }
}

/**
 * Why Settings can't take an entry (#745): it isn't one host name or domain (`*` included, which
 * only the environment may set), it's a domain of fewer than three labels (`.lan`, `.duckdns.org`,
 * `.ts.net`), or the check answers it already by default.
 */
export type HostEntryRefusal = 'invalid-host' | 'too-broad' | 'always-allowed'

/**
 * One entry of Settings' allowed addresses (#745), as `allowedHosts` reads the variable's: a name in
 * its ASCII form, lowercase, without a port (`kinopeer.example.com`), or a domain with its leading
 * dot (`.tail1234.ts.net`); or why it can't be one.
 */
export function hostEntry(value: unknown): { entry: string } | { refusal: HostEntryRefusal } {
  const text = typeof value === 'string' ? value.trim() : ''
  // One entry, not a list, and never every host.
  if (!text || text === '*' || /[\s,]/.test(text)) return { refusal: 'invalid-host' }
  const { allowed, invalid, tooBroad } = allowedHosts(text)
  if (invalid.length) return { refusal: 'invalid-host' }
  // `.local`'s names are allowed already, as the startup's warning says (`tooBroadHint`).
  if (tooBroad.length) return { refusal: isPrivateHost(`kinopeer${tooBroad[0]}`) ? 'always-allowed' : 'too-broad' }
  const domain = allowed.domains[0]
  const entry = domain ?? allowed.names[0]
  // The names under `.local` or `.internal` are allowed already, and a name of its own may be one.
  if (isPrivateHost(domain ? `kinopeer${domain}` : entry)) return { refusal: 'always-allowed' }
  // Under a domain of two labels anyone may get a name: a dynamic DNS's, a hosting's, Tailscale's
  // own `.ts.net`, a country's `.co.uk`. The variable takes one, for a domain of the owner's own;
  // Settings, a tap from a refused name, doesn't. A shared domain of three labels gets through.
  if (domain && domain.split('.').length < 4) return { refusal: 'too-broad' }
  return { entry }
}

/**
 * The entries saved from Settings (`StoredSettings.allowedHosts`), each read again, so a hand-edited
 * settings.json can't let in what Settings wouldn't take, `*` above all.
 */
export function savedHosts(saved: unknown): string[] {
  if (!Array.isArray(saved)) return []
  const entries = saved.map(hostEntry).flatMap((read) => ('entry' in read ? [read.entry] : []))
  return [...new Set(entries)]
}

/** The saved entries as the check reads them. */
export function savedAllowed(saved: unknown): AllowedHosts {
  return allowedHosts(savedHosts(saved).join(' ')).allowed
}

/** How many refused names the server remembers, and for how long, for Settings to offer (#745). */
export const REFUSED_KEPT = 5
export const REFUSED_KEEP_MS = 24 * 60 * 60 * 1000

/** A name the check refused, and when (ms since the epoch). */
export interface RefusedHost {
  name: string
  at: number
}

/**
 * The last names the check refused (#745), in memory only, newest first, each once: Settings offers
 * them, so a person who opened Kinopeer at a long Tailscale name doesn't type it. Only names Settings
 * could take, and at most `REFUSED_KEPT`, so a flood of made-up names pushes the person's own out at
 * worst and costs nothing.
 */
export class RefusedHosts {
  private entries: RefusedHost[] = []
  private readonly now: () => number

  constructor(now: () => number = Date.now) {
    this.now = now
  }

  record(name: string): void {
    const read = hostEntry(name)
    if (!('entry' in read)) return
    this.entries = [{ name: read.entry, at: this.now() }, ...this.entries.filter((refused) => refused.name !== read.entry)].slice(0, REFUSED_KEPT)
  }

  /** The names refused within `REFUSED_KEEP_MS`, newest first. */
  list(): RefusedHost[] {
    const since = this.now() - REFUSED_KEEP_MS
    return this.entries.filter((refused) => refused.at >= since)
  }
}

/**
 * Refuses a request for a host Kinopeer doesn't answer at with a 403 and a text a person who opened
 * Kinopeer at a name not allowed yet can act on, in the language their browser asks for first; the
 * rest goes on. After the security headers, so the refusal carries them, and before every other
 * route. `allowed` is read on every request, so an address saved from Settings applies at once;
 * `refused` remembers the names it refused.
 */
export function hostCheck(allowed: AllowedHosts | (() => AllowedHosts), refused?: RefusedHosts): Middleware {
  return (request, response, next) => {
    const host = refusedHost(request.headers, typeof allowed === 'function' ? allowed() : allowed)
    if (host === undefined) return next()
    // A host it can't read can't go into the variable either: the text for no host says what to set.
    const name = hostName(host) ?? ''
    if (openedAsPage(request.headers)) refused?.record(name)
    response.statusCode = 403
    response.setHeader('Content-Type', 'text/plain; charset=utf-8')
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('Vary', 'Accept-Language')
    response.end(refusal(name, refusalLanguage(request.headers['accept-language'])))
  }
}

/**
 * Whether the browser says the request opens a page in a tab (`Sec-Fetch-Dest: document`, which
 * only a tab's navigation has and a page can't set): the name a person opened Kinopeer at. A rebound page's own requests (fetch, images, frames)
 * aren't, so they don't put the attacker's name in Settings' list; a browser that sends neither
 * header puts nothing there.
 */
function openedAsPage(headers: IncomingHttpHeaders): boolean {
  return headers['sec-fetch-dest'] === 'document'
}

const TEXTS: Record<NotifyLanguage, typeof en> = { en, ru }

/**
 * The language of the refusal: the first of the server's (`en`, `ru`) that `Accept-Language` asks
 * for, by its weights, English when it asks for neither or there's none.
 */
export function refusalLanguage(header: string | undefined): NotifyLanguage {
  const asked = (header ?? '')
    .split(',')
    .map((part) => {
      const [tag = '', ...params] = part.split(';')
      const q = params.map((param) => /^\s*q=([\d.]+)\s*$/.exec(param)?.[1]).find(Boolean)
      return { language: tag.trim().toLowerCase().split('-')[0], q: q === undefined ? 1 : Number(q) }
    })
    .filter(({ q }) => q > 0)
    // A stable sort, so tags of the same weight keep the header's order.
    .sort((a, b) => b.q - a.q)
  const found = asked.find(({ language }) => language === 'en' || language === 'ru')
  return found?.language === 'ru' ? 'ru' : 'en'
}

/**
 * The refusal's text, from the server's own translations (`server/locales/`), since the app's
 * aren't loaded here: what happened, why, and how to allow the name, from Settings or the variable.
 */
export function refusal(name: string, language: NotifyLanguage = 'en'): string {
  const texts = TEXTS[language]
  // A function, so a `$&` in the name isn't read as a replacement pattern.
  const fill = (text: string) => text.replaceAll('{{name}}', () => name || 'kinopeer.example.com')
  return [
    name ? fill(texts.hostRefused) : texts.hostRefusedNoName,
    '',
    texts.hostRefusedWhy,
    '',
    // A name it can't read can't be allowed from Settings either.
    ...(name ? [fill(texts.hostRefusedSettings), ''] : []),
    // Without the Settings line, the variable isn't an "or".
    fill(name ? texts.hostRefusedEnv : texts.hostRefusedEnvNoName),
    '',
  ].join('\n')
}
