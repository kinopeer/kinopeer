import { describe, expect, it } from 'vitest'
import type { Torrent, TorrentState } from '../api/qbittorrent'
import i18n from '../i18n'
import { createFormatters } from '../lib/format'
import {
  compareByQueue,
  downloadStatus,
  hasMetadata,
  isRechecking,
  matchesFilter,
  queueAction,
  showsSpeed,
  transferSpeed,
  withChecking,
  withForced,
  withRunning,
  type DownloadStatus,
} from './status'

const torrent = (state: TorrentState, progress = 0.5) => ({ state, progress })

/** Every status: a Record, so a status added to DownloadStatus fails typecheck until it's here. */
const STATUSES = Object.keys({
  downloading: true,
  seeding: true,
  paused: true,
  completed: true,
  queued: true,
  checking: true,
  error: true,
} satisfies Record<DownloadStatus, true>) as DownloadStatus[]

describe('downloadStatus', () => {
  it.each([
    ['downloading', 'downloading'],
    ['stalledDL', 'downloading'],
    ['metaDL', 'downloading'],
    ['uploading', 'seeding'],
    ['stalledUP', 'seeding'],
    ['pausedDL', 'paused'],
    ['stoppedDL', 'paused'],
    ['stoppedUP', 'completed'],
    ['queuedDL', 'queued'],
    ['checkingResumeData', 'checking'],
    ['missingFiles', 'error'],
  ] as const)('maps %s to %s', (state, status) => {
    expect(downloadStatus({ state })).toBe(status)
  })
})

describe('hasMetadata', () => {
  it('is false only while qBittorrent reports the total size as -1', () => {
    expect(hasMetadata({ total_size: -1 })).toBe(false)
    expect(hasMetadata({ total_size: 0 })).toBe(true)
    expect(hasMetadata({ total_size: 4_000_000_000 })).toBe(true)
  })
})

describe('matchesFilter', () => {
  it('counts queued and checking torrents as downloading until they finish', () => {
    expect(matchesFilter(torrent('queuedDL'), 'downloading')).toBe(true)
    expect(matchesFilter(torrent('checkingUP', 1), 'downloading')).toBe(false)
  })

  it('treats any finished torrent as completed', () => {
    expect(matchesFilter(torrent('uploading', 1), 'completed')).toBe(true)
    expect(matchesFilter(torrent('stoppedUP', 1), 'completed')).toBe(true)
    expect(matchesFilter(torrent('downloading', 0.9), 'completed')).toBe(false)
  })

  it('matches the rest by status', () => {
    expect(matchesFilter(torrent('stoppedDL'), 'paused')).toBe(true)
    expect(matchesFilter(torrent('error'), 'error')).toBe(true)
    expect(matchesFilter(torrent('error'), 'all')).toBe(true)
  })
})

describe('compareByQueue', () => {
  it('puts the queue first, then the newest', () => {
    const make = (hash: string, priority: number, added_on: number) => ({ hash, priority, added_on }) as Torrent
    const sorted = [make('old', -1, 1), make('q2', 2, 5), make('new', -1, 9), make('q1', 1, 3)].sort(compareByQueue)
    expect(sorted.map((t) => t.hash)).toEqual(['q1', 'q2', 'new', 'old'])
  })
})

describe('withRunning', () => {
  const make = (state: TorrentState, progress: number) => ({ hash: 'dune', state, progress }) as Torrent

  it('ends a force start along with the pause, as qBittorrent does, so nothing offers to put it back under the queue', () => {
    const forced = { ...make('forcedDL', 0.5), force_start: true }
    expect(withRunning(forced, false)).toMatchObject({ state: 'stoppedDL', force_start: false })
    expect(queueAction(withRunning(forced, false))).toBeUndefined()
  })

  it('stops a running torrent, as Paused or, once finished, Completed', () => {
    expect(withRunning(make('downloading', 0.5), false).state).toBe('stoppedDL')
    expect(withRunning(make('queuedDL', 0.5), false).state).toBe('stoppedDL')
    expect(withRunning(make('uploading', 1), false).state).toBe('stoppedUP')
  })

  it('has nothing moving once stopped, though the poll still has the speeds from before', () => {
    const seeding = { ...make('uploading', 1), dlspeed: 0, upspeed: 2_048 }
    expect(withRunning(seeding, false)).toMatchObject({ dlspeed: 0, upspeed: 0 })
    const downloading = { ...make('downloading', 0.5), dlspeed: 4_096, upspeed: 512 }
    expect(withRunning(downloading, false)).toMatchObject({ dlspeed: 0, upspeed: 0 })
  })

  it('starts a stopped one with nothing moving yet, downloading or, once finished, seeding', () => {
    expect(withRunning(make('stoppedDL', 0.5), true).state).toBe('stalledDL')
    expect(withRunning(make('error', 0.5), true).state).toBe('stalledDL')
    expect(withRunning(make('pausedUP', 1), true).state).toBe('stalledUP')
  })

  it('leaves a torrent that already is that way as qBittorrent reports it', () => {
    const paused = make('pausedDL', 0.5)
    expect(withRunning(paused, false)).toBe(paused)
    const queued = make('queuedDL', 0.5)
    expect(withRunning(queued, true)).toBe(queued)
  })
})

