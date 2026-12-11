// @envfront/node: verified env for servers, SSR and edge runtimes.
//
//   fetchEnv()      one-shot: fetch latest, verify, cache per (baseUrl, project, env) with TTL + ETag.
//   createNodeEnv() long-lived: @envfront/core engine in polling mode (no SSE, no localStorage).
//
// Same verification rules as the browser SDK; the public key is the trust anchor.
import {
  checkPayload,
  createEnv,
  DEFAULT_BASE_URL,
  freezeValues,
  newKeySet,
  verifyEnvelope,
  type Env,
  type EnvConfig,
  type Envelope,
  type EnvValues,
  type KeySet,
  type VerifyReason,
} from '@envfront/core'

export type { Env, EnvConfig, Envelope, EnvValues, VerifyReason } from '@envfront/core'

export type FetchEnvReason = VerifyReason | 'network' | 'not_found' | 'no_source'

export class EnvfrontVerifyError extends Error {
  constructor(
    public readonly reason: FetchEnvReason,
    message: string,
    public readonly status?: number,
  ) {
    super(message)
    this.name = 'EnvfrontVerifyError'
  }
}

export interface FetchEnvOptions {
  projectId: string
  environment: string
  /** Trust anchor. "ed25519:<base64url>" strings. */
  publicKeys: readonly string[]
  /** Delivery base URL. Default https://cdn.envfront.app */
  baseUrl?: string
  /** Serve from the in-memory cache without a request for this long. Default 30000. 0 = always revalidate (ETag). */
  cacheTtlMs?: number
  /** Behaviour when expires_at has passed. Default 'warn' (result.stale = true). */
  onStale?: 'warn' | 'reject'
  /** Max accepted payload bytes. Default 262144. */
  maxPayload?: number
  /** Release embedded at build time (object or JSON string). Used when offline or when the network fails. */
  embedded?: Envelope | string | null
  /** Never touch the network: resolve from cache, then embedded. Default false. */
  offline?: boolean
  /** Injectable fetch (tests, custom agents). Default globalThis.fetch. */
  fetch?: typeof fetch
  /** Request timeout, ms. Default 5000. */
  timeoutMs?: number
  signal?: AbortSignal
}

export type FetchEnvSource = 'fetch' | 'cache' | 'embedded'

export interface FetchEnvResult<T extends EnvValues = EnvValues> {
  values: Readonly<Partial<T>>
  version: number
  hash: string
  issuedAt: number
  expiresAt: number | null
  /** expires_at has passed (onStale: 'warn'). */
  stale: boolean
  source: FetchEnvSource
  /** The verified envelope, e.g. to pass to the browser SDK as `embedded` (it re-verifies). */
  envelope: Envelope
}

interface CacheEntry {
  envelope: Envelope
  values: Readonly<Record<string, string>>
  version: number
  hash: string
  issuedAt: number
  expiresAt: number | null
  etag: string
  fetchedAt: number
}

const cache = new Map<string, CacheEntry>()
const keySets = new Map<string, KeySet>()

/** Drops all cached releases (tests, key rotation). */
export function clearCache(): void {
  cache.clear()
  keySets.clear()
}

function keysFor(publicKeys: readonly string[]): KeySet {
  const k = publicKeys.join(',')
  let ks = keySets.get(k)
  if (!ks) {
    ks = newKeySet(publicKeys)
    keySets.set(k, ks)
  }
  return ks
}

function parseEmbedded(embedded: FetchEnvOptions['embedded']): Envelope | null {
  if (!embedded) return null
  if (typeof embedded === 'string') {
    try {
      return JSON.parse(embedded) as Envelope
    } catch {
      return null
    }
  }
  return embedded
}

function toResult<T extends EnvValues>(e: CacheEntry, source: FetchEnvSource): FetchEnvResult<T> {
  const now = Math.floor(Date.now() / 1000)
  return {
    values: e.values as Readonly<Partial<T>>,
    version: e.version,
    hash: e.hash,
    issuedAt: e.issuedAt,
    expiresAt: e.expiresAt,
    stale: e.expiresAt !== null && now > e.expiresAt,
    source,
    envelope: e.envelope,
  }
}

/** Verifies an envelope against the current cache entry (rollback floor). Throws EnvfrontVerifyError. */
function verifyInto(envelope: Envelope, keys: KeySet, o: FetchEnvOptions, current: CacheEntry | undefined, etag: string): CacheEntry {
  const v = verifyEnvelope(envelope, keys)
  if (!v.ok) throw new EnvfrontVerifyError(v.reason, v.message)
  const { payload, bytes, hash } = v.value
  const c = checkPayload(payload, bytes, {
    project: o.projectId,
    env: o.environment,
    current: current ?? { version: 0, hash: '' },
    onStale: o.onStale ?? 'warn',
    maxPayload: o.maxPayload ?? 256 * 1024,
  })
  if (!c.ok) {
    // Same version re-served: keep what we have.
    if (c.reason === 'rollback' && current && payload.version === current.version) return { ...current, fetchedAt: Date.now() }
    throw new EnvfrontVerifyError(c.reason, c.message)
  }
  return {
    envelope,
    values: freezeValues(payload.values) as Readonly<Record<string, string>>,
    version: payload.version,
    hash,
    issuedAt: payload.issued_at,
    expiresAt: payload.expires_at,
    etag: etag || `"${hash}"`,
    fetchedAt: Date.now(),
  }
}

