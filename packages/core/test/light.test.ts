import { describe, expect, test } from 'bun:test'
import { createEnv, isSupported, newKeySet, verifyChain, verifyEnvelope, kid as kidAsync, hashPayload as hashAsync, type SubtleLike } from '../src/light'
import { hashPayload, kid as kidSync } from '../src/verify'
import { b64urlEncode } from '../src/base64url'
import { ENV, envelopeBytes, FakeEventSource, json, makePayload, MemoryStorage, mockFetch, PROJECT, PUB, PUBLIC_KEY, sign, tick } from './helpers'
import vectors from './vectors/bundle.json'

const v1 = sign(makePayload({ version: 1 }))
const h1 = hashPayload(envelopeBytes(v1))
const v2 = sign(makePayload({ version: 2, prev: h1, values: { API_URL: 'https://api2.example.com', FEATURE_X: 'false' } }))

const base = (over: Record<string, unknown> = {}) => ({
  projectId: PROJECT,
  environment: ENV,
  publicKeys: [PUBLIC_KEY],
  baseUrl: 'https://cdn.test',
  storage: new MemoryStorage(),
  EventSource: FakeEventSource,
  timing: { backoffMs: 5, backoffMaxMs: 20, sseRetryMs: 60, sseMaxFailures: 3, minPollMs: 10 },
  pollInterval: 15,
  ...over,
})

describe('light: WebCrypto verify (Bun SubtleCrypto)', () => {
  test('runtime supports Ed25519', async () => {
    expect(await isSupported()).toBe(true)
  })

  test('kid and hash match the sync (noble) implementation', async () => {
    expect(await kidAsync(PUB)).toBe(kidSync(PUB))
    expect(await hashAsync(envelopeBytes(v1))).toBe(h1)
  })

  test('vector envelope verifies, tampered rejected, unknown kid rejected', async () => {
    const keys = await newKeySet([vectors.public_key])
    expect([...keys.keys()]).toEqual([vectors.kid])
    const ok = await verifyEnvelope(vectors.envelope, keys)
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.value.hash).toBe(vectors.hash)
      expect(new TextDecoder().decode(ok.value.bytes)).toBe(vectors.payload_json)
      expect(ok.value.payload.values.API_URL).toBe('https://api.example.com')
    }
    const tam = await verifyEnvelope({ ...vectors.envelope, payload: vectors.tampered_payload }, keys)
    expect(tam.ok).toBe(false)
    if (!tam.ok) expect(tam.reason).toBe('bad_sig')
    const unk = await verifyEnvelope({ ...vectors.envelope, kid: 'k_deadbeef' }, keys)
    expect(unk.ok).toBe(false)
    if (!unk.ok) expect(unk.reason).toBe('unknown_key')
  })

  test('vector chain verifies; broken link detected', async () => {
    const keys = await newKeySet([vectors.public_key])
    expect((await verifyChain(vectors.chain, keys)).ok).toBe(true)
    const broken = vectors.chain.map((c, i) => (i === 1 ? { ...c, hash: 'sha256:00' } : c))
    const r = await verifyChain(broken, keys)
    expect(r.ok).toBe(false)
  })
})

describe('light: createEnv', () => {
  test('embedded applies after async verify, ready resolves, then fetch', async () => {
    const { fn, calls } = mockFetch(() => json(v2, 200, { etag: `"x"` }))
    const env = createEnv<{ API_URL: string }>(base({ embedded: v1, fetch: fn, realtime: false, pollInterval: 1_000_000 }))
    expect(env.version).toBe(0) // not yet: verification is async
    await env.ready
    expect(env.version).toBeGreaterThanOrEqual(1)
    await tick(20)
    expect(env.version).toBe(2)
    expect(env.get('API_URL')).toBe('https://api2.example.com')
    expect(env.meta.source).toBe('fetch')
    expect(calls.length).toBe(1)
    env.close()
  })

  test('persisted newer than embedded wins; SSE release applied; rollback rejected', async () => {
    const storage = new MemoryStorage()
    storage.setItem(`envfront:${PROJECT}:${ENV}`, JSON.stringify({ version: 2, hash: 'h', envelope: v2 }))
    const { fn } = mockFetch(() => new Response(null, { status: 304 }))
    const env = createEnv(base({ embedded: v1, storage, fetch: fn }))
    const errors: string[] = []
    env.on('error', (e) => errors.push(e.reason))
    await env.ready
    await tick(20)
    expect(env.version).toBe(2)
    expect(env.meta.source).toBe('persisted')
    const es = FakeEventSource.instances[0]!
    expect(es.url).toContain('?since=2')
    es.open()
    es.emit('release', v1) // older
    await tick(20)
    expect(env.version).toBe(2)
    expect(errors).toEqual(['rollback'])
    const v3 = sign(makePayload({ version: 3, prev: hashPayload(envelopeBytes(v2)), values: { API_URL: 'v3' } }))
    es.emit('release', v3)
    await tick(20)
    expect(env.version).toBe(3)
    expect(env.get('API_URL')).toBe('v3')
    env.close()
  })

  test('tampered fetch body rejected with bad_sig, state kept', async () => {
    const tam = { ...v2, payload: b64urlEncode(new TextEncoder().encode(new TextDecoder().decode(envelopeBytes(v2)).replace('api2', 'evil'))) }
    const { fn } = mockFetch(() => json(tam))
    const env = createEnv(base({ embedded: v1, fetch: fn, realtime: false, pollInterval: 1_000_000 }))
    const errors: string[] = []
    env.on('error', (e) => errors.push(e.reason))
    await env.ready
    await tick(20)
    expect(env.version).toBe(1)
    expect(errors).toEqual(['bad_sig'])
    env.close()
  })

  test('unsupported runtime: every release rejected with `unsupported`, ready resolves, values empty', async () => {
    const fake: SubtleLike = {
      importKey: async () => {
        throw new Error('NotSupportedError')
      },
      verify: async () => false,
      digest: async (_a, d) => crypto.subtle.digest('SHA-256', d.slice()),
    }
    const { fn } = mockFetch(() => json(v1))
    const env = createEnv(base({ embedded: v1, fetch: fn, realtime: false, pollInterval: 1_000_000, subtle: fake }))
    const errors: string[] = []
    env.on('error', (e) => errors.push(e.reason))
    await env.ready
    await tick(20)
    expect(env.version).toBe(0)
    expect(Object.keys(env.all())).toEqual([])
    expect(errors).toEqual(['unsupported', 'unsupported'])
    env.close()
  })

  test('subtle without importKey/digest -> unsupported, ready resolves after the fetch attempt', async () => {
    const { fn } = mockFetch(() => new Response(null, { status: 304 }))
    const errors: string[] = []
    const env = createEnv(base({ embedded: v1, realtime: false, pollInterval: 1_000_000, fetch: fn, subtle: {} as unknown as SubtleLike }))
    env.on('error', (e) => errors.push(e.reason))
    await env.ready
    expect(env.version).toBe(0)
    expect(errors).toEqual(['unsupported'])
    env.close()
  })

  test('malformed public key throws at createEnv (misconfiguration)', () => {
    expect(() => createEnv(base({ publicKeys: ['nope'], autoStart: false }))).toThrow()
  })
})
