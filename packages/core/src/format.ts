// Wire format, validation and policy checks. No crypto dependency: shared by the
// noble-based default entry and the WebCrypto "light" entry.
import { b64urlDecode, b64urlEncode } from './base64url'

/** Prepended to payload bytes before signing (domain separation). */
export const DOMAIN = 'envfront/release/v1\n'
export const FORMAT_VERSION = 1
export const PUBLIC_KEY_PREFIX = 'ed25519:'
export const HASH_PREFIX = 'sha256:'
export const KID_PREFIX = 'k_'
export const MAX_KEY_LEN = 128
export const MAX_VALUE_LEN = 8 * 1024
/** Tolerated issued_at drift into the future, seconds. */
export const CLOCK_SKEW = 300
/** Hard cap on the base64url payload string, checked before any decoding or signature work. */
export const MAX_ENVELOPE_PAYLOAD_CHARS = 1_048_576
/** A 64-byte signature is 86 base64url chars; anything longer is rejected before decoding. */
export const MAX_SIG_CHARS = 128

const KEY_RE = /^[A-Z][A-Z0-9_]*$/
const HASH_RE = /^sha256:[0-9a-f]{64}$/
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const DOMAIN_BYTES = encoder.encode(DOMAIN)

export type VerifyReason =
  | 'unknown_key'
  | 'bad_sig'
  | 'bad_format'
  | 'mismatch'
  | 'rollback'
  | 'future'
  | 'stale'
  | 'too_large'
  /** Light entry only: WebCrypto Ed25519 unavailable in this runtime. */
  | 'unsupported'

/** Wire format served by the delivery API. */
export interface Envelope {
  payload: string
  sig: string
  kid: string
}

/** Decoded, signed content. */
export interface Payload {
  v: number
  project: string
  env: string
  version: number
  issued_at: number
  expires_at: number | null
  prev: string | null
  kid: string
  values: Record<string, string>
}

/** kid -> raw 32-byte public key. */
export type KeySet = ReadonlyMap<string, Uint8Array>

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; reason: VerifyReason; message: string }

export class VerifyError extends Error {
  constructor(
    public readonly reason: VerifyReason,
    message: string,
  ) {
    super(message)
    this.name = 'VerifyError'
  }
}

export const fail = <T>(reason: VerifyReason, message: string): Result<T> => ({ ok: false, reason, message })

const HEX = '0123456789abcdef'
export function bytesToHex(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i++) s += HEX[b[i]! >> 4]! + HEX[b[i]! & 15]!
  return s
}

/** Parses "ed25519:<base64url raw 32 bytes>". Throws VerifyError(bad_format). */
export function parsePublicKey(s: string): Uint8Array {
  if (typeof s !== 'string' || !s.startsWith(PUBLIC_KEY_PREFIX)) {
    throw new VerifyError('bad_format', `public key must start with ${PUBLIC_KEY_PREFIX}`)
  }
  let raw: Uint8Array
  try {
    raw = b64urlDecode(s.slice(PUBLIC_KEY_PREFIX.length))
  } catch {
    throw new VerifyError('bad_format', 'public key must be base64url')
  }
  if (raw.length !== 32) throw new VerifyError('bad_format', 'public key must be 32 raw bytes')
  return raw
}

/** Renders a raw public key as "ed25519:<base64url>". */
export function encodePublicKey(pub: Uint8Array): string {
  return PUBLIC_KEY_PREFIX + b64urlEncode(pub)
}

/** DOMAIN || payload. The bytes that are actually signed. */
export function signInput(payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(DOMAIN_BYTES.length + payload.length)
  out.set(DOMAIN_BYTES, 0)
  out.set(payload, DOMAIN_BYTES.length)
  return out
}

/** Validates key names and value sizes. Throws VerifyError. */
export function validateValues(values: Record<string, string>): void {
  for (const k of Object.keys(values)) {
    if (k.length > MAX_KEY_LEN || !KEY_RE.test(k)) throw new VerifyError('bad_format', `invalid key ${JSON.stringify(k)}`)
    const v = values[k]
    if (typeof v !== 'string') throw new VerifyError('bad_format', `value for ${k} must be a string`)
    if (encoder.encode(v).length > MAX_VALUE_LEN) throw new VerifyError('too_large', `value for ${k} exceeds ${MAX_VALUE_LEN} bytes`)
  }
}

const isInt = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n)

/**
 * Copies a values map into a frozen object with a null prototype, so lookups
 * like `values.constructor` or `values.__proto__` can never resolve through
 * Object.prototype. Own properties only.
 */
