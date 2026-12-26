import { expect, it } from 'vitest'

// What src/test-setup.ts gives a test in place of what the `vmForks` pool has another way
// (docs/TESTING.md → Layers).

it('fails a request no test mocks with the TypeError the app’s own code knows, as a browser does when nothing answers', async () => {
  await expect(fetch('/api/settings')).rejects.toBeInstanceOf(TypeError)
})
