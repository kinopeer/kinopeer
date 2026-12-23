import { OFFICIAL_BUILD_META } from '../logic/telemetryConfig'

/** Whether the page is an official build's, a release's or an edge build's, by the mark in its index.html: only those send telemetry (#838). */
export function isOfficialBuild(): boolean {
  return document.querySelector(`meta[name="${OFFICIAL_BUILD_META.name}"]`)?.getAttribute('content') === OFFICIAL_BUILD_META.content
}
