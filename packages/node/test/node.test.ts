import { beforeEach, describe, expect, test } from 'bun:test'
import { clearCache, createNodeEnv, fetchEnv, EnvfrontVerifyError } from '../src/index'
import { hashPayload } from '../../core/src/verify'
import { b64urlEncode } from '../../core/src/base64url'
import { ENV, envelopeBytes, json, makePayload, mockFetch, NOW, PROJECT, PUBLIC_KEY, sign, tick } from '../../core/test/helpers'
import vectors from '../../core/test/vectors/bundle.json'

const v1 = sign(makePayload({ version: 1 }))
const h1 = hashPayload(envelopeBytes(v1))
const v2 = sign(makePayload({ version: 2, prev: h1, values: { API_URL: 'https://api2.example.com', FEATURE_X: 'false' } }))
const base = { projectId: PROJECT, environment: ENV, publicKeys: [PUBLIC_KEY], baseUrl: 'https://cdn.test' }

beforeEach(() => clearCache())

describe('fetchEnv', () => {
  test('fetches, verifies, caches within TTL, revalidates with ETag after TTL', async () => {
    let n = 0
    const { fn, calls } = mockFetch(() => (++n === 1 ? json(v1, 200, { etag: `"${h1}"` }) : new Response(null, { status: 304 })))
    const r = await fetchEnv<{ API_URL: string }>({ ...base, fetch: fn, cacheTtlMs: 50 })
    expect(r).toMatchObject({ version: 1, hash: h1, source: 'fetch', stale: false, expiresAt: null })
    expect(r.values.API_URL).toBe('https://api.example.com')
    const r2 = await fetchEnv({ ...base, fetch: fn, cacheTtlMs: 50 })
    expect(r2.source).toBe('cache')
    expect(calls.length).toBe(1)
    await tick(60)
    const r3 = await fetchEnv({ ...base, fetch: fn, cacheTtlMs: 50 })
    expect(r3.source).toBe('cache')
    expect(calls.length).toBe(2)
    expect((calls[1]!.init!.headers as Record<string, string>)['if-none-match']).toBe(`"${h1}"`)
  })

  test('vector envelope from the Go implementation verifies', async () => {
    const { fn } = mockFetch(() => json(vectors.envelope))
    const r = await fetchEnv({ projectId: 'prj_01HX8KTESTVECTOR', environment: 'production', publicKeys: [vectors.public_key], baseUrl: 'https://cdn.test', fetch: fn })
    expect(r.hash).toBe(vectors.hash)
    expect(r.values.UNICODE).toBe('xin chào <b>&</b>')
  })

  test('tampered -> EnvfrontVerifyError bad_sig', async () => {
    const tam = { ...v1, payload: b64urlEncode(new TextEncoder().encode(new TextDecoder().decode(envelopeBytes(v1)).replace('api.', 'evil.'))) }
    const { fn } = mockFetch(() => json(tam))
    const err = await fetchEnv({ ...base, fetch: fn }).catch((e) => e)
    expect(err).toBeInstanceOf(EnvfrontVerifyError)
    expect(err.reason).toBe('bad_sig')
  })

  test('rollback below the cached version is rejected; same version re-served is a no-op', async () => {
    let body = v2
    const { fn } = mockFetch(() => json(body))
    expect((await fetchEnv({ ...base, fetch: fn, cacheTtlMs: 0 })).version).toBe(2)
    body = v1
    const err = await fetchEnv({ ...base, fetch: fn, cacheTtlMs: 0 }).catch((e) => e)
    expect(err.reason).toBe('rollback')
    body = v2
    expect((await fetchEnv({ ...base, fetch: fn, cacheTtlMs: 0 })).source).toBe('cache')
  })

  test('network failure -> cached copy, else embedded, else network error', async () => {
    const { fn: dead } = mockFetch(() => {
      throw new Error('ECONNREFUSED')
    })
    const e1 = await fetchEnv({ ...base, fetch: dead }).catch((e) => e)
    expect(e1.reason).toBe('network')
    const r = await fetchEnv({ ...base, fetch: dead, embedded: JSON.stringify(v1) })
    expect(r).toMatchObject({ version: 1, source: 'embedded' })
    const { fn: ok } = mockFetch(() => json(v2))
    await fetchEnv({ ...base, fetch: ok, cacheTtlMs: 0 })
    const r2 = await fetchEnv({ ...base, fetch: dead, cacheTtlMs: 0 })
    expect(r2).toMatchObject({ version: 2, source: 'cache' })
  })

  test('offline: embedded only, no fetch call; 404 -> not_found', async () => {
    const { fn, calls } = mockFetch(() => json(v2))
    const r = await fetchEnv({ ...base, fetch: fn, offline: true, embedded: v1 })
    expect(r.version).toBe(1)
    expect(calls.length).toBe(0)
    const { fn: nf } = mockFetch(() => json({ error: { code: 'not_found' } }, 404))
    const err = await fetchEnv({ ...base, fetch: nf }).catch((e) => e)
    expect(err.reason).toBe('not_found')
    expect(err.status).toBe(404)
  })

  test('expired: warn -> stale true; reject -> throws stale', async () => {
    const old = sign(makePayload({ version: 1, expires_at: NOW - 10 }))
    const { fn } = mockFetch(() => json(old))
    const r = await fetchEnv({ ...base, fetch: fn })
    expect(r.stale).toBe(true)
    clearCache()
    const err = await fetchEnv({ ...base, fetch: fn, onStale: 'reject' }).catch((e) => e)
    expect(err.reason).toBe('stale')
  })

  test('project/env mismatch -> mismatch', async () => {
    const { fn } = mockFetch(() => json(v1))
    const err = await fetchEnv({ ...base, environment: 'staging', fetch: fn }).catch((e) => e)
    expect(err.reason).toBe('mismatch')
  })
})

