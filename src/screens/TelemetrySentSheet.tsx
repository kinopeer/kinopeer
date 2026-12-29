import { useContext, useId, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { forgetInstallId } from '../api/settings'
import { followTelemetryConsent, followTelemetryStatus, telemetryConsent, telemetryStatus } from '../api/settings/telemetryState'
import { Banner } from '../components/Banner'
import { Sheet, SheetPresence } from '../components/Sheet'
import { useFormatters } from '../lib/format'
import { useRequest } from '../lib/useRequest'
import { exampleErrorReport } from '../telemetry/errorReports'
import { loadShownHeartbeat } from '../telemetry/shownHeartbeat'
import { shownUsage } from '../telemetry/usage'
import { MainDataContext } from '../torrents/useMainData'
import { ActionRow } from './ActionRow'
import { useTelemetryNotSaved } from './useTelemetryNotSaved'
import './TelemetrySentSheet.css'

export interface TelemetrySentSheetProps {
  open: boolean
  onClose: () => void
  /** The server can't read its settings file, which a reset of the install ID would write over. */
  unreadable?: boolean
}

/**
 * What telemetry sends, as it goes out (#652): the latest heartbeat and the page's latest usage
 * events, each exactly as the capture that sends them hands it over, so it can't show less than goes.
 * Only the country isn't in them, which is added on the way (the subtitle says so, #931). What the page sent is taken as the sheet opens, and the heartbeat is asked for then
 * (in the server's build the server sends it), so opening Settings asks nothing more. A section each,
 * the third an example error report, a made-up error scrubbed as every report is (`exampleErrorReport`). Over them, and over the line saying usage statistics
 * don't go (error reports, which say so in their own section, carry it too), the install ID, which every event carries where one is kept, with its reset (#685): rare, and each reset counts as a new install, so it sits here rather than by the switches.
 */
export function TelemetrySentSheet({ open, onClose, unreadable = false }: TelemetrySentSheetProps) {
  const { t } = useTranslation()
  const store = useContext(MainDataContext)
  // What the senders read: nothing goes while the switch is off, before the install was told about
  // telemetry, or while the settings aren't known (a server that can't read them among them).
  const consent = useSyncExternalStore(followTelemetryConsent, telemetryConsent)
  const sending = consent?.usage === true
  const status = useSyncExternalStore(followTelemetryStatus, telemetryStatus)
  const notSaved = useTelemetryNotSaved()
  // Taken each time it opens: what was sent and waits by then. The count keys the heartbeat's request,
  // so each opening asks afresh, and so does the install ID: one made now to show how it would go
  // carries the ID it was made with, so a reset from this sheet asks again (#685).
  const [opened, setOpened] = useState(() => ({ open, count: 0, usage: shownUsage() }))
  if (opened.open !== open) setOpened({ open, count: opened.count + (open ? 1 : 0), usage: open ? shownUsage() : opened.usage })
  // Made as it opens, and again once a reset gives the reports another install ID.
  const installId = consent?.installId ?? null
  const example = useMemo(() => (opened.open ? exampleErrorReport(installId) : undefined), [opened, installId])
  const heartbeat = useRequest(open ? `telemetry-sent|${opened.count}|${status?.installId}` : null, (signal) =>
    loadShownHeartbeat(
      {
        torrents: () => {
          const data = store?.getSnapshot().data
          return data ? Object.keys(data.torrents).length : undefined
        },
      },
      signal,
    ),
  )

  return (
    <SheetPresence>
      {/* Focus on Close, not on Reset install ID, the first control: a stray Enter or Space doesn't reset it. */}
      <Sheet open={open} onClose={onClose} title={t('telemetrySent.title')} subtitle={t('telemetrySent.subtitle')} size="lg" focusClose>
        <div className="telemetry-sent">
          {/* Not while the server can't read settings.json: no ID is known then, and a reset would write over the file. */}
          {!unreadable && (
            <SentSection title={t('telemetrySent.installId')} hint={t('telemetrySent.installIdHint')}>
              <ul className="ks-card settings-rows">
                <ActionRow
                  icon="refresh"
                  label={t('telemetry.installId')}
                  hint={t('telemetry.installIdHint', { id: status?.installId ?? '—' })}
                  // As the switches: until the settings say them, a reset may meet a server that can't read them.
                  disabled={status === undefined}
                  onClick={() => void forgetInstallId().catch(notSaved)}
                />
              </ul>
            </SentSection>
          )}
          {!sending && (
            <Banner tone="info">
              {t('telemetrySent.usageOff')}
            </Banner>
          )}
          <SentSection title={t('telemetrySent.heartbeat')} hint={t('telemetrySent.heartbeatHint')}>
            {heartbeat.error ? (
              <Banner tone="error" actionLabel={t('common.retry')} onAction={heartbeat.retry}>
                {t('telemetrySent.heartbeatFailed')}
              </Banner>
            ) : heartbeat.loading ? (
              <span className="ks-spin telemetry-sent-loading" role="status" aria-label={t('telemetrySent.loading')} />
            ) : heartbeat.data ? (
              <SentEvent shown={heartbeat.data} notSent={t('telemetrySent.wouldGo')} />
            ) : (
              <p className="t-body c2">{t('telemetrySent.nothingSent')}</p>
            )}
          </SentSection>
          <SentSection title={t('telemetrySent.events')} hint={t('telemetrySent.eventsHint')}>
            {opened.usage.events.length === 0 ? (
              <p className="t-body c2">{t('telemetrySent.noEvents')}</p>
            ) : (
              <ol className="telemetry-sent-list">
                {/* A snapshot that never reorders, so the place keys it. */}
                {opened.usage.events.map((shown, index) => (
                  <li key={index}>
                    <SentEvent shown={shown} notSent={t('telemetrySent.waiting')} />
                  </li>
                ))}
              </ol>
            )}
          </SentSection>
          <SentSection title={t('telemetrySent.errorReport')} hint={t('telemetrySent.errorReportHint')}>
            {example ? (
              <>
                {consent?.errors !== true && <Banner tone="info">{t('telemetrySent.errorsOff')}</Banner>}
                <SentEvent shown={{ event: example }} notSent={t('telemetrySent.example')} />
              </>
            ) : (
              <p className="t-body c2">{t('telemetrySent.noErrorReports')}</p>
            )}
          </SentSection>
        </div>
      </Sheet>
    </SheetPresence>
  )
}

function SentSection({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  const id = useId()
  return (
    <section className="telemetry-sent-section" aria-labelledby={id}>
      <div className="telemetry-sent-head">
        <h3 id={id} className="ks-label">
          {title}
        </h3>
        <p className="t-cap c3">{hint}</p>
      </div>
      {children}
    </section>
  )
}

/** One event as it goes to PostHog or Sentry, with when it was handed over to go or that it hasn't been yet (`notSent`). */
function SentEvent({ shown, notSent }: { shown: { event: unknown; sentAt?: string }; notSent: string }) {
  const { t } = useTranslation()
  const { since } = useFormatters()
  return (
    <div className="telemetry-sent-event">
      <p className="t-cap c2">{shown.sentAt ? t('telemetrySent.sent', { when: since(Date.parse(shown.sentAt)) }) : notSent}</p>
      <pre className="t-mono telemetry-sent-json">{JSON.stringify(shown.event, null, 2)}</pre>
    </div>
  )
}
