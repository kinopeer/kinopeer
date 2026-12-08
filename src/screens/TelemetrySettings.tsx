import { useId, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { SettingsError, saveTelemetry, type TelemetryKind } from '../api/settings'
import { TELEMETRY_ENV_NAMES } from '../api/settings/telemetry'
import { followTelemetryStatus, telemetryStatus } from '../api/settings/telemetryState'
import { IconButton } from '../components/IconButton'
import { useToast } from '../components/Toast'
import { Toggle } from '../components/Toggle'
import { PRIVACY_URL } from '../lib/links'
import { TelemetrySentSheet } from './TelemetrySentSheet'
import { useTelemetryNotSaved } from './useTelemetryNotSaved'

const KINDS = ['errors', 'usage'] as const satisfies readonly TelemetryKind[]

/**
 * Settings' telemetry switches (#641): error reports and usage statistics, each with an (i) that
 * opens what it sends under it, on a tap as well as a click. The page's switches as the settings last
 * said them (`telemetryStatus`), changed at once on a tap; a save that fails puts the switch back and
 * says so. Shown from the first render, off and disabled until the settings say them, so nothing
 * moves when they do. `unreadable`: the settings answered without the switches, as a server that
 * can't read settings.json does, so the hint says it sends nothing until it can, and the data sent
 * offers no reset of the install ID, which would write over the file.
 */
export function TelemetrySettings({ unreadable = false }: { unreadable?: boolean }) {
  const { t } = useTranslation()
  const toast = useToast()
  const status = useSyncExternalStore(followTelemetryStatus, telemetryStatus)
  const [showingSent, setShowingSent] = useState(false)

  const notSaved = useTelemetryNotSaved()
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
          <PrivacySwitch
            key={kind}
            label={t(`telemetry.${kind}`)}
            infoLabel={t(`telemetry.${kind}Info`)}
            hint={t(`telemetry.${kind}Hint`)}
            on={status?.[kind].on}
            envName={status?.[kind].source === 'env' ? TELEMETRY_ENV_NAMES[kind] : undefined}
            onChange={(on) => change(kind, on)}
          />
        ))}
      </div>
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
      <TelemetrySentSheet open={showingSent} onClose={() => setShowingSent(false)} unreadable={unreadable} />
    </>
  )
}

export interface PrivacySwitchProps {
  label: string
  /** The (i)'s label, which opens `hint` under the switch. */
  infoLabel: string
  /** What it sends, opened by the (i). */
  hint: string
  /** Undefined while the settings haven't said it. */
  on: boolean | undefined
  /** The variable the server's environment sets it with, so it isn't changed here; undefined when it doesn't. */
  envName?: string
  onChange: (on: boolean) => void
}

/** A switch of Settings → Privacy, with an (i) that opens what it sends under it, on a tap as well as a click. */
export function PrivacySwitch({ label, infoLabel, hint, on, envName, onChange }: PrivacySwitchProps) {
  const { t } = useTranslation()
  const [explained, setExplained] = useState(false)
  const hintId = useId()
  const envId = useId()
  return (
    <div className="settings-telemetry">
      <div className="settings-toggle">
        <span className="t-body">{label}</span>
        <IconButton icon="info" label={infoLabel} aria-expanded={explained} aria-controls={hintId} onClick={() => setExplained((open) => !open)} />
        <Toggle
          label={label}
          checked={on ?? false}
          disabled={on === undefined || envName !== undefined}
          aria-describedby={envName !== undefined ? envId : undefined}
          onChange={onChange}
        />
      </div>
      <p id={hintId} className="t-cap c2" hidden={!explained}>
        {hint}
      </p>
      {envName !== undefined && (
        <p id={envId} className="t-cap c3">
          {t('telemetry.fromEnv', { name: envName })}
        </p>
      )}
    </div>
  )
}
