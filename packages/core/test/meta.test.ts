import { describe, expect, test } from 'bun:test'
import { createEnv } from '../src/env'
import { hashPayload } from '../src/verify'
import { ENV, envelopeBytes, FakeEventSource, json, makePayload, MemoryStorage, mockFetch, NOW, PROJECT, PUBLIC_KEY, sign, tick } from './helpers'

const base = (over: Record<string, unknown> = {}) => ({
  projectId: PROJECT,
  environment: ENV,
  publicKeys: [PUBLIC_KEY],
  baseUrl: 'https://cdn.test',
  storage: new MemoryStorage(),
  EventSource: FakeEventSource,
  realtime: false,
  pollInterval: 1_000_000,
  timing: { minPollMs: 10 },
  ...over,
})

describe('meta and expiry', () => {
  test('meta before and after apply', () => {
    const env = createEnv(base({ autoStart: false }))
    expect(env.meta).toEqual({ version: 0, hash: '', source: 'embedded', issuedAt: 0, expiresAt: null, stale: false })
    const v1 = sign(makePayload({ version: 1, issued_at: NOW - 5, expires_at: NOW + 3600 }))
    const env2 = createEnv(base({ embedded: v1, autoStart: false }))
    expect(env2.meta).toEqual({ version: 1, hash: hashPayload(envelopeBytes(v1)), source: 'embedded', issuedAt: NOW - 5, expiresAt: NOW + 3600, stale: false })
    env.close()
    env2.close()
  })

  test('subscribe meta carries issuedAt/expiresAt/stale', async () => {
    const v1 = sign(makePayload({ version: 1, expires_at: NOW + 100 }))
    const { fn } = mockFetch(() => json(v1))
    const env = createEnv(base({ fetch: fn }))
    const metas: unknown[] = []
    env.subscribe((_v, m) => metas.push(m))
    await env.ready
    expect(metas[0]).toMatchObject({ version: 1, source: 'fetch', expiresAt: NOW + 100, stale: false })
    env.close()
  })

  test('already expired, warn: applied, meta.stale true, error + stale event once', async () => {
    const v1 = sign(makePayload({ version: 1, expires_at: NOW - 10 }))
    const env = createEnv(base({ embedded: v1, autoStart: false }))
    const stale: unknown[] = []
    const errors: string[] = []
    env.on('stale', (s) => stale.push(s))
    env.on('error', (e) => errors.push(e.reason))
    // listeners registered after the sync embedded apply: the stale event was already emitted at apply time
    expect(env.version).toBe(1)
    expect(env.meta.stale).toBe(true)
    env.close()

    const env2 = createEnv(base({ autoStart: false }))
    const stale2: unknown[] = []
    const errors2: string[] = []
    env2.on('stale', (s) => stale2.push(s))
    env2.on('error', (e) => errors2.push(e.reason))
    const { fn } = mockFetch(() => json(v1))
    const env3 = createEnv(base({ fetch: fn }))
    env3.on('stale', (s) => stale2.push(s))
    env3.on('error', (e) => errors2.push(e.reason))
    await env3.ready
    expect(env3.version).toBe(1)
    expect(env3.meta.stale).toBe(true)
    expect(errors2).toEqual(['stale'])
    expect(stale2).toEqual([{ version: 1, expiresAt: NOW - 10 }])
    env2.close()
    env3.close()
  })

  test('expires in the future: stale event fires when the time passes, once', async () => {
    const exp = Math.floor(Date.now() / 1000) + 1
    const v1 = sign(makePayload({ version: 1, expires_at: exp }))
    const env = createEnv(base({ embedded: v1, autoStart: false }))
    const stale: unknown[] = []
    env.on('stale', (s) => stale.push(s))
    expect(env.meta.stale).toBe(false)
    await tick(2300)
    expect(env.meta.stale).toBe(true)
    expect(stale).toEqual([{ version: 1, expiresAt: exp }])
    env.close()
  })

  test('onStale reject: expired release rejected, meta unchanged', async () => {
    const v1 = sign(makePayload({ version: 1, expires_at: NOW - 10 }))
    const { fn } = mockFetch(() => json(v1))
    const env = createEnv(base({ fetch: fn, onStale: 'reject' }))
    const errors: string[] = []
    env.on('error', (e) => errors.push(e.reason))
    await env.ready
    expect(env.version).toBe(0)
    expect(errors).toEqual(['stale'])
    expect(env.meta.stale).toBe(false)
    env.close()
  })

  test('newer release resets expiry', async () => {
    const v1 = sign(makePayload({ version: 1, expires_at: NOW - 10 }))
    const h1 = hashPayload(envelopeBytes(v1))
    const v2 = sign(makePayload({ version: 2, prev: h1, expires_at: null }))
    let n = 0
    const { fn } = mockFetch(() => json(++n === 1 ? v1 : v2))
    const env = createEnv(base({ fetch: fn }))
    await env.ready
    expect(env.meta.stale).toBe(true)
    await env.refresh()
    expect(env.version).toBe(2)
    expect(env.meta).toMatchObject({ expiresAt: null, stale: false, source: 'fetch' })
    env.close()
  })
})
