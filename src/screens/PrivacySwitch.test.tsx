import { screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { renderWithRouter } from '../test/render'
import { PrivacySwitch, type PrivacySwitchProps } from './TelemetrySettings'

function show(props: Partial<PrivacySwitchProps> = {}) {
  renderWithRouter(<PrivacySwitch label="Error reports" infoLabel="What error reports send" hint="When something breaks" on={true} onChange={vi.fn()} {...props} />)
  return screen.getByRole('switch', { name: 'Error reports' })
}

describe('PrivacySwitch', () => {
  it('shows a switch the server’s environment sets as set there, disabled, naming the variable', () => {
    const toggle = show({ on: false, envName: 'KINOPEER_ERROR_REPORTS' })
    expect(toggle).toBeDisabled()
    expect(toggle).not.toBeChecked()
    expect(toggle).toHaveAccessibleDescription('Set on the server (KINOPEER_ERROR_REPORTS), so it’s changed there.')
  })

  it('leaves a switch the environment doesn’t set enabled, with no such line', () => {
    const toggle = show()
    expect(toggle).toBeEnabled()
    expect(toggle).not.toHaveAccessibleDescription()
    expect(screen.queryByText(/Set on the server/)).not.toBeInTheDocument()
  })
})
