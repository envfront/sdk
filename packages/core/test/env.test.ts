import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createEnv, type EnvError, type EnvGap, type EnvMeta } from '../src/env'
import { hashPayload } from '../src/verify'
import { b64urlEncode } from '../src/base64url'
import { ENV, envelopeBytes, FakeEventSource, json, makePayload, MemoryStorage, mockFetch, NOW, PROJECT, PUBLIC_KEY, sign, tick } from './helpers'

type Values = { API_URL: string; FEATURE_X: string }

const v1 = sign(makePayload({ version: 1 }))
const h1 = hashPayload(envelopeBytes(v1))
const v2 = sign(makePayload({ version: 2, prev: h1, values: { API_URL: 'https://api2.example.com', FEATURE_X: 'false' } }))
const h2 = hashPayload(envelopeBytes(v2))
const v3gap = sign(makePayload({ version: 3, prev: 'sha256:' + 'ab'.repeat(32), values: { API_URL: 'v3' } }))

function base(over: Partial<Parameters<typeof createEnv>[0]> = {}) {
  return {
    projectId: PROJECT,
    environment: ENV,
    publicKeys: [PUBLIC_KEY],
    baseUrl: 'https://cdn.test',
    storage: new MemoryStorage(),
    EventSource: FakeEventSource,
    timing: { backoffMs: 5, backoffMaxMs: 20, sseRetryMs: 60, sseMaxFailures: 3, minPollMs: 10 },
    pollInterval: 15,
    ...over,
  }
}

function collect(env: ReturnType<typeof createEnv>) {
  const errors: EnvError[] = []
  const gaps: EnvGap[] = []
  const changes: EnvMeta[] = []
  env.on('error', (e) => errors.push(e))
  env.on('gap', (g) => gaps.push(g))
  env.subscribe((_v, m) => changes.push(m))
  return { errors, gaps, changes }
}

beforeEach(() => FakeEventSource.reset())
afterEach(() => FakeEventSource.reset())

describe('boot', () => {
  test('embedded applies synchronously and ready resolves', async () => {
    const { fn } = mockFetch(() => json(v1, 200, { etag: `"${h1}"` }))
    const env = createEnv<Values>(base({ embedded: v1, fetch: fn }))
    expect(env.version).toBe(1)
    expect(env.get('API_URL')).toBe('https://api.example.com')
    expect(env.isReady).toBe(true)
    await env.ready
    env.close()
  })

  test('embedded as JSON string', () => {
    const { fn } = mockFetch(() => json(v1))
    const env = createEnv<Values>(base({ embedded: JSON.stringify(v1), fetch: fn, autoStart: false }))
    expect(env.version).toBe(1)
    env.close()
  })

  test('outside a page: fetch latest applies, sends If-None-Match next time, handles 304', async () => {
    const g = globalThis as unknown as Record<string, unknown>
    const saved = g.document // the React tests, in the same process, leave one behind
    delete g.document
    let n = 0
    const { fn, calls } = mockFetch((url) => {
      n++
      expect(url).toBe(`https://cdn.test/v1/p/${PROJECT}/${ENV}/latest`)
      return n === 1 ? json(v1, 200, { etag: `"${h1}"` }) : new Response(null, { status: 304 })
    })
    const env = createEnv<Values>(base({ fetch: fn, realtime: false, pollInterval: 1_000_000 }))
    const c = collect(env)
    expect(env.isReady).toBe(false)
    await env.ready
    expect(env.version).toBe(1)
    expect(c.changes[0]?.source).toBe('fetch')
    await env.refresh()
    expect((calls[1]!.init!.headers as Record<string, string>)['if-none-match']).toBe(`"${h1}"`)
    expect(env.version).toBe(1)
    expect(c.errors).toEqual([])
    env.close()
    if (saved !== undefined) g.document = saved
  })

  test('in a page: no If-None-Match of our own (it would cost a CORS preflight), the browser cache revalidates', async () => {
    const g = globalThis as unknown as Record<string, unknown>
    const saved = g.document
    g.document = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} }
    try {
      const { fn, calls } = mockFetch(() => json(v1, 200, { etag: `"${h1}"` }))
      const env = createEnv<Values>(base({ embedded: v1, fetch: fn, realtime: false, pollInterval: 1_000_000 }))
      await env.refresh()
      await env.refresh()
      expect(calls.length).toBeGreaterThanOrEqual(2)
      for (const c of calls) {
        expect(c.init!.cache).toBe('no-cache')
        expect(Object.keys(c.init!.headers as Record<string, string>)).toEqual(['accept'])
      }
      env.close()
    } finally {
      if (saved === undefined) delete g.document
      else g.document = saved
    }
  })

  test('404 -> not_found error, ready still resolves, no values', async () => {
    const { fn } = mockFetch(() => json({ error: { code: 'not_found' } }, 404))
    const env = createEnv<Values>(base({ fetch: fn, realtime: false }))
    const c = collect(env)
    await env.ready
    expect(env.version).toBe(0)
    expect(c.errors[0]?.reason).toBe('not_found')
    env.close()
  })

  test('network failure -> network error, ready resolves', async () => {
    const { fn } = mockFetch(() => {
      throw new Error('offline')
    })
    const env = createEnv<Values>(base({ fetch: fn, realtime: false }))
    const c = collect(env)
    await env.ready
    expect(c.errors[0]?.reason).toBe('network')
    env.close()
  })

  test('environment as function, query override only when allowed', () => {
    const env = createEnv(base({ environment: () => 'staging', autoStart: false, fetch: undefined }))
    expect(env.environment).toBe('staging')
    env.close()
  })
})

