import { afterEach } from 'vitest'
import { resetSharedState } from './sharedState'

// What the `logic` project's tests need between them (vite.config.ts): they run in plain Node, without
// the DOM, React and the texts src/test-setup.ts sets up for the `app` project's.
afterEach(resetSharedState)
