// Kinopeer's own Sentry and PostHog projects, in one place: where the SDKs send, and the only ones the
// relay passes (server/telemetryRelay.ts on Kinopeer's server, telemetry-relay/worker.ts for the WebUI
// build), so the relay can't be used to send to anyone else's. Both values are public by design: a
// Sentry DSN and a PostHog project key only let a client send events, and every browser that sends
// has them. The server's Docker image copies this file by name (Dockerfile), so it imports nothing.

/**
 * Kinopeer's Sentry project, as Sentry's DSN: `https://<public key>@<ingest host>/<project id>`, in
 * Sentry's EU region (`ingest.de.sentry.io`, Frankfurt), project `kinopeer` (#666). Empty would start
 * no reporting, and the relay would pass no envelope.
 */
export const SENTRY_DSN = 'https://e9949ccc4abb72543f8cc34d41bfa4ec@o4512551511916544.ingest.de.sentry.io/4512551557857360'

/** Kinopeer's PostHog project key (`phc_…`), its EU Cloud project (#668). */
export const POSTHOG_PROJECT_KEY = 'phc_nMgthmAagnhUWVue2YLEBV5xUo9LVSPLA2Bm7qzRTBsQ'

/** PostHog Cloud EU's ingestion host (Frankfurt), where the relay sends the events it passes. */
export const POSTHOG_HOST = 'https://eu.i.posthog.com'

/**
 * The mark in an official build's index.html, a release's or an edge build's (`officialBuildPlugin` in
 * vite.config.ts), without which neither the page nor the server sends telemetry (#838).
 */
export const OFFICIAL_BUILD_META = { name: 'kinopeer-build', content: 'official' } as const

/** The mark as Vite writes it, which the server and the workflows' checks look for. */
export const OFFICIAL_BUILD_TAG = `<meta name="${OFFICIAL_BUILD_META.name}" content="${OFFICIAL_BUILD_META.content}">`

/** The path every relay path starts with, which error reports read a call to the relay from. */
export const RELAY_BASE = '/relay'

/**
 * Where the relay answers, the same on Kinopeer's server (same origin) and on the relay worker:
 * Sentry's `tunnel` option takes `sentry`, and a PostHog client sends its capture calls under
 * `posthog` (`/relay/posthog/batch/`, say).
 */
export const RELAY_PATHS = { sentry: `${RELAY_BASE}/sentry`, posthog: `${RELAY_BASE}/posthog` } as const

/** The relay worker, which the WebUI build sends to, since it has no Kinopeer server (docs/DEVELOPMENT.md → The telemetry relay). */
export const TELEMETRY_RELAY = 'https://relay.kinopeer.com'
