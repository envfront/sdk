// Asynchronous verification with WebCrypto (SubtleCrypto Ed25519 + SHA-256). Light entry.
// No dependencies. Requires a runtime with Ed25519 in SubtleCrypto: Chrome 113+, Safari 17+,
// Firefox 130+, Node 20+, Bun, Deno. Otherwise verification reports `unsupported`.
import {
  bytesToHex,
  checkChainItem,
  checkChainLinks,
  decodeEnvelope,
  fail,
  finishVerify,
  HASH_PREFIX,
  KID_PREFIX,
  parsePublicKey,
  signInput,
  type ChainItem,
  type ChainResult,
  type Envelope,
  type KeySet,
  type Result,
  type Verified,
  type Verifier,
} from './format'

export * from './format'

/** Minimal SubtleCrypto surface used here (injectable for tests). */
export interface SubtleLike {
  importKey(format: 'raw', key: Uint8Array, alg: { name: string }, extractable: boolean, usages: string[]): Promise<unknown>
  verify(alg: { name: string }, key: unknown, sig: Uint8Array, data: Uint8Array): Promise<boolean>
  digest(alg: string, data: Uint8Array): Promise<ArrayBuffer>
}

const ED25519 = { name: 'Ed25519' }

function defaultSubtle(): SubtleLike | undefined {
  const c = (globalThis as { crypto?: { subtle?: SubtleLike } }).crypto
  return c && c.subtle && typeof c.subtle.importKey === 'function' ? c.subtle : undefined
}

/** True when SubtleCrypto can import an Ed25519 public key in this runtime. */
export async function isSupported(subtle: SubtleLike | undefined = defaultSubtle()): Promise<boolean> {
  if (!subtle) return false
  try {
    await subtle.importKey('raw', new Uint8Array(32), ED25519, false, ['verify'])
    return true
  } catch {
    return false
  }
}

async function sha256(subtle: SubtleLike, data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await subtle.digest('SHA-256', data))
}

/** "k_" + first 8 hex chars of sha256(pub). Async WebCrypto variant. */
export async function kid(pub: Uint8Array, subtle: SubtleLike | undefined = defaultSubtle()): Promise<string> {
  if (!subtle) throw new Error('envfront: WebCrypto unavailable')
  return KID_PREFIX + bytesToHex(await sha256(subtle, pub)).slice(0, 8)
}

/** "sha256:<hex>" of raw payload bytes. Async WebCrypto variant. */
export async function hashPayload(bytes: Uint8Array, subtle: SubtleLike | undefined = defaultSubtle()): Promise<string> {
  if (!subtle) throw new Error('envfront: WebCrypto unavailable')
  return HASH_PREFIX + bytesToHex(await sha256(subtle, bytes))
}

/** Builds a KeySet from encoded public keys. Throws VerifyError on malformed keys. */
export async function newKeySet(keys: readonly string[], subtle: SubtleLike | undefined = defaultSubtle()): Promise<KeySet> {
  const m = new Map<string, Uint8Array>()
  for (const k of keys) {
    const pub = parsePublicKey(k)
    m.set(await kid(pub, subtle), pub)
  }
  return m
}

/** Steps 1-3 with WebCrypto. `unsupported` when Ed25519 is not available. */
export async function verifyEnvelope(e: Envelope, keys: KeySet, subtle: SubtleLike | undefined = defaultSubtle()): Promise<Result<Verified>> {
  if (!subtle) return fail('unsupported', 'WebCrypto SubtleCrypto unavailable')
  const d = decodeEnvelope(e, keys)
  if (!d.ok) return d
  const { pub, bytes, sig } = d.value
  let key: unknown
  try {
    key = await subtle.importKey('raw', pub, ED25519, false, ['verify'])
  } catch (err) {
    return fail('unsupported', `WebCrypto Ed25519 unavailable: ${err instanceof Error ? err.message : String(err)}`)
  }
  let valid = false
  try {
    valid = await subtle.verify(ED25519, key, sig, signInput(bytes))
  } catch {
    valid = false
  }
  if (!valid) return fail('bad_sig', 'signature does not match payload')
  return finishVerify(e, bytes, await hashPayload(bytes, subtle))
}

/** Chain verification with WebCrypto. */
export async function verifyChain(items: readonly ChainItem[], keys: KeySet, subtle: SubtleLike | undefined = defaultSubtle()): Promise<ChainResult> {
  const links = checkChainLinks(items)
  if (!links.ok) return links
  for (const it of links.sorted) {
    if (!it.payload) continue
    const r = checkChainItem(it, await verifyEnvelope({ payload: it.payload, sig: it.sig, kid: it.kid }, keys, subtle))
    if (!r.ok) return r
  }
  return { ok: true }
}

/**
 * Asynchronous verifier bound to a key set. Keys are parsed eagerly (throws
 * VerifyError on malformed input) and their kids computed lazily on first use.
 */
export function createVerifier(publicKeys: readonly string[], subtle: SubtleLike | undefined = defaultSubtle()): Verifier {
  const pubs = publicKeys.map(parsePublicKey)
  let keys: Promise<KeySet> | null = null
  const keySet = () => {
    if (!keys) {
      keys = (async () => {
        if (!subtle) throw new Error('unavailable')
        const m = new Map<string, Uint8Array>()
        for (const pub of pubs) m.set(await kid(pub, subtle), pub)
        return m
      })()
      keys.catch(() => {
        keys = null
      })
    }
    return keys
  }
  return {
    async verifyEnvelope(e) {
      let ks: KeySet
      try {
        ks = await keySet()
      } catch {
        return fail('unsupported', 'WebCrypto SubtleCrypto unavailable')
      }
      return verifyEnvelope(e, ks, subtle)
    },
  }
}
