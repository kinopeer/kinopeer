import { useId, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { SettingsError, forgetInstallId, saveTelemetry, type TelemetryKind } from '../api/settings'
import { TELEMETRY_ENV_NAMES } from '../api/settings/telemetry'
import { followTelemetryStatus, telemetryStatus } from '../api/settings/telemetryState'
import { IconButton } from '../components/IconButton'
import { useToast } from '../components/Toast'
import { Toggle } from '../components/Toggle'
import { PRIVACY_URL } from '../lib/links'
import { ActionRow } from './ActionRow'
import { TelemetrySentSheet } from './TelemetrySentSheet'

const KINDS = ['errors', 'usage'] as const satisfies readonly TelemetryKind[]

/**
 * Settings' telemetry switches (#641): error reports and usage statistics, each with an (i) that
 * opens what it sends under it, on a tap as well as a click. The page's switches as the settings last
 * said them (`telemetryStatus`), changed at once on a tap; a save that fails puts the switch back and
 * says so. Shown from the first render, off and disabled until the settings say them, so nothing
 * moves when they do. `unreadable`: the settings answered without the switches, as a server that
 * can't read settings.json does, so the hint says it sends nothing until it can.
 */
export function TelemetrySettings({ unreadable = false }: { unreadable?: boolean }) {
  const { t } = useTranslation()
  const toast = useToast()
  const status = useSyncExternalStore(followTelemetryStatus, telemetryStatus)
  const [showingSent, setShowingSent] = useState(false)

  const notSaved = (error: unknown) => {
    const code = error instanceof SettingsError ? error.code : undefined
    // Who didn't save it: Kinopeer's server, which may not write its data folder, or in the WebUI
    // build qBittorrent, whose store may be full.
    const message = !__WEBUI__
      ? code === 'storage'
        ? 'keyForm.storage'
        : 'telemetry.notSaved'
      : code === 'store-full'
        ? 'webui.telemetryStoreFull'
        : 'webui.telemetryNotSaved'
    toast.show(t(message), { icon: 'alert' })
  }
  const change = (kind: TelemetryKind, on: boolean) =>
    void saveTelemetry({ [kind]: on }).catch((error: unknown) => {
      // The environment set the switch meanwhile: the line its row then shows, naming the variable.
      if (error instanceof SettingsError && error.code === 'env-telemetry')
        return toast.show(t('telemetry.fromEnv', { name: TELEMETRY_ENV_NAMES[kind] }), { icon: 'alert' })
      notSaved(error)
    })

  return (
    <>
      <div className="ks-card settings-card">
        {KINDS.map((kind) => (
          <TelemetryRow key={kind} kind={kind} on={status?.[kind].on} env={status?.[kind].source === 'env'} onChange={(on) => change(kind, on)} />
        ))}
      </div>
      {/* Rare, so a row under the switches; the new ID shows in its hint once the settings say it. Not
          while the server can't read settings.json, which a reset would write over. */}
      {!unreadable && (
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
      )}
      <p className="t-cap c3 settings-hint">
        {t(unreadable ? 'telemetry.unreadable' : 'telemetry.hint')}{' '}
        <a className="text-link" href={PRIVACY_URL} target="_blank" rel="noreferrer">
          {t('telemetry.whatsSent')}
          <span className="sr-only"> {t('settings.opensInNewTab')}</span>
        </a>
      </p>
      {/* Quiet, as the policy's link above: what goes out, as it goes (#652). */}
      <p className="t-cap c3 settings-hint">
        <button type="button" className="text-link touch-line" aria-haspopup="dialog" onClick={() => setShowingSent(true)}>
          {t('telemetry.showSent')}
        </button>
      </p>
      <TelemetrySentSheet open={showingSent} onClose={() => setShowingSent(false)} />
    </>
  )
}

interface TelemetryRowProps {
  kind: TelemetryKind
  /** Undefined while the settings haven't said it. */
  on: boolean | undefined
  /** The server's environment sets it, so it isn't changed here. */
  env: boolean
  onChange: (on: boolean) => void
}

function TelemetryRow({ kind, on, env, onChange }: TelemetryRowProps) {
  const { t } = useTranslation()
  const [explained, setExplained] = useState(false)
  const hintId = useId()
  const envId = useId()
  const label = t(`telemetry.${kind}`)
  return (
    <div className="settings-telemetry">
      <div className="settings-toggle">
        <span className="t-body">{label}</span>
        <IconButton
          icon="info"
          label={t(`telemetry.${kind}Info`)}
          aria-expanded={explained}
          aria-controls={hintId}
          onClick={() => setExplained((open) => !open)}
        />
        <Toggle
          label={label}
          checked={on ?? false}
          disabled={on === undefined || env}
          aria-describedby={env ? envId : undefined}
          onChange={onChange}
        />
      </div>
      <p id={hintId} className="t-cap c2" hidden={!explained}>
        {t(`telemetry.${kind}Hint`)}
      </p>
      {env && (
        <p id={envId} className="t-cap c3">
          {t('telemetry.fromEnv', { name: TELEMETRY_ENV_NAMES[kind] })}
        </p>
      )}
    </div>
  )
}
