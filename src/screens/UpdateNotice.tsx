import { useTranslation } from 'react-i18next'
import type { UpdateInstall } from '../api/settings'
import { Banner } from '../components/Banner'
import { releaseUrl } from '../lib/links'

/** Each install's update command, as its guide in docs/install/ says it under Updating: a command, not a text to translate. */
const UPDATE_COMMANDS = {
  compose: { how: 'update.howCompose', command: 'docker compose pull && docker compose up -d' },
  webui: { how: 'webui.updateHow', command: 'unzip -o kinopeer-webui.zip' },
} as const

/**
 * Settings → About's notice of a newer version (#715): the version the update check parsed, how this
 * install updates, and a link to the release's page built from that version.
 */
export function UpdateNotice({ version, install }: { version: string; install: UpdateInstall }) {
  const { t } = useTranslation()
  return (
    <Banner tone="info" icon="download" title={t('update.available', { version })} live={false} className="settings-update">
      {install === 'docker' ? (
        t('update.howDocker')
      ) : (
        <>
          {t(UPDATE_COMMANDS[install].how)} <code className="t-mono settings-update-command">{UPDATE_COMMANDS[install].command}</code>
        </>
      )}{' '}
      <a className="text-link" href={releaseUrl(version)} target="_blank" rel="noreferrer">
        {t('update.whatsNew')}
        <span className="sr-only"> {t('settings.opensInNewTab')}</span>
      </a>
    </Banner>
  )
}
