import { useTranslation } from 'react-i18next'
import type { UpdateInstall } from '../api/settings'
import { Banner } from '../components/Banner'
import { releaseUrl } from '../lib/links'

/** Docker Compose's update, as README → Updating says it: a command, not a text to translate. */
const COMPOSE_UPDATE = 'docker compose pull && docker compose up -d'

/**
 * Settings → About's notice of a newer version (#715): the version the update check parsed, how this
 * install updates, and a link to the release's page built from that version.
 */
export function UpdateNotice({ version, install }: { version: string; install: UpdateInstall }) {
  const { t } = useTranslation()
  return (
    <Banner tone="info" icon="download" title={t('update.available', { version })} live={false} className="settings-update">
      {install === 'compose' ? (
        <>
          {t('update.howCompose')} <code className="t-mono settings-update-command">{COMPOSE_UPDATE}</code>
        </>
      ) : (
        t('update.howDocker')
      )}{' '}
      <a className="text-link" href={releaseUrl(version)} target="_blank" rel="noreferrer">
        {t('update.whatsNew')}
        <span className="sr-only"> {t('settings.opensInNewTab')}</span>
      </a>
    </Banner>
  )
}
