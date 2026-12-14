import { useTranslation } from 'react-i18next'
import { EmptyState } from '../components/EmptyState'
import { Sheet, SheetPresence } from '../components/Sheet'
import { useToast } from '../components/Toast'
import { ProwlarrKeyForm } from './ProwlarrKeyForm'
import type { ProwlarrSetup } from './useProwlarrSetup'

/** What the app can set of Prowlarr's connection, from the server's settings. */
function connection({ settings }: ProwlarrSetup) {
  const address = settings?.prowlarr.address
  const login = settings?.auth?.enabled === true
  // The address changes from the app only behind Kinopeer's own login and where the environment
  // doesn't set it, as in Settings; without that and without an address, only the server sets it.
  // In the WebUI build it's always the app's.
  const askAddress = __WEBUI__ || (login && address?.source !== 'env')
  return { address, askAddress, serverOnly: !__WEBUI__ && !login && address?.source === null, context: askAddress ? 'address' : undefined }
}

export interface ProwlarrSetupStateProps {
  setup: ProwlarrSetup
  /** Prowlarr has the server's key and rejected it, rather than the server having no address or key. */
  rejected: boolean
}

/**
 * The releases screen's state when the server can't search Prowlarr for want of its address or a
 * key it takes: it says which, and opens the same form as Settings → Connections where the app can
 * set it (`ProwlarrSetupSheet`), so the search runs again without leaving the screen (#510).
 */
export function ProwlarrSetupState({ setup, rejected }: ProwlarrSetupStateProps) {
  const { t } = useTranslation()
  const { serverOnly, context } = connection(setup)
  // Until the settings answer there's nothing to offer yet; if they don't, the key is (the form says
  // what the server refuses).
  const known = setup.settings !== undefined || setup.failed
  return (
    <EmptyState
      icon="key"
      tone="error"
      title={rejected ? t('releases.rejectedTitle') : t('releases.setupTitle')}
      actionLabel={known && !serverOnly ? (rejected ? t('prowlarrKey.change', { context }) : t('releases.setUp')) : undefined}
      actionIcon="key"
      onAction={() => setup.setOpen(true)}
      // Without the settings, the key alone is offered; asking again may bring the address field.
      secondaryActionLabel={known && !setup.settings ? t('common.retry') : undefined}
      onSecondaryAction={setup.retry}
    >
      {known && (serverOnly ? t('prowlarrKey.authOff') : rejected ? t('releases.rejectedBody') : t('releases.setupBody', { context }))}
    </EmptyState>
  )
}

interface ProwlarrSetupSheetProps {
  setup: ProwlarrSetup
  /** The address or key was saved: search again. */
  onSaved: () => void
}

/**
 * The setup state's form in a sheet, its presence rendered whatever the search's state, so the sheet
 * slides out as saving starts the search again.
 */
export function ProwlarrSetupSheet(props: ProwlarrSetupSheetProps) {
  return <SheetPresence>{props.setup.open && <SetupSheet {...props} />}</SheetPresence>
}

function SetupSheet({ setup, onSaved }: ProwlarrSetupSheetProps) {
  const { t } = useTranslation()
  const toast = useToast()
  const { address, askAddress, context } = connection(setup)
  return (
    <Sheet open onClose={() => setup.setOpen(false)} title={t('prowlarrKey.sheetTitle', { context })}>
      <ProwlarrKeyForm
        askAddress={askAddress}
        initialAddress={address?.source === 'saved' ? address.url : undefined}
        addressFromApp={address?.source === 'saved'}
        onSaved={() => {
          setup.setOpen(false)
          toast.show(t('prowlarrKey.saved', { context }))
          onSaved()
        }}
        // The form says the environment's address wins now; the settings asked again stop asking for one.
        onEnvAddress={setup.retry}
      />
    </Sheet>
  )
}
