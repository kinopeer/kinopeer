/** Kinopeer's pages on GitHub, linked from Settings → About. */
export const REPO_URL = 'https://github.com/kinopeer/kinopeer'
/** The privacy policy, PRIVACY.md: what telemetry sends, to whom, how long it's kept, how to turn it off and the rights (#654). */
export const PRIVACY_URL = `${REPO_URL}/blob/main/PRIVACY.md`
export const IDEAS_URL = `${REPO_URL}/discussions/categories/ideas`
/** The bug report form (`.github/ISSUE_TEMPLATE/bug_report.yml`), with its `version` field filled in. */
export const BUG_REPORT_URL = `${REPO_URL}/issues/new?${new URLSearchParams({ template: 'bug_report.yml', version: __APP_VERSION__ })}`
/** A release's page, built from a version the update check parsed (#715), never a URL GitHub sent. */
export const releaseUrl = (version: string) => `${REPO_URL}/releases/tag/v${encodeURIComponent(version)}`
