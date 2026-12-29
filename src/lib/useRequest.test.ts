import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { sharedRequests } from '../logic/sharedRequests'
import { useRequest } from './useRequest'

interface Load {
  promise: Promise<string>
  resolve: (value: string) => void
  reject: (reason: unknown) => void
}

function load(): Load {
  const result = {} as Load
  result.promise = new Promise<string>((resolve, reject) => Object.assign(result, { resolve, reject }))
  return result
}

describe('useRequest', () => {
  it('loads per key and ignores responses for an old key', async () => {
    const resolvers: Record<string, (value: string) => void> = {}
    const signals: AbortSignal[] = []
    const { result, rerender } = renderHook(({ key }) =>
      useRequest(key, (signal) => {
        signals.push(signal)
        return new Promise<string>((resolve) => (resolvers[key] = resolve))
      }),
      { initialProps: { key: 'a' } },
    )
    expect(result.current.loading).toBe(true)

    rerender({ key: 'b' })
    expect(signals[0].aborted).toBe(true)
    await act(async () => resolvers.a('stale'))
    expect(result.current.data).toBeUndefined()

    await act(async () => resolvers.b('fresh'))
    expect(result.current).toMatchObject({ data: 'fresh', loading: false })
  })

  it.each(['resolves', 'rejects'] as const)("keeps the new key's data when the old key's load %s after it", async (late) => {
    const loads: Record<string, Load> = {}
    const { result, rerender } = renderHook(({ key }) =>
      useRequest(key, () => (loads[key] = load()).promise),
      { initialProps: { key: 'a' } },
    )
    rerender({ key: 'b' })

    await act(async () => loads.b.resolve('fresh'))
    await act(async () => (late === 'resolves' ? loads.a.resolve('stale') : loads.a.reject(new Error('stale'))))
    expect(result.current).toMatchObject({ data: 'fresh', error: undefined, loading: false })
  })

  it.each(['resolves', 'rejects'] as const)("keeps a retry's data when the attempt before it %s after it", async (late) => {
    const loads: Load[] = []
    const { result } = renderHook(() =>
      useRequest('k', () => {
        loads.push(load())
        return loads[loads.length - 1].promise
      }),
    )
    act(() => result.current.retry())

    await act(async () => loads[1].resolve('fresh'))
    await act(async () => (late === 'resolves' ? loads[0].resolve('stale') : loads[0].reject(new Error('stale'))))
    expect(result.current).toMatchObject({ data: 'fresh', error: undefined, loading: false })
  })

  it('drops a load that resolves after its key went away, so the key loads afresh when it comes back', async () => {
    const resolvers: ((value: string) => void)[] = []
    const { result, rerender } = renderHook(({ key }: { key: string | null }) =>
      useRequest(key, () => new Promise<string>((resolve) => resolvers.push(resolve))),
      { initialProps: { key: 'a' as string | null } },
    )
    rerender({ key: null })
    // An aborted load can still resolve, e.g. Promise.allSettled with the parts done before the abort.
    await act(async () => resolvers[0]('partial'))

    rerender({ key: 'a' })
    expect(result.current).toMatchObject({ data: undefined, loading: true })
    await act(async () => resolvers[1]('whole'))
    expect(result.current).toMatchObject({ data: 'whole', loading: false })
  })

  it('keeps showing what its key settled to while it loads again after the key went and came back', async () => {
    const loads: Load[] = []
    const { result, rerender } = renderHook(({ key }: { key: string | null }) =>
      useRequest(key, () => {
        loads.push(load())
        return loads[loads.length - 1].promise
      }),
      { initialProps: { key: 'a' as string | null } },
    )
    await act(async () => loads[0].resolve('rows'))
    rerender({ key: null })
    rerender({ key: 'a' })
    expect(result.current).toMatchObject({ data: 'rows', loading: false })
    expect(loads).toHaveLength(2)
    await act(async () => loads[1].resolve('new rows'))
    expect(result.current.data).toBe('new rows')
  })

  it.each([
    { first: 'resolves', settled: { data: 'before' } },
    { first: 'rejects', settled: { error: expect.any(Error) } },
  ] as const)('forgets what its key settled to once the key goes with forgetOnLeave: a first run that $first shows nothing on coming back', async ({ first, settled }) => {
    const loads: Load[] = []
    const { result, rerender } = renderHook(({ key }: { key: string | null }) =>
      useRequest(
        key,
        () => {
          loads.push(load())
          return loads[loads.length - 1].promise
        },
        { forgetOnLeave: true },
      ),
      { initialProps: { key: 'a' as string | null } },
    )
    await act(async () => (first === 'resolves' ? loads[0].resolve('before') : loads[0].reject(new Error('down'))))
    expect(result.current).toMatchObject(settled)

    rerender({ key: null })
    rerender({ key: 'a' })
    expect(result.current).toMatchObject({ data: undefined, error: undefined, loading: true })
    await act(async () => loads[1].resolve('up'))
    expect(result.current).toMatchObject({ data: 'up', error: undefined, loading: false })
  })

  it('skips a null key', () => {
    const load = vi.fn()
    const { result } = renderHook(() => useRequest(null, load))
    expect(load).not.toHaveBeenCalled()
    expect(result.current.loading).toBe(false)
  })

  it('reports errors and retries', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce('ok')
    const { result } = renderHook(() => useRequest('k', load))
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error))

    act(() => result.current.retry())
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.data).toBe('ok'))
    expect(result.current.error).toBeUndefined()
  })
})