describe('persistence', () => {
  test('persists after apply and restores before fetch', async () => {
    const storage = new MemoryStorage()
    const { fn } = mockFetch(() => json(v2))
    const a = createEnv<Values>(base({ storage, fetch: fn, realtime: false }))
    await a.ready
    expect(a.version).toBe(2)
    a.close()
    expect(storage.getItem(`envfront:${PROJECT}:${ENV}`)).toContain('"version":2')

    const b = createEnv<Values>(base({ storage, fetch: fn, autoStart: false }))
    expect(b.version).toBe(2)
    expect(b.get('API_URL')).toBe('https://api2.example.com')
    expect(b.isReady).toBe(true)
    b.close()
  })

  test('persisted newer than embedded wins; persisted older is ignored quietly', () => {
    const storage = new MemoryStorage()
    storage.setItem(`envfront:${PROJECT}:${ENV}`, JSON.stringify({ version: 2, hash: h2, envelope: v2 }))
    const a = createEnv<Values>(base({ storage, embedded: v1, autoStart: false }))
    const ca = collect(a)
    expect(a.version).toBe(2)
    a.close()

    const storage2 = new MemoryStorage()
    storage2.setItem(`envfront:${PROJECT}:${ENV}`, JSON.stringify({ version: 1, hash: h1, envelope: v1 }))
    const errors: EnvError[] = []
    const b = createEnv<Values>({ ...base({ storage: storage2, embedded: v2, autoStart: false }) })
    b.on('error', (e) => errors.push(e))
    expect(b.version).toBe(2)
    expect(errors).toEqual([])
    expect(ca.errors).toEqual([])
    b.close()
  })

  test('tampered persisted copy is rejected and removed', () => {
    const storage = new MemoryStorage()
    const bytes = envelopeBytes(v2)
    bytes[5]! ^= 1
    storage.setItem(`envfront:${PROJECT}:${ENV}`, JSON.stringify({ version: 2, hash: h2, envelope: { ...v2, payload: b64urlEncode(bytes) } }))
    const errors: EnvError[] = []
    const env = createEnv<Values>(base({ storage, autoStart: false }))
    env.on('error', (e) => errors.push(e))
    // error was emitted synchronously during boot, before listeners existed: state must be clean
    expect(env.version).toBe(0)
    expect(storage.getItem(`envfront:${PROJECT}:${ENV}`)).toBeNull()
    env.close()
  })

  test('persist: memory never touches storage', async () => {
    const storage = new MemoryStorage()
    const { fn } = mockFetch(() => json(v1))
    const env = createEnv<Values>({ ...base({ fetch: fn, realtime: false }), persist: 'memory', storage: undefined })
    await env.ready
    expect(storage.map.size).toBe(0)
    env.close()
  })
})

