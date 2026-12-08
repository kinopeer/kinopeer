import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { UpdateNotice } from './UpdateNotice'

describe('UpdateNotice', () => {
  it('says the version, how the image on its own updates, and links the release built from the version', () => {
    render(<UpdateNotice version="1.5.0" install="docker" />)
    expect(screen.getByText('Version 1.5.0 is available')).toBeInTheDocument()
    expect(screen.getByText(/pull the new image and recreate the container/)).toBeInTheDocument()
    expect(screen.queryByText(/docker compose/)).not.toBeInTheDocument()
    const link = screen.getByRole('link', { name: /^What’s new ?\(opens in a new tab\)$/ })
    expect(link).toHaveAttribute('href', 'https://github.com/kinopeer/kinopeer/releases/tag/v1.5.0')
    expect(link).toHaveAttribute('target', '_blank')
  })

  it('gives Compose its command', () => {
    render(<UpdateNotice version="1.5.0" install="compose" />)
    expect(screen.getByText(/in the folder with docker-compose\.yml/)).toBeInTheDocument()
    expect(screen.getByText('docker compose pull && docker compose up -d')).toBeInTheDocument()
    expect(screen.queryByText(/recreate the container/)).not.toBeInTheDocument()
  })

  it('gives the WebUI build the release’s zip to unpack over its folder (#716)', () => {
    render(<UpdateNotice version="1.5.0" install="webui" />)
    expect(screen.getByText(/download kinopeer-webui\.zip from the release and unpack it over the old folder/)).toBeInTheDocument()
    expect(screen.getByText('unzip -o kinopeer-webui.zip')).toBeInTheDocument()
    expect(screen.queryByText(/recreate the container/)).not.toBeInTheDocument()
  })

  it('isn’t announced as it shows: it’s part of the page, not news of an action', () => {
    render(<UpdateNotice version="1.5.0" install="docker" />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
