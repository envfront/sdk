import { describe, expect, test } from 'bun:test'
import { checkPayload, newKeySet, parsePayload, parsePublicKey, validateValues, verifyEnvelope, VerifyError } from '../src/verify'
import { b64urlDecode, b64urlEncode } from '../src/base64url'
import { ENV, envelopeBytes, KID, makePayload, NOW, PROJECT, PUBLIC_KEY, sign, signBytes } from './helpers'

const keys = newKeySet([PUBLIC_KEY])
const opts = { project: PROJECT, env: ENV, current: { version: 0, hash: '' }, now: NOW }

describe('base64url', () => {
  test('round trip + rejects invalid', () => {
    const b = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255])
    expect(b64urlDecode(b64urlEncode(b))).toEqual(b)
    expect(() => b64urlDecode('a+b')).toThrow()
    expect(() => b64urlDecode('abcde')).toThrow()
  })
})

describe('parsePublicKey', () => {
  test('rejects wrong prefix / length', () => {
    expect(() => parsePublicKey('rsa:abc')).toThrow(VerifyError)
    expect(() => parsePublicKey('ed25519:abc')).toThrow(VerifyError)
  })
})

describe('verifyEnvelope', () => {
  test('valid', () => {
    const e = sign(makePayload())
    const r = verifyEnvelope(e, keys)
    expect(r.ok).toBe(true)
  })
  test('one byte of payload flipped -> bad_sig', () => {
    const e = sign(makePayload())
    const bytes = envelopeBytes(e)
    bytes[bytes.length - 2]! ^= 1
    const r = verifyEnvelope({ ...e, payload: b64urlEncode(bytes) }, keys)
    expect(!r.ok && r.reason).toBe('bad_sig')
  })
  test('sig modified -> bad_sig', () => {
    const e = sign(makePayload())
    const sig = b64urlDecode(e.sig)
    sig[10]! ^= 1
    const r = verifyEnvelope({ ...e, sig: b64urlEncode(sig) }, keys)
    expect(!r.ok && r.reason).toBe('bad_sig')
  })
  test('unknown kid', () => {
    const r = verifyEnvelope({ ...sign(makePayload()), kid: 'k_00000000' }, keys)
    expect(!r.ok && r.reason).toBe('unknown_key')
  })
  test('signed by another key under same kid -> bad_sig', () => {
    const other = new Uint8Array(32).fill(9)
    const e = sign(makePayload(), other)
    const r = verifyEnvelope({ ...e, kid: KID }, keys)
    expect(!r.ok && r.reason).toBe('bad_sig')
  })
  test('malformed envelope / payload', () => {
    expect(verifyEnvelope({ payload: '!!', sig: 'x', kid: KID }, keys).ok).toBe(false)
    const notJson = signBytes(new TextEncoder().encode('{not json'))
    const r = verifyEnvelope(notJson, keys)
    expect(!r.ok && r.reason).toBe('bad_format')
    const wrongV = sign({ ...makePayload(), v: 2 })
    expect(!verifyEnvelope(wrongV, keys).ok).toBe(true)
    const kidMismatch = sign(makePayload({ kid: 'k_other000' }))
    const km = verifyEnvelope(kidMismatch, keys)
    expect(!km.ok && km.reason).toBe('bad_format')
  })
  test('lowercase key name rejected, unknown fields tolerated', () => {
    const bad = sign(makePayload({ values: { lower: 'x' } }))
    const r = verifyEnvelope(bad, keys)
    expect(!r.ok && r.reason).toBe('bad_format')
    const extra = signBytes(new TextEncoder().encode(JSON.stringify({ ...makePayload(), future_field: 1 })))
    expect(verifyEnvelope(extra, keys).ok).toBe(true)
  })
})

describe('checkPayload', () => {
  const bytes = new Uint8Array(100)
  test('ok', () => {
    const r = checkPayload(makePayload(), bytes, opts)
    expect(r).toEqual({ ok: true, value: { gap: false, stale: false } })
  })
  test('mismatch project / env', () => {
    expect(!checkPayload(makePayload({ project: 'prj_x' }), bytes, opts).ok).toBe(true)
    const r = checkPayload(makePayload({ env: 'staging' }), bytes, opts)
    expect(!r.ok && r.reason).toBe('mismatch')
  })
  test('rollback: version <= current', () => {
    const r = checkPayload(makePayload({ version: 5 }), bytes, { ...opts, current: { version: 5, hash: 'sha256:aa' } })
    expect(!r.ok && r.reason).toBe('rollback')
    const r2 = checkPayload(makePayload({ version: 4 }), bytes, { ...opts, current: { version: 5, hash: 'sha256:aa' } })
    expect(!r2.ok && r2.reason).toBe('rollback')
  })
  test('future issued_at beyond skew', () => {
    const r = checkPayload(makePayload({ issued_at: NOW + 301 }), bytes, opts)
    expect(!r.ok && r.reason).toBe('future')
    expect(checkPayload(makePayload({ issued_at: NOW + 299 }), bytes, opts).ok).toBe(true)
  })
  test('stale warn vs reject', () => {
    const p = makePayload({ expires_at: NOW - 1 })
    const warn = checkPayload(p, bytes, opts)
    expect(warn.ok && warn.value.stale).toBe(true)
    const rej = checkPayload(p, bytes, { ...opts, onStale: 'reject' })
    expect(!rej.ok && rej.reason).toBe('stale')
  })
  test('gap when prev does not link', () => {
    const r = checkPayload(makePayload({ version: 7, prev: 'sha256:zz' }), bytes, { ...opts, current: { version: 3, hash: 'sha256:bb' } })
    expect(r.ok && r.value.gap).toBe(true)
    const linked = checkPayload(makePayload({ version: 4, prev: 'sha256:bb' }), bytes, { ...opts, current: { version: 3, hash: 'sha256:bb' } })
    expect(linked.ok && linked.value.gap).toBe(false)
  })
  test('too_large', () => {
    const r = checkPayload(makePayload(), bytes, { ...opts, maxPayload: 10 })
    expect(!r.ok && r.reason).toBe('too_large')
  })
})

describe('parsePayload / validateValues', () => {
  test('value too large', () => {
    expect(() => validateValues({ A: 'x'.repeat(8 * 1024 + 1) })).toThrow(VerifyError)
  })
  test('values default to {}', () => {
    const p = parsePayload(new TextEncoder().encode(JSON.stringify({ ...makePayload(), values: undefined })))
    expect(p.values).toEqual({})
  })
})