describe('isRechecking', () => {
  it('is so while the data is checked, not only loaded or moved', () => {
    const states = ['checkingDL', 'checkingUP', 'checkingResumeData', 'moving', 'downloading'] as const
    expect(states.map((state) => isRechecking({ state }))).toEqual([true, true, false, false, false])
  })
})

describe('withChecking', () => {
  const make = (state: TorrentState, progress: number) => ({ hash: 'dune', state, progress }) as Torrent

  it('checks a torrent with data, downloading or, once finished, seeding, whether it runs or not', () => {
    expect(withChecking(make('downloading', 0.5)).state).toBe('checkingDL')
    expect(withChecking(make('stoppedDL', 0.5)).state).toBe('checkingDL')
    expect(withChecking(make('uploading', 1)).state).toBe('checkingUP')
    expect(withChecking(make('stoppedUP', 1)).state).toBe('checkingUP')
  })

  it('leaves a torrent already being checked as qBittorrent reports it', () => {
    const checking = make('checkingResumeData', 1)
    expect(withChecking(checking)).toBe(checking)
  })
})

describe('transferSpeed', () => {
  const format = createFormatters(i18n.t, 'en')
  const speeds = { dlspeed: 4_300_000, upspeed: 120_000 }

  it('shows the download speed while downloading and the upload speed while seeding', () => {
    expect(transferSpeed(speeds, 'downloading', format)).toMatch(/^↓ 4\.3\sMB\/s$/)
    expect(transferSpeed(speeds, 'seeding', format)).toMatch(/^↑ 120\sKB\/s$/)
  })

  it.each(['paused', 'completed', 'queued', 'checking', 'error'] as const)('shows nothing while %s', (status) => {
    expect(transferSpeed(speeds, status, format)).toBeNull()
  })

  // The speed sort keeps torrents without a speed last by showsSpeed, so it and the row can't disagree.
  it.each(STATUSES)(
    'shows a speed while %s exactly when showsSpeed says so',
    (status) => {
      expect(transferSpeed(speeds, status, format) !== null).toBe(showsSpeed(status))
    },
  )
})

describe('withForced', () => {
  const make = (state: TorrentState, progress: number, force_start = false) => ({ hash: 'dune', state, progress, force_start }) as Torrent

  it('forces a torrent past the queue, downloading or, once finished, seeding', () => {
    expect(withForced(make('queuedDL', 0.5), true)).toMatchObject({ force_start: true, state: 'forcedDL' })
    expect(withForced(make('queuedUP', 1), true)).toMatchObject({ force_start: true, state: 'forcedUP' })
  })

  it('puts it back under the queue, running as before until a poll says what the queue decided', () => {
    expect(withForced(make('forcedDL', 0.5, true), false)).toMatchObject({ force_start: false, state: 'downloading' })
    expect(withForced(make('forcedUP', 1, true), false)).toMatchObject({ force_start: false, state: 'uploading' })
    // A forced torrent stalled or checking reports that state, which stays.
    expect(withForced(make('stalledDL', 0.5, true), false)).toMatchObject({ force_start: false, state: 'stalledDL' })
  })
})

describe('queueAction', () => {
  const make = (state: TorrentState, progress: number, force_start = false) => ({ state, progress, force_start })

  it('offers Download now for a download the queue holds back, Seed now for a finished one', () => {
    expect(queueAction(make('queuedDL', 0.5))).toBe('start')
    expect(queueAction(make('queuedUP', 1))).toBe('seed')
  })

  it('offers Back to the queue for a torrent started past it, whatever its state', () => {
    expect(queueAction(make('forcedDL', 0.5, true))).toBe('unforce')
    expect(queueAction(make('stalledUP', 1, true))).toBe('unforce')
  })

  it('offers nothing for a torrent the queue doesn’t hold back', () => {
    expect(queueAction(make('downloading', 0.5))).toBeUndefined()
    expect(queueAction(make('stoppedDL', 0.5))).toBeUndefined()
  })
})
