---
paths:
  - "src/telemetry/{usage,usePageviews}*.ts"
  - "src/logic/{usageEvents,usageCapture,posthogBatch}*.ts"
  - "src/App.tsx"
---

# Usage statistics

## The event contract and the capture

Usage statistics go to PostHog Cloud EU (#647). Every event, each property it may carry and the values it may take are listed in one place, the event contract (`USAGE_EVENTS` in `src/logic/usageEvents.ts`, pure logic, so the server can send through it too): a property takes one of a few named values, a yes or no, or a version number (`VERSION_PATTERN`), never free text or a number, so a count goes as a bucket, and nothing in the red line (`docs/SPEC.md` → the never-collected list) can ride in one. What every event carries is `COMMON_PROPERTIES` (Kinopeer's version and the build). A page's address goes only as its route's template (`USAGE_ROUTES`, `routeTemplate`). README's privacy section lists the contract's fields as `usageFieldsMarkdown` writes them, between its `usage-fields` markers, which `usageEvents.test.ts` holds to it: a change to the contract re-renders that block (copy the function's output in).

The one way to send is `createUsageCapture` (`src/logic/usageCapture.ts`): `capture` keeps only what the contract allows (`allowedProperties`), adds the common properties and `$process_person_profile: false`, so PostHog keeps no person profile, and queues the event with its time (at most `MAX_QUEUED`, the oldest dropped) only while usage statistics may be sent (`allowed`: the switch on and its notice seen, known), so an event made before then is dropped, not kept for later; `flush` sends the queue through the transport it's given, or drops it when they may no longer be sent. The distinct ID is the install ID (`setup.md` → Telemetry switches), read for each event as it's captured, so an event queued before a reset of the ID could only go under the old one (in the browser none waits that long: the reset runs as a telemetry save, which stops the senders, and the queue is dropped); where there's none to keep (qBittorrent before 5.2, a store with no room, a data directory the server can't write) the events of one run share an ID that isn't kept anywhere. A batch that didn't go is dropped, not sent again. TypeScript refuses a capture of an event outside the contract, and `src/logic/usageContract.test.ts` fails on one that gets past it (a variable, a cast), so a new event or field is always a change to the contract, seen in review.

The transport is `postHogBatchTransport` (`src/logic/posthogBatch.ts`): one `POST /batch/` of PostHog's capture API with the project key as `api_key`, no PostHog library (SPEC's decision log, #647, has why not `posthog-js` in the browser; the server's image has no `node_modules`). The key and PostHog's host come from `src/logic/telemetryConfig.ts`; without a key nothing is sent.

## The page

The page's capture is `startUsageStatistics` (`src/telemetry/usage.ts`), started in `main.tsx`, which follows the settings' telemetry consent (`SETTINGS_CONSENT`: `setup.md` → Telemetry switches) and starts nothing in a checkout's dev server (`dev`) or without the project key, and `captureUsage`, which code calls with an event of the contract. It sends through Kinopeer's relay (`relayBatchUrl`: the server's own origin in the server's build, the relay worker in the WebUI build) with `keepalive` in the server's build (`keepsAlive`: the WebUI build's relay is on another origin, where a JSON body needs a CORS preflight, and a keepalive request behind one isn't relied on), only when the page is hidden or closes and every `FLUSH_EVERY_MS` while it stays open, so opening a screen sends no request of its own (`npm run test:requests`); a switch turned off drops the queue at once. Nothing is kept in the browser. `usePageviews` (`src/telemetry/usePageviews.ts`, in `App`) captures a `$pageview` with the route's template each time the path changes while the app's screens show, not the connect, sign-in or onboarding screens.