export function freezeValues<T extends Record<string, string>>(values: Readonly<Partial<T>>): Readonly<Partial<T>> {
  const out = Object.create(null) as Record<string, string>
  for (const k of Object.keys(values)) {
    const v = (values as Record<string, unknown>)[k]
    if (typeof v === 'string') out[k] = v
  }
  return Object.freeze(out) as Readonly<Partial<T>>
}

/** Own-property lookup that ignores the prototype chain. */
export function getValue<T extends Record<string, string>, K extends keyof T & string>(values: Readonly<Partial<T>>, key: K): T[K] | undefined {
  return Object.prototype.hasOwnProperty.call(values, key) ? (values as Record<string, unknown>)[key] as T[K] : undefined
}

/** Decodes and structurally validates payload bytes. Unknown fields tolerated. Throws VerifyError. */
export function parsePayload(bytes: Uint8Array): Payload {
  let raw: unknown
  try {
    raw = JSON.parse(decoder.decode(bytes))
  } catch (e) {
    throw new VerifyError('bad_format', `payload is not JSON: ${(e as Error).message}`)
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new VerifyError('bad_format', 'payload must be an object')
  const p = raw as Record<string, unknown>
  if (p.v !== FORMAT_VERSION) throw new VerifyError('bad_format', `unsupported v=${String(p.v)}`)
  if (typeof p.project !== 'string' || !p.project || typeof p.env !== 'string' || !p.env || typeof p.kid !== 'string' || !p.kid) {
    throw new VerifyError('bad_format', 'project, env, kid required')
  }
  if (!isInt(p.version) || p.version < 1) throw new VerifyError('bad_format', 'version must be an integer >= 1')
  if (!isInt(p.issued_at) || p.issued_at <= 0) throw new VerifyError('bad_format', 'issued_at required')
  const expires_at = p.expires_at === undefined || p.expires_at === null ? null : p.expires_at
  if (expires_at !== null && !isInt(expires_at)) throw new VerifyError('bad_format', 'expires_at must be an integer or null')
  const prev = p.prev === undefined || p.prev === null ? null : p.prev
  if (prev !== null && (typeof prev !== 'string' || !HASH_RE.test(prev))) {
    throw new VerifyError('bad_format', 'prev must be sha256:<64 hex chars>')
  }
  const values = p.values === undefined || p.values === null ? {} : p.values
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new VerifyError('bad_format', 'values must be an object')
  validateValues(values as Record<string, string>)
  return {
    v: FORMAT_VERSION,
    project: p.project,
    env: p.env,
    version: p.version,
    issued_at: p.issued_at,
    expires_at,
    prev,
    kid: p.kid,
    values: freezeValues(values as Record<string, string>) as Record<string, string>,
  }
}

export interface Verified {
  /** Exact payload bytes that were signed. */
  bytes: Uint8Array
  payload: Payload
  /** "sha256:<hex>" of bytes. */
  hash: string
}

/** Decoded envelope parts, before the signature is checked. */
export interface EnvelopeParts {
  pub: Uint8Array
  bytes: Uint8Array
  sig: Uint8Array
}

/** Shared structural part of step 1-3: envelope shape, kid lookup, base64url, sig length. */
export function decodeEnvelope(e: Envelope, keys: KeySet): Result<EnvelopeParts> {
  if (!e || typeof e !== 'object' || typeof e.payload !== 'string' || typeof e.sig !== 'string' || typeof e.kid !== 'string') {
    return fail('bad_format', 'envelope must have payload, sig, kid strings')
  }
  const pub = keys.get(e.kid)
  if (!pub) return fail('unknown_key', `unknown kid ${e.kid}`)
  // Size guards run before base64 decoding and before the signature check so a
  // hostile delivery endpoint cannot make the client allocate or hash megabytes.
  if (e.payload.length > MAX_ENVELOPE_PAYLOAD_CHARS) return fail('too_large', `payload ${e.payload.length} chars > ${MAX_ENVELOPE_PAYLOAD_CHARS}`)
  if (e.sig.length > MAX_SIG_CHARS) return fail('bad_format', 'sig too long')
  let bytes: Uint8Array
  let sig: Uint8Array
  try {
    bytes = b64urlDecode(e.payload)
  } catch {
    return fail('bad_format', 'payload must be base64url')
  }
  try {
    sig = b64urlDecode(e.sig)
  } catch {
    return fail('bad_format', 'sig must be base64url')
  }
  if (sig.length !== 64) return fail('bad_format', 'sig must be 64 bytes')
  return { ok: true, value: { pub, bytes, sig } }
}

/** Shared tail of step 3: parse payload after a valid signature and match kid. */
export function finishVerify(e: Envelope, bytes: Uint8Array, hash: string): Result<Verified> {
  let payload: Payload
  try {
    payload = parsePayload(bytes)
  } catch (err) {
    const ve = err as VerifyError
    return fail(ve.reason ?? 'bad_format', ve.message)
  }
  if (payload.kid !== e.kid) return fail('bad_format', `envelope kid ${e.kid} != payload kid ${payload.kid}`)
  return { ok: true, value: { bytes, payload, hash } }
}

export interface CurrentState {
  version: number
  hash: string
}

export interface CheckOptions {
  project: string
  env: string
  current: CurrentState
  /** Unix seconds. Defaults to Date.now()/1000. */
  now?: number
  onStale?: 'warn' | 'reject'
  /** Max payload bytes, 0/undefined = unlimited. */
  maxPayload?: number
}

export interface CheckResult {
  /** prev did not link to the current hash (client missed releases). */
  gap: boolean
  /** expires_at passed and onStale was 'warn'. */
  stale: boolean
}

/** Steps 4-8: project/env match, monotonic version, clock, expiry, chain link. */
export function checkPayload(p: Payload, bytes: Uint8Array, o: CheckOptions): Result<CheckResult> {
  const r: CheckResult = { gap: false, stale: false }
  if (o.maxPayload && bytes.length > o.maxPayload) return fail('too_large', `payload ${bytes.length} > ${o.maxPayload}`)
  if (p.project !== o.project || p.env !== o.env) {
    return fail('mismatch', `payload ${p.project}/${p.env}, expected ${o.project}/${o.env}`)
  }
  if (p.version <= o.current.version) return fail('rollback', `got version ${p.version}, current ${o.current.version}`)
  const now = o.now ?? Math.floor(Date.now() / 1000)
  if (p.issued_at > now + CLOCK_SKEW) return fail('future', `issued_at ${p.issued_at} is in the future`)
  if (p.expires_at !== null && now > p.expires_at) {
    r.stale = true
    if (o.onStale === 'reject') return fail('stale', `expired at ${p.expires_at}`)
  }
  if (o.current.version > 0 && (p.prev === null || p.prev !== o.current.hash)) r.gap = true
  return { ok: true, value: r }
}

/** One entry of the public chain endpoint. */
export interface ChainItem {
  version: number
  hash: string
  prev: string | null
  kid: string
  sig: string
  issued_at: number
  payload?: string
}

export type ChainResult = { ok: true } | { ok: false; version?: number; message: string }

/** Link checks of verifyChain (versions consecutive, prev links). Returns sorted items. */
export function checkChainLinks(items: readonly ChainItem[]): { ok: true; sorted: ChainItem[] } | { ok: false; version?: number; message: string } {
  const sorted = [...items].sort((a, b) => a.version - b.version)
  for (let i = 0; i < sorted.length; i++) {
    const it = sorted[i]!
    if (i === 0) {
      if (it.version === 1 && it.prev !== null) return { ok: false, version: it.version, message: 'genesis has prev' }
    } else {
      const prev = sorted[i - 1]!
      if (it.version !== prev.version + 1) return { ok: false, version: it.version, message: `version gap ${prev.version} -> ${it.version}` }
      if (it.prev !== prev.hash) return { ok: false, version: it.version, message: `v${it.version} prev does not link to v${prev.version}` }
    }
  }
  return { ok: true, sorted }
}

/** Checks one verified chain item against its envelope verification result. */
export function checkChainItem(it: ChainItem, v: Result<Verified>): ChainResult {
  if (!v.ok) return { ok: false, version: it.version, message: `v${it.version}: ${v.reason}: ${v.message}` }
  if (v.value.hash !== it.hash) return { ok: false, version: it.version, message: `v${it.version} hash mismatch` }
  if (v.value.payload.version !== it.version) return { ok: false, version: it.version, message: `v${it.version} payload version ${v.value.payload.version}` }
  if (v.value.payload.prev !== it.prev) return { ok: false, version: it.version, message: `v${it.version} prev mismatch payload/item` }
  return { ok: true }
}

/**
 * A verifier binds a set of trusted public keys and checks envelopes.
 * The default entry is synchronous (noble); the light entry is asynchronous (WebCrypto).
 */
export interface Verifier {
  verifyEnvelope(e: Envelope): Result<Verified> | Promise<Result<Verified>>
}