/**
 * Fetches and verifies the latest release. Resolution order:
 * cache (within TTL) → network with If-None-Match → on network failure: cache (any age) → embedded.
 * `offline: true` skips the network. Throws EnvfrontVerifyError when nothing verifiable is available.
 */
export async function fetchEnv<T extends EnvValues = EnvValues>(o: FetchEnvOptions): Promise<FetchEnvResult<T>> {
  if (!o || !o.projectId || !o.environment) throw new Error('envfront: projectId and environment required')
  if (!Array.isArray(o.publicKeys) || o.publicKeys.length === 0) throw new Error('envfront: publicKeys required')
  const keys = keysFor(o.publicKeys)
  const baseUrl = (o.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
  // Cache entries are bound to the trust anchor: a different publicKeys set must never
  // be served a release that was verified against another set.
  const key = `${baseUrl}|${o.projectId}|${o.environment}|${[...o.publicKeys].sort().join(',')}`
  const ttl = o.cacheTtlMs ?? 30_000
  const current = cache.get(key)
  if (current && Date.now() - current.fetchedAt < ttl) return toResult<T>(current, 'cache')

  const embedded = parseEmbedded(o.embedded)
  const fromEmbedded = (): FetchEnvResult<T> => {
    if (!embedded) throw new EnvfrontVerifyError('no_source', 'no release available: network unavailable and no embedded release')
    const e = verifyInto(embedded, keys, o, current, '')
    if (current && e.version <= current.version) return toResult<T>(current, 'cache')
    return toResult<T>(e, 'embedded')
  }
  if (o.offline) {
    if (current) return toResult<T>(current, 'cache')
    return fromEmbedded()
  }
  const fetchFn = o.fetch ?? (typeof fetch === 'function' ? fetch : undefined)
  if (!fetchFn) return fromEmbedded()

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 5000)
  ;(timer as { unref?: () => void }).unref?.()
  if (o.signal) o.signal.addEventListener('abort', () => ctrl.abort(), { once: true })
  try {
    const headers: Record<string, string> = { accept: 'application/json' }
    if (current) headers['if-none-match'] = current.etag
    let res: Response
    try {
      res = await fetchFn(`${baseUrl}/v1/p/${encodeURIComponent(o.projectId)}/${encodeURIComponent(o.environment)}/latest`, { headers, signal: ctrl.signal })
    } catch (err) {
      if (current) return toResult<T>(current, 'cache')
      if (embedded) return fromEmbedded()
      throw new EnvfrontVerifyError('network', err instanceof Error ? err.message : String(err))
    }
    if (res.status === 304 && current) {
      current.fetchedAt = Date.now()
      return toResult<T>(current, 'cache')
    }
    if (res.status === 404) {
      if (current) return toResult<T>(current, 'cache')
      throw new EnvfrontVerifyError('not_found', 'no release published for this environment', 404)
    }
    if (!res.ok) {
      if (current) return toResult<T>(current, 'cache')
      if (embedded) return fromEmbedded()
      throw new EnvfrontVerifyError('network', `HTTP ${res.status}`, res.status)
    }
    const maxPayload = o.maxPayload ?? 256 * 1024
    const declared = Number(res.headers.get('content-length') ?? 0)
    if (declared > maxPayload * 2) throw new EnvfrontVerifyError('too_large', `latest body ${declared} bytes exceeds ${maxPayload * 2}`, res.status)
    let body: Envelope
    try {
      body = (await res.json()) as Envelope
    } catch {
      throw new EnvfrontVerifyError('bad_format', 'latest is not JSON', res.status)
    }
    const entry = verifyInto(body, keys, o, current, res.headers.get('etag') ?? '')
    cache.set(key, entry)
    return toResult<T>(entry, current && entry.version === current.version ? 'cache' : 'fetch')
  } finally {
    clearTimeout(timer)
  }
}

export type NodeEnvConfig = Omit<EnvConfig, 'realtime' | 'persist' | 'EventSource' | 'storage' | 'allowQueryOverride'>

/**
 * Long-lived env for servers: the @envfront/core engine in polling mode. Timers are unref'd so
 * they never keep the process alive. `pollInterval` default 60s (min 5s).
 */
export function createNodeEnv<T extends EnvValues = EnvValues>(config: NodeEnvConfig): Env<T> {
  return createEnv<T>({ ...config, realtime: false, persist: 'memory' })
}