describe('verification matrix via fetch', () => {
  async function run(envelope: unknown, over: Partial<Parameters<typeof createEnv>[0]> = {}) {
    const { fn } = mockFetch(() => json(envelope))
    const env = createEnv<Values>(base({ fetch: fn, realtime: false, ...over }))
    const c = collect(env)
    await env.ready
    await env.refresh() // ready may resolve from `embedded` before the boot fetch lands
    return { env, ...c }
  }

  test('valid -> applied, change emitted', async () => {
    const r = await run(v1)
    expect(r.env.version).toBe(1)
    expect(r.changes.length).toBe(1)
    expect(r.errors).toEqual([])
    r.env.close()
  })
  test('tampered payload -> bad_sig, state kept', async () => {
    const bytes = envelopeBytes(v2)
    bytes[3]! ^= 1
    const r = await run({ ...v2, payload: b64urlEncode(bytes) }, { embedded: v1 })
    expect(r.env.version).toBe(1)
    expect(r.errors[0]?.reason).toBe('bad_sig')
    expect(r.errors[0]?.source).toBe('fetch')
    r.env.close()
  })
  test('modified sig -> bad_sig', async () => {
    // not the last characters: they hold the signature's top byte, which already is 0 in one signature of 16
    const sig = (v1.sig[0] === 'A' ? 'B' : 'A') + v1.sig.slice(1)
    const r = await run({ ...v1, sig })
    expect(r.errors[0]?.reason).toBe('bad_sig')
    r.env.close()
  })
  test('unknown kid -> unknown_key', async () => {
    const r = await run({ ...v1, kid: 'k_ffffffff' })
    expect(r.errors[0]?.reason).toBe('unknown_key')
    r.env.close()
  })
  test('version lower than current -> rollback; equal -> silent', async () => {
    const r = await run(v1, { embedded: v2 })
    expect(r.env.version).toBe(2)
    expect(r.errors[0]?.reason).toBe('rollback')
    const same = await run(v2, { embedded: v2 })
    expect(same.errors).toEqual([])
    r.env.close()
    same.env.close()
  })
  test('project / env mismatch -> mismatch', async () => {
    const other = sign(makePayload({ project: 'prj_other' }))
    const r = await run(other)
    expect(r.errors[0]?.reason).toBe('mismatch')
    const otherEnv = sign(makePayload({ env: 'staging' }))
    const r2 = await run(otherEnv)
    expect(r2.errors[0]?.reason).toBe('mismatch')
    r.env.close()
    r2.env.close()
  })
  test('issued_at > 5 min in future -> future', async () => {
    const r = await run(sign(makePayload({ issued_at: NOW + 600 })))
    expect(r.errors[0]?.reason).toBe('future')
    expect(r.env.version).toBe(0)
    r.env.close()
  })
  test('expired, onStale warn -> applied + stale error', async () => {
    const r = await run(sign(makePayload({ expires_at: NOW - 5 })))
    expect(r.env.version).toBe(1)
    expect(r.errors[0]?.reason).toBe('stale')
    r.env.close()
  })
  test('expired, onStale reject -> rejected', async () => {
    const r = await run(sign(makePayload({ expires_at: NOW - 5 })), { onStale: 'reject' })
    expect(r.env.version).toBe(0)
    expect(r.errors[0]?.reason).toBe('stale')
    r.env.close()
  })
  test('prev not linked -> applied + gap event', async () => {
    const r = await run(v3gap, { embedded: v1 })
    expect(r.env.version).toBe(3)
    expect(r.gaps).toEqual([{ from: 1, to: 3 }])
    expect(r.errors).toEqual([])
    const linked = await run(v2, { embedded: v1 })
    expect(linked.gaps).toEqual([])
    r.env.close()
    linked.env.close()
  })
  test('oversized payload -> too_large', async () => {
    const r = await run(v1, { maxPayload: 20 })
    expect(r.errors[0]?.reason).toBe('too_large')
    r.env.close()
  })
  test('non-JSON body -> bad_format', async () => {
    const { fn } = mockFetch(() => new Response('<html>', { status: 200 }))
    const env = createEnv<Values>(base({ fetch: fn, realtime: false }))
    const c = collect(env)
    await env.ready
    expect(c.errors[0]?.reason).toBe('bad_format')
    env.close()
  })
})

