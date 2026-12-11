// Adversarial inputs: prototype keys, oversized envelopes, malformed prev, dev-only overrides.
import { describe, expect, test } from 'bun:test'
import { createEnv, type EnvError } from '../src/env'
import { decodeEnvelope, MAX_ENVELOPE_PAYLOAD_CHARS, newKeySet, parsePayload, verifyEnvelope } from '../src/verify'
import { b64urlEncode } from '../src/base64url'
import { ENV, envelopeBytes, json, KID, makePayload, MemoryStorage, mockFetch, NOW, PROJECT, PUBLIC_KEY, sign, signBytes } from './helpers'

type Values = { API_URL: string; FEATURE_X: string }
const keys = newKeySet([PUBLIC_KEY])
const enc = (s: string) => new TextEncoder().encode(s)
const rawPayload = (values: string) =>
  `{"v":1,"project":"${PROJECT}","env":"${ENV}","version":1,"issued_at":${NOW - 10},"expires_at":null,"prev":null,"kid":"${KID}","values":${values}}`
const cfg = () => ({ projectId: PROJECT, environment: ENV, publicKeys: [PUBLIC_KEY], baseUrl: 'https://cdn.test', storage: new MemoryStorage(), autoStart: false as const })

describe('prototype safety', () => {
  test('values with __proto__ / constructor / prototype keys are rejected (key regex)', () => {
    for (const k of ['__proto__', 'constructor', 'prototype', 'toString']) {
      expect(() => parsePayload(enc(rawPayload(`{"${k}":"x"}`)))).toThrow(/invalid key/)
    }
  })

  test('a signed payload with a hostile key is rejected even though the signature is valid', () => {
    const e = signBytes(enc(rawPayload('{"__proto__":{"polluted":"1"}}')))
    const r = verifyEnvelope(e, keys)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe('bad_format')
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  test('env.get never resolves through Object.prototype; values have a null prototype', () => {
    const env = createEnv<Values>({ ...cfg(), embedded: sign(makePayload()) })
    expect(env.get('constructor' as 'API_URL')).toBeUndefined()
    expect(env.get('__proto__' as 'API_URL')).toBeUndefined()
    expect(env.get('hasOwnProperty' as 'API_URL')).toBeUndefined()
    expect(Object.getPrototypeOf(env.all())).toBeNull()
    expect(Object.isFrozen(env.all())).toBe(true)
    expect(env.get('API_URL')).toBe('https://api.example.com')
    env.close()
  })

  test('non-string values are rejected', () => {
    expect(() => parsePayload(enc(rawPayload('{"API_URL":1}')))).toThrow(/must be a string/)
    expect(() => parsePayload(enc(rawPayload('{"API_URL":null}')))).toThrow(/must be a string/)
    expect(() => parsePayload(enc(rawPayload('{"API_URL":{"a":"b"}}')))).toThrow(/must be a string/)
  })
})

describe('size and format guards before crypto', () => {
  test('oversized payload string is rejected before base64 decoding and signature check', () => {
    const e = { payload: 'A'.repeat(MAX_ENVELOPE_PAYLOAD_CHARS + 1), sig: b64urlEncode(new Uint8Array(64)), kid: KID }
    const r = decodeEnvelope(e, keys)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe('too_large')
    expect(verifyEnvelope(e, keys).ok).toBe(false)
  })

  test('oversized sig string is rejected before decoding', () => {
    const r = decodeEnvelope({ payload: 'AAAA', sig: 'A'.repeat(200), kid: KID }, keys)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe('bad_format')
  })

  test('malformed base64url never throws out of verifyEnvelope', () => {
    for (const bad of ['!!!', 'A', 'ab cd', '====', '\u0000']) {
      const r = verifyEnvelope({ payload: bad, sig: bad, kid: KID }, keys)
      expect(r.ok).toBe(false)
    }
    expect(verifyEnvelope(null as unknown as { payload: string; sig: string; kid: string }, keys).ok).toBe(false)
    expect(verifyEnvelope({ payload: 1, sig: [], kid: {} } as unknown as { payload: string; sig: string; kid: string }, keys).ok).toBe(false)
  })

  test('prev must be sha256:<64 hex>', () => {
    for (const prev of ['sha256:zz', 'sha256:', 'sha256:' + 'A'.repeat(64), 'md5:' + 'a'.repeat(64)]) {
      expect(() => parsePayload(envelopeBytes(sign(makePayload({ version: 2, prev }))))).toThrow(/prev/)
    }
    expect(parsePayload(envelopeBytes(sign(makePayload({ version: 2, prev: 'sha256:' + 'a'.repeat(64) })))).prev).toBe('sha256:' + 'a'.repeat(64))
  })

  test('content-length above 2x maxPayload is rejected without parsing the body', async () => {
    let parsed = false
    const { fn } = mockFetch(() => {
      const res = json(sign(makePayload()), 200, { 'content-length': String(10 * 1024 * 1024) })
      const orig = res.json.bind(res)
      res.json = () => {
        parsed = true
        return orig()
      }
      return res
    })
    const env = createEnv<Values>({ ...cfg(), fetch: fn, realtime: false, autoStart: true, maxPayload: 1024 })
    const errors: EnvError[] = []
    env.on('error', (e) => errors.push(e))
    await env.ready
    expect(errors.map((e) => e.reason)).toContain('too_large')
    expect(parsed).toBe(false)
    expect(env.version).toBe(0)
    env.close()
  })
})

describe('dev-only helpers', () => {
  test('override() is a no-op without devOverrides and reports override_disabled', () => {
    const env = createEnv<Values>({ ...cfg(), embedded: sign(makePayload()) })
    const errors: EnvError[] = []
    env.on('error', (e) => errors.push(e))
    env.override({ API_URL: 'http://evil' })
    expect(env.get('API_URL')).toBe('https://api.example.com')
    expect(errors[0]?.reason).toBe('override_disabled')
    env.close()
  })

  test('override() with devOverrides merges only string values and keeps a null prototype', () => {
    const env = createEnv<Values>({ ...cfg(), embedded: sign(makePayload()), devOverrides: true })
    env.override({ API_URL: 'http://localhost', FEATURE_X: 1 as unknown as string })
    expect(env.get('API_URL')).toBe('http://localhost')
    expect(env.get('FEATURE_X')).toBe('true')
    expect(Object.getPrototypeOf(env.all())).toBeNull()
    env.close()
  })

  test('?__envfront_env is ignored unless devOverrides/allowQueryOverride', () => {
    const desc = Object.getOwnPropertyDescriptor(globalThis, 'location')
    Object.defineProperty(globalThis, 'location', { value: { search: '?__envfront_env=staging' }, configurable: true, writable: true })
    try {
      const a = createEnv<Values>({ ...cfg() })
      expect(a.environment).toBe(ENV)
      a.close()
      const b = createEnv<Values>({ ...cfg(), devOverrides: true })
      expect(b.environment).toBe('staging')
      b.close()
    } finally {
      if (desc) Object.defineProperty(globalThis, 'location', desc)
      else delete (globalThis as { location?: unknown }).location
    }
  })

  test('environment() throwing surfaces a clear error', () => {
    expect(() =>
      createEnv<Values>({
        ...cfg(),
        environment: () => {
          throw new Error('boom')
        },
      }),
    ).toThrow(/environment\(\) threw: boom/)
  })
})