describe('useRequest with freshFor', () => {
  it('shares one request between the callers of a key, and asks on its own without freshFor', async () => {
    const load = vi.fn().mockResolvedValue('answer')
    const first = renderHook(() => useRequest('k', load, { freshFor: 0 }))
    const second = renderHook(() => useRequest('k', load, { freshFor: 0 }))
    await waitFor(() => expect(second.result.current.data).toBe('answer'))
    expect(first.result.current.data).toBe('answer')
    expect(load).toHaveBeenCalledTimes(1)

    const own = vi.fn().mockResolvedValue('own')
    renderHook(() => useRequest('own', own))
    renderHook(() => useRequest('own', own))
    await waitFor(() => expect(own).toHaveBeenCalledTimes(2))
  })

  it('shows an answer kept fresh from its first render, without asking again', async () => {
    const load = vi.fn().mockResolvedValue('answer')
    const first = renderHook(() => useRequest('k', load, { freshFor: 60_000 }))
    await waitFor(() => expect(first.result.current.data).toBe('answer'))
    first.unmount()

    const renders: unknown[] = []
    renderHook(() => {
      const state = useRequest('k', load, { freshFor: 60_000 })
      renders.push({ data: state.data, loading: state.loading })
      return state
    })
    expect(renders[0]).toEqual({ data: 'answer', loading: false })
    await act(async () => {})
    expect(load).toHaveBeenCalledTimes(1)

    // A caller that doesn't share asks on its own, the kept answer under its key notwithstanding.
    const own = vi.fn().mockResolvedValue('own')
    const unshared = renderHook(() => useRequest('k', own))
    expect(unshared.result.current).toMatchObject({ data: undefined, loading: true })
    await waitFor(() => expect(unshared.result.current.data).toBe('own'))
  })

  it('asks again on retry rather than take the kept answer', async () => {
    const load = vi.fn().mockResolvedValueOnce('first').mockResolvedValueOnce('second')
    const { result } = renderHook(() => useRequest('k', load, { freshFor: 60_000 }))
    await waitFor(() => expect(result.current.data).toBe('first'))

    act(() => result.current.retry())
    expect(result.current).toMatchObject({ data: undefined, loading: true })
    await waitFor(() => expect(result.current.data).toBe('second'))
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('takes the kept answer for a key it comes back to after a retry on it', async () => {
    const load = vi.fn().mockResolvedValueOnce('a1').mockResolvedValueOnce('a2').mockResolvedValueOnce('b')
    const { result, rerender } = renderHook(({ key }) => useRequest(key, load, { freshFor: 60_000 }), { initialProps: { key: 'a' } })
    await waitFor(() => expect(result.current.data).toBe('a1'))
    act(() => result.current.retry())
    await waitFor(() => expect(result.current.data).toBe('a2'))

    rerender({ key: 'b' })
    await waitFor(() => expect(result.current.data).toBe('b'))
    rerender({ key: 'a' })
    expect(result.current).toMatchObject({ data: 'a2', loading: false })
    await act(async () => {})
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('follows an answer kept for its key later, over its own run on its way (#545)', async () => {
    const first = load()
    const { result } = renderHook(() => useRequest('k', () => first.promise, { freshFor: 60_000 }))
    act(() => sharedRequests.set('k', 'saved'))
    expect(result.current).toMatchObject({ data: 'saved', loading: false })
    // The run went out before the save settled, so its answer may be from before it.
    await act(async () => first.resolve('older'))
    expect(result.current.data).toBe('saved')

    act(() => sharedRequests.set('k', 'again'))
    expect(result.current.data).toBe('again')
  })

  it('takes its key’s next answer after its own run failed, whoever asked for it, and none after that (#906)', async () => {
    const { result } = renderHook(() => useRequest('k', () => Promise.reject(new Error('down')), { freshFor: 60_000 }))
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error))
    const ask = (key: string, answer: string) => act(async () => void (await sharedRequests.get(key, () => Promise.resolve(answer), { freshFor: 0, renew: true })))
    await ask('other', 'another key’s')
    expect(result.current).toMatchObject({ data: undefined, error: expect.any(Error) })
    await ask('k', 'next')
    expect(result.current).toMatchObject({ data: 'next', error: undefined, loading: false })
    // It has an answer now, which another caller's request doesn't change, as any other.
    await ask('k', 'later')
    expect(result.current.data).toBe('next')
  })

  it('takes the answer of a newer request that came before its own run failed (#906)', async () => {
    const own = load()
    const { result } = renderHook(() => useRequest('k', () => own.promise, { freshFor: 60_000 }))
    await act(async () => void (await sharedRequests.get('k', () => Promise.resolve('newer'), { freshFor: 0, renew: true })))
    expect(result.current.loading).toBe(true)
    await act(async () => own.reject(new Error('down')))
    expect(result.current).toMatchObject({ data: 'newer', error: undefined, loading: false })
  })

  it('takes no answer for a key it left after a failure, nor one without freshFor (#906)', async () => {
    const down = () => Promise.reject(new Error('down'))
    const { result, rerender } = renderHook(({ key }) => useRequest(key, () => (key === 'a' ? down() : Promise.resolve(key)), { freshFor: 0 }), {
      initialProps: { key: 'a' },
    })
    const own = renderHook(() => useRequest('a', down))
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error))
    rerender({ key: 'b' })
    await waitFor(() => expect(result.current.data).toBe('b'))
    await act(async () => void (await sharedRequests.get('a', () => Promise.resolve('next'), { freshFor: 0, renew: true })))
    expect(result.current).toMatchObject({ data: 'b', loading: false })
    expect(own.result.current.error).toBeInstanceOf(Error)
  })

  it('follows nothing without freshFor', async () => {
    const own = renderHook(() => useRequest('k', () => Promise.resolve('own')))
    await waitFor(() => expect(own.result.current.data).toBe('own'))
    act(() => sharedRequests.set('k', 'saved'))
    expect(own.result.current.data).toBe('own')
  })

  it('stops following a key it leaves or as it goes', async () => {
    const follow = sharedRequests.follow.bind(sharedRequests)
    const left: string[] = []
    vi.spyOn(sharedRequests, 'follow').mockImplementation((key, listener) => {
      const unfollow = follow(key, listener)
      return () => {
        left.push(key)
        unfollow()
      }
    })
    const { rerender, unmount } = renderHook(({ key }) => useRequest(key, () => Promise.resolve(key), { freshFor: 60_000 }), {
      initialProps: { key: 'a' },
    })
    rerender({ key: 'b' })
    expect(left).toEqual(['a'])
    unmount()
    expect(left).toEqual(['a', 'b'])
  })

  it('cancels a shared request only once no caller waits for it', () => {
    const signals: AbortSignal[] = []
    const load = (signal: AbortSignal) => {
      signals.push(signal)
      return new Promise<string>(() => {})
    }
    const first = renderHook(() => useRequest('k', load, { freshFor: 0 }))
    const second = renderHook(() => useRequest('k', load, { freshFor: 0 }))
    expect(signals).toHaveLength(1)
    first.unmount()
    expect(signals[0].aborted).toBe(false)
    second.unmount()
    expect(signals[0].aborted).toBe(true)
  })
})
