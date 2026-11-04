// Synchronous verification with @noble/ed25519 + @noble/hashes. Default entry.
import * as ed from '@noble/ed25519'
import { sha256, sha512 } from '@noble/hashes/sha2.js'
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

ed.hashes.sha512 = sha512

export * from './format'

/** "k_" + first 8 hex chars of sha256(pub). Matches pkg/bundle.KID. */
export function kid(pub: Uint8Array): string {
  return KID_PREFIX + bytesToHex(sha256(pub)).slice(0, 8)
}

/** "sha256:<hex>" of raw payload bytes. Matches pkg/bundle.Hash. */
export function hashPayload(bytes: Uint8Array): string {
  return HASH_PREFIX + bytesToHex(sha256(bytes))
}

/** Builds a KeySet from encoded public keys. Throws VerifyError on malformed keys. */
export function newKeySet(keys: readonly string[]): KeySet {
  const m = new Map<string, Uint8Array>()
  for (const k of keys) {
    const pub = parsePublicKey(k)
    m.set(kid(pub), pub)
  }
  return m
}

/**
 * Steps 1-3 of the verification order: known kid, valid Ed25519 signature over
 * DOMAIN || payload bytes, parseable payload with matching kid.
 */
export function verifyEnvelope(e: Envelope, keys: KeySet): Result<Verified> {
  const d = decodeEnvelope(e, keys)
  if (!d.ok) return d
  const { pub, bytes, sig } = d.value
  let valid = false
  try {
    valid = ed.verify(sig, signInput(bytes), pub, { zip215: false })
  } catch {
    valid = false
  }
  if (!valid) return fail('bad_sig', 'signature does not match payload')
  return finishVerify(e, bytes, hashPayload(bytes))
}

/**
 * Verifies consecutive versions, prev links, and (where payload is present)
 * hash + signature. Items may be in any order.
 */
export function verifyChain(items: readonly ChainItem[], keys: KeySet): ChainResult {
  const links = checkChainLinks(items)
  if (!links.ok) return links
  for (const it of links.sorted) {
    if (!it.payload) continue
    const r = checkChainItem(it, verifyEnvelope({ payload: it.payload, sig: it.sig, kid: it.kid }, keys))
    if (!r.ok) return r
  }
  return { ok: true }
}

/** Synchronous verifier bound to a key set. Throws VerifyError on malformed keys. */
export function createVerifier(publicKeys: readonly string[]): Verifier {
  const keys = newKeySet(publicKeys)
  return { verifyEnvelope: (e) => verifyEnvelope(e, keys) }
}
