// First: React's scheduler reads what this sets as it loads.
import './lib/reactScheduling'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/onest'
import './styles/tokens.css'
import './styles/layout.css'
import './styles/base.css'
import './i18n'
import App from './App.tsx'
import { AppRouter } from './lib/appRouter'
import { trackCanceledPress } from './lib/canceledPress'
import { trackInputModality } from './lib/inputModality'
import { trackKeyboardInset } from './lib/keyboardInset'
import { ROUTER_OPTIONS } from './lib/routerOptions'
import { addLaunchImage, listenForInstallPrompt } from './pwa/install'
import { startProxySignIn } from './pwa/proxySignIn'
import { startUpdateChecks } from './pwa/updates'
import { ErrorBoundary } from './screens/ErrorBoundary'
import { getLanguagePreference, initLanguage, resolveLanguage, showLanguage } from './i18n/language'
import { initSettingsSync } from './settings/settings'
import { startErrorReports } from './telemetry/errorReports'
import { isOfficialBuild } from './telemetry/officialBuild'
import { ScreenTraces } from './telemetry/ScreenTraces'
import { loadTelemetryConsent, telemetryConsent } from './api/settings/telemetry'
import { startUsageStatistics } from './telemetry/usage'
import { initTheme } from './theme/theme'

// Before anything reads the address or sends a request: the app routes it without the proxy's
// parameter, and a request a sign-in proxy redirects loads the page through it.
startProxySignIn()
// Only a release's or an edge build's page sends telemetry (#838).
const silent = !isOfficialBuild()
startErrorReports({
  consent: telemetryConsent,
  load: loadTelemetryConsent,
  version: __APP_VERSION__,
  webui: __WEBUI__,
  silent,
})
initTheme()
initLanguage()
initSettingsSync()
listenForInstallPrompt()
addLaunchImage()
startUpdateChecks()
trackInputModality()
trackCanceledPress()
trackKeyboardInset()
// Captures nothing until the settings say usage statistics may be sent.
startUsageStatistics({ silent })

// The first render waits for the texts of the language it shows, so neither the keys nor another
// language flash first. Without them (the file unreachable) it renders anyway, with the keys.
void showLanguage(resolveLanguage(getLanguagePreference())).then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <AppRouter {...ROUTER_OPTIONS}>
        <ScreenTraces />
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </AppRouter>
    </StrictMode>,
  ),
)
