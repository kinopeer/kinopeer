import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { FileTree } from './FileTree'

// What the list does is tested where it's shown: TorrentFiles.test.tsx and FilePicker.test.tsx.
it('follows the files it’s given, as when one was moved to another folder', () => {
  const tree = (path: string) => <FileTree files={[{ path, size: 1e9 }, { path: 'Show/Extras/Cover.jpg', size: 1e6 }]} isSelected={() => true} onSelect={vi.fn()} />
  const { rerender } = render(tree('Show/Episode 1.mkv'))
  expect(screen.getByRole('checkbox', { name: 'Episode 1.mkv' })).toBeInTheDocument()

  rerender(tree('Show/Season 1/Episode 1.mkv'))
  expect(screen.queryByRole('checkbox', { name: 'Episode 1.mkv' })).not.toBeInTheDocument()
  expect(screen.getByRole('checkbox', { name: 'Season 1' })).toBeInTheDocument()
})
