import { render } from '@testing-library/react'
import { useEffect } from 'react'
import { afterAll, expect, it } from 'vitest'

// src/test-setup.ts: what the last test's unmount leaves for the next turn of the event loop runs
// before the file is done, so it can't run once the file's jsdom is gone (#630). The file's own
// afterAll runs after every afterEach, the setup file's included.
let ranAfterUnmount = false

function LeavesATimer() {
  useEffect(
    () => () => {
      setTimeout(() => {
        ranAfterUnmount = true
      }, 0)
    },
    [],
  )
  return null
}

it('runs a timer the last unmount leaves before the file ends', () => {
  render(<LeavesATimer />)
  expect(ranAfterUnmount).toBe(false)
})

// Thrown rather than an expect, which belongs in a test: an afterAll that throws fails the file.
afterAll(() => {
  if (!ranAfterUnmount) throw new Error('The timer the last unmount left hadn’t run when the file ended')
})