describe('createNodeEnv', () => {
  test('polls without SSE, applies releases, unref timers (process exits)', async () => {
    let body = v1
    const { fn, calls } = mockFetch(() => json(body))
    const env = createNodeEnv<{ API_URL: string }>({ ...base, fetch: fn, pollInterval: 20, timing: { minPollMs: 10 } })
    await env.ready
    expect(env.version).toBe(1)
    body = v2
    await tick(45)
    expect(env.version).toBe(2)
    expect(env.get('API_URL')).toBe('https://api2.example.com')
    expect(calls.length).toBeGreaterThanOrEqual(2)
    expect(calls.every((c) => c.url.endsWith('/latest'))).toBe(true)
    env.close()
  })
})

test('cache is bound to publicKeys: a different trust anchor is not served the cached release', async () => {
  clearCache()
  const { fn, calls } = mockFetch(() => json(v1))
  const ok = await fetchEnv({ ...base, fetch: fn })
  expect(ok.version).toBe(1)
  const bogus = 'ed25519:' + 'A'.repeat(43)
  await expect(fetchEnv({ ...base, publicKeys: [bogus], fetch: fn })).rejects.toMatchObject({ reason: 'unknown_key' })
  expect(calls.length).toBe(2)
})

test('values have a null prototype and never resolve through Object.prototype', async () => {
  clearCache()
  const { fn } = mockFetch(() => json(v1))
  const r = await fetchEnv({ ...base, fetch: fn })
  expect(Object.getPrototypeOf(r.values)).toBeNull()
  expect((r.values as Record<string, unknown>).constructor).toBeUndefined()
  expect(Object.isFrozen(r.values)).toBe(true)
})

test('content-length above 2x maxPayload is rejected before parsing', async () => {
  clearCache()
  const { fn } = mockFetch(() => json(v1, 200, { 'content-length': String(50 * 1024 * 1024) }))
  await expect(fetchEnv({ ...base, fetch: fn, maxPayload: 1024 })).rejects.toMatchObject({ reason: 'too_large' })
})
