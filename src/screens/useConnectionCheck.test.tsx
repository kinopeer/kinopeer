import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { connectionChecks } from '../logic/connectionChecks'
import { held } from '../test/held'
import { useConnectionCheck } from './useConnectionCheck'

type Load = (signal: AbortSignal) => Promise<string>
const check = (load: Load, bot?: string | null) =>
  renderHook(({ bot }) => useConnectionCheck('telegram', bot === null ? null : `check|${bot}`, load, { subject: bot ?? undefined }), { initialProps: { bot } })

describe('useConnectionCheck', () => {
  it('shows nothing before the first answer, then the last one while it’s asked again, by a retry or once opened again', async () => {
    const first = held<string>()
    const load = vi.fn<Load>().mockReturnValueOnce(first.promise)
    const { result, unmount } = check(load)
    expect(result.current).toMatchObject({ loading: true, shown: undefined })
    await act(async () => first.resolve('one'))
    expect(result.current).toMatchObject({ loading: false, shown: { data: 'one' } })

    const second = held<string>()
    load.mockReturnValueOnce(second.promise)
    act(() => result.current.retry())
    expect(result.current).toMatchObject({ loading: true, data: undefined, shown: { data: 'one' } })
    await act(async () => second.reject(new Error('down')))
    expect(result.current).toMatchObject({ loading: false, shown: { error: new Error('down') } })
    expect(result.current.shown?.data).toBeUndefined()

    // A failure is kept as an answer is.
    unmount()
    load.mockReturnValue(new Promise(() => {}))
    expect(check(load).result.current).toMatchObject({ loading: true, shown: { error: new Error('down') } })
  })

  it('goes on showing the answer before when it was left during a check, whose answer comes after', async () => {
    const load = vi.fn<Load>().mockResolvedValueOnce('one')
    const { result, unmount } = check(load)
    await waitFor(() => expect(result.current.shown).toEqual({ data: 'one' }))
    const late = held<string>()
    load.mockReturnValueOnce(late.promise)
    act(() => result.current.retry())
    unmount()
    await act(async () => late.resolve('late'))
    load.mockReturnValue(new Promise(() => {}))
    expect(check(load).result.current.shown).toEqual({ data: 'one' })
  })

  it('checks again when the address or key is replaced, from anywhere, and shows nothing of the one before', async () => {
    const load = vi.fn<Load>().mockResolvedValueOnce('old')
    const { result } = check(load)
    await waitFor(() => expect(result.current.shown).toEqual({ data: 'old' }))
    const fresh = held<string>()
    load.mockReturnValueOnce(fresh.promise)
    act(() => connectionChecks.replaced('telegram'))
    expect(result.current).toMatchObject({ loading: true, shown: undefined })
    expect(load).toHaveBeenCalledTimes(2)
    await act(async () => fresh.resolve('new'))
    expect(result.current.shown).toEqual({ data: 'new' })
    expect(connectionChecks.last('telegram')).toEqual({ data: 'new', error: undefined })
  })

  it('drops the answer of a check on its way when the address or key was replaced meanwhile', async () => {
    const old = held<string>()
    const load = vi.fn<Load>().mockReturnValueOnce(old.promise).mockReturnValue(new Promise(() => {}))
    const { result } = check(load)
    act(() => connectionChecks.replaced('telegram'))
    await act(async () => old.resolve('old'))
    expect(result.current).toMatchObject({ loading: true, shown: undefined })
    expect(connectionChecks.last('telegram')).toBeUndefined()
  })

  it('shows nothing of another subject’s answer, and nothing, asked or kept, without a key', async () => {
    const load = vi.fn<Load>().mockResolvedValueOnce('one').mockReturnValue(new Promise(() => {}))
    const { result, rerender } = check(load, 'one_bot')
    await waitFor(() => expect(result.current.shown).toEqual({ data: 'one' }))
    rerender({ bot: 'another_bot' })
    expect(result.current).toMatchObject({ loading: true, shown: undefined })
    rerender({ bot: null })
    expect(result.current).toMatchObject({ loading: false, shown: undefined })
    expect(connectionChecks.last('telegram')).toBeUndefined()
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('shows nothing of the token before when its bot is turned off and set up again', async () => {
    const load = vi.fn<Load>().mockResolvedValueOnce('one').mockRejectedValueOnce(new Error('token refused')).mockReturnValue(new Promise(() => {}))
    const { result, rerender } = check(load, 'one_bot')
    await waitFor(() => expect(result.current.shown).toEqual({ data: 'one' }))
    act(() => result.current.retry())
    await waitFor(() => expect(result.current.shown?.error).toEqual(new Error('token refused')))
    // As Settings runs it: the forget takes the bot away, and a save brings it back with a new token.
    act(() => {
      connectionChecks.replaced('telegram')
      rerender({ bot: null })
    })
    act(() => {
      connectionChecks.replaced('telegram')
      rerender({ bot: 'one_bot' })
    })
    expect(result.current).toMatchObject({ loading: true, shown: undefined })
    expect(connectionChecks.last('telegram', 'one_bot')).toBeUndefined()
  })
})