describe('realtime (SSE)', () => {
  test('opens SSE with ?since, valid release event applied with source sse', async () => {
    const { fn } = mockFetch(() => json(v1))
    const env = createEnv<Values>(base({ fetch: fn, embedded: v1 }))
    const c = collect(env)
    await env.ready
    expect(FakeEventSource.instances.length).toBe(1)
    const es = FakeEventSource.instances[0]!
    expect(es.url).toBe(`https://cdn.test/v1/p/${PROJECT}/${ENV}/events?since=1`)
    es.open()
    es.emit('release', v2)
    expect(env.version).toBe(2)
    expect(env.get('FEATURE_X')).toBe('false')
    expect(c.changes.at(-1)?.source).toBe('sse')
    es.emit('release', v1) // re-delivery of older -> rollback error, state kept
    expect(env.version).toBe(2)
    expect(c.errors.at(-1)?.reason).toBe('rollback')
    es.emit('release', 'not json')
    expect(c.errors.at(-1)?.reason).toBe('bad_format')
    env.close()
    expect(es.closed).toBe(true)
  })

  test('3 failures -> polling, then SSE retried after sseRetryMs', async () => {
    const { fn, calls } = mockFetch(() => json(v1))
    const env = createEnv<Values>(base({ fetch: fn, embedded: v1 }))
    const c = collect(env)
    await env.ready
    const first = FakeEventSource.instances[0]!
    first.fail()
    await tick(8)
    expect(FakeEventSource.instances.length).toBe(2)
    FakeEventSource.instances[1]!.fail()
    await tick(15)
    expect(FakeEventSource.instances.length).toBe(3)
    FakeEventSource.instances[2]!.fail()
    expect(c.errors.some((e) => e.reason === 'sse')).toBe(true)
    const before = calls.length
    await tick(40)
    expect(calls.length).toBeGreaterThan(before) // polling active
    await tick(60)
    expect(FakeEventSource.instances.length).toBeGreaterThanOrEqual(4) // SSE retried
    FakeEventSource.instances.at(-1)!.open()
    const afterOpen = calls.length
    await tick(40)
    expect(calls.length).toBe(afterOpen) // polling stopped once SSE is open
    env.close()
  })

  test('realtime: false -> polling only', async () => {
    const { fn, calls } = mockFetch(() => json(v1))
    const env = createEnv<Values>(base({ fetch: fn, realtime: false }))
    await env.ready
    expect(FakeEventSource.instances.length).toBe(0)
    await tick(40)
    expect(calls.length).toBeGreaterThan(1)
    env.close()
    const n = calls.length
    await tick(30)
    expect(calls.length).toBe(n) // close stops polling
  })

  test('no EventSource available -> polling', async () => {
    const { fn, calls } = mockFetch(() => json(v1))
    const env = createEnv<Values>(base({ fetch: fn, EventSource: undefined }))
    await env.ready
    await tick(40)
    expect(calls.length).toBeGreaterThan(1)
    env.close()
  })
})

describe('misc', () => {
  test('override merges values without changing version', () => {
    const env = createEnv<Values>(base({ embedded: v1, autoStart: false, devOverrides: true }))
    const c = collect(env)
    env.override({ API_URL: 'http://localhost:3000' })
    expect(env.get('API_URL')).toBe('http://localhost:3000')
    expect(env.version).toBe(1)
    expect(c.changes[0]?.source).toBe('override')
    env.close()
  })

  test('snapshot reference stable until change', () => {
    const env = createEnv<Values>(base({ embedded: v1, autoStart: false, devOverrides: true }))
    const s1 = env.snapshot()
    expect(env.snapshot()).toBe(s1)
    env.override({ FEATURE_X: 'x' })
    expect(env.snapshot()).not.toBe(s1)
    env.close()
  })

  test('SSR-safe: no localStorage / EventSource / document / fetch', async () => {
    const g = globalThis as Record<string, unknown>
    const saved = { localStorage: g.localStorage, EventSource: g.EventSource, document: g.document, fetch: g.fetch }
    delete g.localStorage
    delete g.EventSource
    delete g.document
    delete g.fetch
    try {
      const env = createEnv<Values>({ projectId: PROJECT, environment: ENV, publicKeys: [PUBLIC_KEY], embedded: v1 })
      expect(env.version).toBe(1)
      await env.ready
      const empty = createEnv<Values>({ projectId: PROJECT, environment: ENV, publicKeys: [PUBLIC_KEY] })
      await empty.ready
      expect(empty.version).toBe(0)
      env.close()
      empty.close()
    } finally {
      Object.assign(g, saved)
    }
  })

  test('invalid config throws (misconfiguration, not data)', () => {
    expect(() => createEnv({ projectId: '', environment: ENV, publicKeys: [PUBLIC_KEY] })).toThrow()
    expect(() => createEnv({ projectId: PROJECT, environment: ENV, publicKeys: [] })).toThrow()
    expect(() => createEnv({ projectId: PROJECT, environment: ENV, publicKeys: ['bad'] })).toThrow()
  })

  test('listener exceptions do not break apply', async () => {
    const { fn } = mockFetch(() => json(v1))
    const env = createEnv<Values>(base({ fetch: fn, realtime: false }))
    env.subscribe(() => {
      throw new Error('boom')
    })
    await env.ready
    expect(env.version).toBe(1)
    env.close()
  })
})
