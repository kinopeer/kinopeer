import { describe, expect, it, vi } from 'vitest'
import { BATCH_TIMEOUT_MS, PostHogBatchError, postHogBatchTransport } from './posthogBatch'
import type { CapturedEvent } from './usageCapture'

const EVENT: CapturedEvent = {
  event: '$pageview',
  distinct_id: '6f1c1c0e-2b1a-4c55-9a43-0d3a3f0b9e11',
  timestamp: '2026-12-05T12:00:00.000Z',
  properties: { $pathname: '/', version: '0.9.0', build: 'server', $process_person_profile: false },
}

function fakeFetch(status = 200) {
  return vi.fn<typeof fetch>(async () => new Response('{"status":"Ok"}', { status }))
}

describe('postHogBatchTransport', () => {
  it("posts the events as PostHog's batch API takes them, with the project key", async () => {
    const fetch = fakeFetch()
    await postHogBatchTransport({ url: 'https://relay.example.org/batch/', apiKey: 'phc_test', fetch })([EVENT])
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('https://relay.example.org/batch/')
    expect(init?.method).toBe('POST')
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json')
    expect(JSON.parse(String(init?.body))).toEqual({ api_key: 'phc_test', batch: [EVENT] })
  })

  it('adds the headers it is given, and keeps the body JSON whatever they say', async () => {
    const fetch = fakeFetch()
    await postHogBatchTransport({ url: 'https://example.org/batch/', apiKey: 'phc_test', headers: { 'User-Agent': 'Kinopeer/0.9.0', 'Content-Type': 'text/plain' }, fetch })([EVENT])
    const headers = new Headers(fetch.mock.calls[0][1]?.headers)
    expect(headers.get('User-Agent')).toBe('Kinopeer/0.9.0')
    expect(headers.get('Content-Type')).toBe('application/json')
  })

  it('asks for keepalive only when told to', async () => {
    const fetch = fakeFetch()
    await postHogBatchTransport({ url: 'https://example.org/batch/', apiKey: 'phc_test', fetch })([EVENT])
    await postHogBatchTransport({ url: 'https://example.org/batch/', apiKey: 'phc_test', keepalive: true, fetch })([EVENT])
    expect(fetch.mock.calls.map(([, init]) => init?.keepalive)).toEqual([false, true])
  })

  it('sends the JSON body as plain text when told to, a type that needs no CORS preflight', async () => {
    const fetch = fakeFetch()
    await postHogBatchTransport({ url: 'https://relay.example.org/batch/', apiKey: 'phc_test', plainText: true, fetch })([EVENT])
    const init = fetch.mock.calls[0][1]
    expect(new Headers(init?.headers).get('Content-Type')).toBe('text/plain;charset=UTF-8')
    expect(JSON.parse(String(init?.body))).toEqual({ api_key: 'phc_test', batch: [EVENT] })
  })

  it('follows a redirect unless told not to', async () => {
    const fetch = fakeFetch()
    await postHogBatchTransport({ url: 'https://example.org/batch/', apiKey: 'phc_test', fetch })([EVENT])
    await postHogBatchTransport({ url: 'https://example.org/batch/', apiKey: 'phc_test', redirect: 'manual', fetch })([EVENT])
    expect(fetch.mock.calls.map(([, init]) => init?.redirect)).toEqual(['follow', 'manual'])
  })

  it('sends with the signal AbortSignal.timeout gives for the time', async () => {
    // That the signal aborts after the time is the platform's own behavior; this checks the hand-off.
    const signal = new AbortController().signal
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(signal)
    const fetch = fakeFetch()
    await postHogBatchTransport({ url: 'https://example.org/batch/', apiKey: 'phc_test', timeoutMs: 5, fetch })([EVENT])
    await postHogBatchTransport({ url: 'https://example.org/batch/', apiKey: 'phc_test', fetch })([EVENT])
    expect(timeout.mock.calls).toEqual([[5], [BATCH_TIMEOUT_MS]])
    expect(fetch.mock.calls[0][1]?.signal).toBe(signal)
  })

  it('rejects with the status when the batch was not taken', async () => {
    const send = postHogBatchTransport({ url: 'https://example.org/batch/', apiKey: 'phc_test', fetch: fakeFetch(400) })
    await expect(send([EVENT])).rejects.toEqual(new PostHogBatchError(400))
    await expect(send([EVENT])).rejects.toMatchObject({ status: 400 })
  })
})
