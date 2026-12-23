// Shared runtime engine: boot order, fetch/ETag, SSE/polling, persistence,
// expiry tracking. Crypto is injected as a Verifier (sync noble or async WebCrypto).
import { checkPayload, freezeValues, getValue, type Envelope, type Result, type Verified, type Verifier, type VerifyReason } from './format'

export type EnvValues = Record<string, string>
export type EnvSource = 'embedded' | 'persisted' | 'fetch' | 'sse' | 'override'

export interface EnvMeta {
  version: number
  hash: string
  source: EnvSource
  /** Unix seconds from the payload; 0 before the first apply. */
  issuedAt: number
  /** Unix seconds or null when the release never expires. */
  expiresAt: number | null
  /** expires_at has passed (evaluated at read time). */
  stale: boolean
}

export type EnvErrorReason = VerifyReason | 'network' | 'not_found' | 'sse' | 'override_disabled'

export interface EnvError {
  reason: EnvErrorReason
  message: string
  source: EnvSource | 'network'
  version?: number
}

export interface EnvGap {
  from: number
  to: number
}

export interface EnvStale {
  version: number
  expiresAt: number
}

export interface EnvSnapshot<T extends EnvValues = EnvValues> {
  values: Readonly<Partial<T>>
  version: number
  hash: string
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface EventSourceLike {
  onopen: ((ev: unknown) => void) | null
  onerror: ((ev: unknown) => void) | null
  addEventListener(type: string, listener: (ev: { data: string }) => void): void
  close(): void
}

export interface EventSourceCtor {
  new (url: string): EventSourceLike
}

export interface EnvTiming {
  /** Initial SSE reconnect delay, ms. Default 1000. */
  backoffMs?: number
  /** Max SSE reconnect delay, ms. Default 30000. */
  backoffMaxMs?: number
  /** After switching to polling, retry SSE after this, ms. Default 300000. */
  sseRetryMs?: number
  /** Consecutive SSE failures before polling. Default 3. */
  sseMaxFailures?: number
  /** Floor for pollInterval, ms. Default 5000. Tests only. */
  minPollMs?: number
}

export interface EnvConfig {
  projectId: string
  /** Environment slug, or a function resolved once at creation (e.g. by hostname). */
  environment: string | (() => string)
  /** Trust anchor. "ed25519:<base64url>" strings. Never fetched from the server. */
  publicKeys: readonly string[]
  /** Envelope embedded at build time by @envfront/vite (object or JSON string). */
  embedded?: Envelope | string | null
  /** Subscribe to SSE. Default true. */
  realtime?: boolean
  /** Polling interval when SSE is unavailable, ms. Default 60000, min 5000. */
  pollInterval?: number
  /** Behaviour when expires_at has passed. Default 'warn'. */
  onStale?: 'warn' | 'reject'
  /** Default 'localStorage'. */
  persist?: 'localStorage' | 'memory'
  /** Delivery base URL. Default https://cdn.envfront.app */
  baseUrl?: string
  /** Max accepted payload bytes. Default 262144. */
  maxPayload?: number
  /** Start network activity immediately. Default true. */
  autoStart?: boolean
  /**
   * Enables the development helpers: `env.override()` and `?__envfront_env=<slug>`.
   * Set to `import.meta.env.DEV` so they are compiled out of production builds. Default false:
   * `override()` is a no-op that emits an `override_disabled` error.
   */
  devOverrides?: boolean
  /** @deprecated Use devOverrides. Honours ?__envfront_env=<slug> in location.search. Default false. */
  allowQueryOverride?: boolean
  /** Injectable for tests / non-browser runtimes. */
  fetch?: typeof fetch
  EventSource?: EventSourceCtor
  storage?: StorageLike
  timing?: EnvTiming
}

export interface Env<T extends EnvValues = EnvValues> {
  readonly projectId: string
  readonly environment: string
  readonly version: number
  readonly hash: string
  /** Version, hash, source, issuedAt, expiresAt, stale of the applied release. */
  readonly meta: EnvMeta
  /** Resolves after the first verified apply (embedded/persisted) or the first fetch attempt. Never rejects. */
  readonly ready: Promise<void>
  readonly isReady: boolean
  get<K extends keyof T & string>(key: K): T[K] | undefined
  all(): Readonly<Partial<T>>
  /** Stable object reference until the next change (for useSyncExternalStore). */
  snapshot(): EnvSnapshot<T>
  subscribe(fn: (values: Readonly<Partial<T>>, meta: EnvMeta) => void): () => void
  on(event: 'error', fn: (e: EnvError) => void): () => void
  on(event: 'gap', fn: (e: EnvGap) => void): () => void
  on(event: 'stale', fn: (e: EnvStale) => void): () => void
  on(event: 'change', fn: (values: Readonly<Partial<T>>, meta: EnvMeta) => void): () => void
  /** Force a fetch of the latest release. */
  refresh(): Promise<void>
  /** Dev-only: merge local overrides (not verified, not persisted). Requires `devOverrides: true`. */
  override(values: Partial<T>): void
  close(): void
}

export const DEFAULT_BASE_URL = 'https://cdn.envfront.app'
const DEFAULT_POLL = 60_000
const MIN_POLL = 5_000
const DEFAULT_MAX_PAYLOAD = 256 * 1024
const MAX_TIMEOUT = 2_147_483_647

interface Persisted {
  version: number
  hash: string
  envelope: Envelope
}

const isPromise = <T>(v: T | Promise<T>): v is Promise<T> => !!v && typeof (v as Promise<T>).then === 'function'

/** Keeps Node processes from being held open by SDK timers; no-op in browsers. */
const unref = (t: unknown) => {
  const u = (t as { unref?: () => void } | null)?.unref
  if (typeof u === 'function') u.call(t)
}

function resolveStorage(mode: 'localStorage' | 'memory', injected?: StorageLike): StorageLike | undefined {
  if (injected) return injected
  if (mode !== 'localStorage') return undefined
  try {
    const ls = (globalThis as { localStorage?: StorageLike }).localStorage
    if (ls && typeof ls.getItem === 'function') return ls
  } catch {
    /* access can throw in sandboxed iframes */
  }
  return undefined
}

function resolveEnvironment(config: EnvConfig): string {
  if (config.devOverrides || config.allowQueryOverride) {
    try {
      const search = (globalThis as { location?: { search?: string } }).location?.search
      if (search) {
        const q = new URLSearchParams(search).get('__envfront_env')
        if (q) return q
      }
    } catch {
      /* ignore */
    }
  }
  if (typeof config.environment !== 'function') return config.environment
  try {
    return config.environment()
  } catch (err) {
    throw new Error(`envfront: environment() threw: ${err instanceof Error ? err.message : String(err)}`)
  }
}

function parseEmbedded(embedded: EnvConfig['embedded']): Envelope | null {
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

/** Validates the parts of the config that are the same for every verifier. Throws on misconfiguration. */
export function validateConfig(config: EnvConfig): void {
  if (!config || typeof config.projectId !== 'string' || !config.projectId) throw new Error('envfront: projectId required')
  if (!Array.isArray(config.publicKeys) || config.publicKeys.length === 0) throw new Error('envfront: publicKeys required')
}

export function createEnvWith<T extends EnvValues = EnvValues>(config: EnvConfig, verifier: Verifier): Env<T> {
  validateConfig(config)
  const projectId = config.projectId
  const environment = resolveEnvironment(config)
  if (!environment) throw new Error('envfront: environment required')
  const baseUrl = (config.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
  const realtime = config.realtime ?? true
  const pollInterval = Math.max(config.timing?.minPollMs ?? MIN_POLL, config.pollInterval ?? DEFAULT_POLL)
  const onStale = config.onStale ?? 'warn'
  const maxPayload = config.maxPayload ?? DEFAULT_MAX_PAYLOAD
  const timing = {
    backoffMs: config.timing?.backoffMs ?? 1000,
    backoffMaxMs: config.timing?.backoffMaxMs ?? 30_000,
    sseRetryMs: config.timing?.sseRetryMs ?? 5 * 60_000,
    sseMaxFailures: config.timing?.sseMaxFailures ?? 3,
  }
  const fetchFn: typeof fetch | undefined =
    config.fetch ?? (typeof fetch === 'function' ? (fetch.bind(globalThis) as typeof fetch) : undefined)
  const ES: EventSourceCtor | undefined =
    config.EventSource ?? ((globalThis as { EventSource?: EventSourceCtor }).EventSource ?? undefined)
  const storage = resolveStorage(config.persist ?? 'localStorage', config.storage)
  const doc = (globalThis as { document?: Document }).document
  const storageKey = `envfront:${projectId}:${environment}`
  const urlBase = `${baseUrl}/v1/p/${encodeURIComponent(projectId)}/${encodeURIComponent(environment)}`

  let snap: EnvSnapshot<T> = { values: freezeValues<T>({} as Readonly<Partial<T>>), version: 0, hash: '' }
  let source: EnvSource = 'embedded'
  let issuedAt = 0
  let expiresAt: number | null = null
  let etag: string | undefined
  let closed = false
  let isReady = false
  let resolveReady: () => void = () => {}
  const ready = new Promise<void>((r) => {
    resolveReady = r
  })
  const markReady = () => {
    if (isReady) return
    isReady = true
    resolveReady()
  }
  const nowSec = () => Math.floor(Date.now() / 1000)
  const isStale = () => expiresAt !== null && nowSec() > expiresAt
  const meta = (): EnvMeta => ({ version: snap.version, hash: snap.hash, source, issuedAt, expiresAt, stale: isStale() })

  type ChangeFn = (values: Readonly<Partial<T>>, meta: EnvMeta) => void
  const changeFns = new Set<ChangeFn>()
  const errorFns = new Set<(e: EnvError) => void>()
  const gapFns = new Set<(g: EnvGap) => void>()
  const staleFns = new Set<(s: EnvStale) => void>()

  const safeCall = (fn: () => void) => {
    try {
      fn()
    } catch (err) {
      // listener errors must never break the env
      try {
        console.error('[envfront] listener threw', err)
      } catch {
        /* ignore */
      }
    }
  }
  const emitError = (e: EnvError) => {
    for (const fn of errorFns) safeCall(() => fn(e))
  }
  const emitChange = () => {
    const m = meta()
    for (const fn of changeFns) safeCall(() => fn(snap.values, m))
  }

  // ---- expiry tracking: one 'stale' event per applied version ----
  let staleTimer: ReturnType<typeof setTimeout> | null = null
  let staleEmittedFor = 0
  const emitStale = () => {
    if (closed || expiresAt === null || staleEmittedFor === snap.version) return
    staleEmittedFor = snap.version
    const s: EnvStale = { version: snap.version, expiresAt }
    for (const fn of staleFns) safeCall(() => fn(s))
  }
  const scheduleStale = () => {
    if (staleTimer) clearTimeout(staleTimer)
    staleTimer = null
    if (expiresAt === null) return
    const delay = (expiresAt + 1) * 1000 - Date.now()
    if (delay <= 0) {
      emitStale()
      return
    }
    staleTimer = setTimeout(() => {
      staleTimer = null
      emitStale()
    }, Math.min(delay, MAX_TIMEOUT))
    unref(staleTimer)
  }

  const persist = (envelope: Envelope) => {
    if (!storage) return
    try {
      const p: Persisted = { version: snap.version, hash: snap.hash, envelope }
      storage.setItem(storageKey, JSON.stringify(p))
    } catch {
      /* quota / private mode */
    }
  }

  /** Check + apply an already signature-verified release. Returns true when applied. */
  function applyVerified(v: Result<Verified>, envelope: Envelope, src: EnvSource, opts: { quietRollback?: boolean }): boolean {
    if (closed) return false
    if (!v.ok) {
      emitError({ reason: v.reason, message: v.message, source: src })
      return false
    }
    const { payload, bytes, hash } = v.value
    const c = checkPayload(payload, bytes, {
      project: projectId,
      env: environment,
      current: snap,
      onStale,
      maxPayload,
    })
    if (!c.ok) {
      // Re-delivery of the version we already hold is a no-op, not an error.
      const sameVersion = c.reason === 'rollback' && payload.version === snap.version
      if (!(sameVersion || (opts.quietRollback && c.reason === 'rollback'))) {
        emitError({ reason: c.reason, message: c.message, source: src, version: payload.version })
      }
      return false
    }
    const prev = snap
    snap = { values: freezeValues<T>(payload.values as Readonly<Partial<T>>), version: payload.version, hash }
    source = src
    issuedAt = payload.issued_at
    expiresAt = payload.expires_at
    etag = `"${hash}"`
    if (src !== 'embedded') persist(envelope)
    if (c.value.gap && prev.version > 0) {
      const g: EnvGap = { from: prev.version, to: payload.version }
      for (const fn of gapFns) safeCall(() => fn(g))
    }
    emitChange()
    if (c.value.stale) {
      emitError({ reason: 'stale', message: `release ${payload.version} expired at ${payload.expires_at}`, source: src, version: payload.version })
    }
    scheduleStale()
    markReady()
    return true
  }

  /** Verify + check + apply. Sync or async depending on the verifier. Never throws. */
  function tryApply(envelope: Envelope, src: EnvSource, opts: { quietRollback?: boolean } = {}): boolean | Promise<boolean> {
    if (closed) return false
    let r: Result<Verified> | Promise<Result<Verified>>
    try {
      r = verifier.verifyEnvelope(envelope)
    } catch (err) {
      emitError({ reason: 'bad_format', message: err instanceof Error ? err.message : String(err), source: src })
      return false
    }
    if (isPromise(r)) {
      return r.then(
        (v) => applyVerified(v, envelope, src, opts),
        (err) => {
          emitError({ reason: 'bad_format', message: err instanceof Error ? err.message : String(err), source: src })
          return false
        },
      )
    }
    return applyVerified(r, envelope, src, opts)
  }

  let inflight: Promise<void> | null = null
  function fetchLatest(): Promise<void> {
    if (inflight) return inflight
    inflight = (async () => {
      if (!fetchFn || closed) return
      try {
        // A page never sets If-None-Match itself: across origins that costs a preflight, which no CDN caches, so it
        // goes all the way to the origin. `no-cache` has the browser's own cache revalidate with the ETag instead.
        const init: RequestInit = { headers: { accept: 'application/json' } }
        if (doc) init.cache = 'no-cache'
        else if (etag) (init.headers as Record<string, string>)['if-none-match'] = etag
        const res = await fetchFn(`${urlBase}/latest`, init)
        if (res.status === 304) return
        if (res.status === 404) {
          emitError({ reason: 'not_found', message: 'no release published for this environment', source: 'network' })
          return
        }
        if (!res.ok) {
          emitError({ reason: 'network', message: `HTTP ${res.status}`, source: 'network' })
          return
        }
        const declared = Number(res.headers?.get?.('content-length') ?? 0)
        if (declared > maxPayload * 2) {
          emitError({ reason: 'too_large', message: `latest body ${declared} bytes exceeds ${maxPayload * 2}`, source: 'fetch' })
          return
        }
        let body: Envelope
        try {
          body = (await res.json()) as Envelope
        } catch {
          emitError({ reason: 'bad_format', message: 'latest is not JSON', source: 'fetch' })
          return
        }
        await tryApply(body, 'fetch')
      } catch (err) {
        emitError({ reason: 'network', message: err instanceof Error ? err.message : String(err), source: 'network' })
      }
    })().finally(() => {
      inflight = null
      markReady()
    })
    return inflight
  }

  // ---- realtime / polling ----
  let es: EventSourceLike | null = null
  let sseFailures = 0
  let backoff = timing.backoffMs
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let sseRetryTimer: ReturnType<typeof setTimeout> | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let suspended = false

  const clearTimer = (t: ReturnType<typeof setTimeout> | null) => {
    if (t) clearTimeout(t)
  }
  function startPolling() {
    if (pollTimer || closed || !fetchFn) return
    pollTimer = setInterval(() => void fetchLatest(), pollInterval)
    unref(pollTimer)
  }
  function stopPolling() {
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = null
  }
  function closeSSE() {
    if (es) {
      try {
        es.close()
      } catch {
        /* ignore */
      }
    }
    es = null
  }
  function openSSE() {
    if (!ES || closed || es || suspended) return
    const url = `${urlBase}/events${snap.version ? `?since=${snap.version}` : ''}`
    let src: EventSourceLike
    try {
      src = new ES(url)
    } catch (err) {
      emitError({ reason: 'sse', message: err instanceof Error ? err.message : String(err), source: 'sse' })
      sseFailure()
      return
    }
    es = src
    src.onopen = () => {
      if (es !== src) return
      sseFailures = 0
      backoff = timing.backoffMs
      stopPolling()
    }
    src.addEventListener('release', (ev) => {
      if (es !== src) return
      let envelope: Envelope
      try {
        envelope = JSON.parse(ev.data) as Envelope
      } catch {
        emitError({ reason: 'bad_format', message: 'SSE release event is not JSON', source: 'sse' })
        return
      }
      void tryApply(envelope, 'sse')
    })
    src.onerror = () => {
      if (es !== src) return
      closeSSE()
      sseFailure()
    }
  }
  function sseFailure() {
    if (closed || suspended) return
    sseFailures++
    if (sseFailures >= timing.sseMaxFailures) {
      emitError({ reason: 'sse', message: `SSE failed ${sseFailures} times, falling back to polling`, source: 'sse' })
      startPolling()
      clearTimer(sseRetryTimer)
      sseRetryTimer = setTimeout(() => {
        sseRetryTimer = null
        sseFailures = 0
        backoff = timing.backoffMs
        openSSE()
      }, timing.sseRetryMs)
      unref(sseRetryTimer)
      return
    }
    clearTimer(reconnectTimer)
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      openSSE()
    }, backoff)
    unref(reconnectTimer)
    backoff = Math.min(backoff * 2, timing.backoffMaxMs)
  }

  function connect() {
    if (closed || suspended) return
    if (realtime && ES) openSSE()
    else startPolling()
  }
  function suspend() {
    suspended = true
    closeSSE()
    stopPolling()
    clearTimer(reconnectTimer)
    reconnectTimer = null
    clearTimer(sseRetryTimer)
    sseRetryTimer = null
  }
  function resume() {
    if (!suspended) return
    suspended = false
    sseFailures = 0
    backoff = timing.backoffMs
    void fetchLatest()
    connect()
  }
  const onVisibility = () => {
    if (!doc) return
    if (doc.visibilityState === 'hidden') suspend()
    else resume()
  }

  function start() {
    if (closed) return
    void fetchLatest()
    if (doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('visibilitychange', onVisibility)
      if (doc.visibilityState === 'hidden') {
        suspended = true
        return
      }
    }
    connect()
  }

  // ---- boot: embedded -> persisted -> network ----
  let persistedRaw: string | null = null
  if (storage) {
    try {
      persistedRaw = storage.getItem(storageKey)
    } catch {
      persistedRaw = null
    }
  }
  const applyPersisted = (): boolean | Promise<boolean> => {
    if (!storage || !persistedRaw) return false
    let p: Partial<Persisted> | null = null
    try {
      p = JSON.parse(persistedRaw) as Partial<Persisted>
    } catch {
      p = null
    }
    if (!p || !p.envelope) {
      try {
        storage.removeItem(storageKey)
      } catch {
        /* ignore */
      }
      return false
    }
    const version = p.version ?? 0
    const after = (applied: boolean) => {
      if (!applied && version > snap.version) {
        try {
          storage.removeItem(storageKey) // corrupt/tampered copy
        } catch {
          /* ignore */
        }
      }
      return applied
    }
    const r = tryApply(p.envelope, 'persisted', { quietRollback: true })
    return isPromise(r) ? r.then(after) : after(r)
  }

  const embedded = parseEmbedded(config.embedded)
  const e = embedded ? tryApply(embedded, 'embedded') : false
  // Sync verifier: everything below runs before createEnv returns.
  // Async verifier: boot chains embedded -> persisted -> start, ready resolves after the first apply.
  const boot: Promise<void> | null = isPromise(e)
    ? e.then(() => applyPersisted()).then(() => undefined)
    : (() => {
        const p = applyPersisted()
        return isPromise(p) ? p.then(() => undefined) : null
      })()
  const finishBoot = () => {
    if (!fetchFn) markReady()
    if (config.autoStart !== false) start()
  }
  if (boot) void boot.then(finishBoot, finishBoot)
  else finishBoot()

  const env: Env<T> = {
    projectId,
    environment,
    get version() {
      return snap.version
    },
    get hash() {
      return snap.hash
    },
    get meta() {
      return meta()
    },
    ready,
    get isReady() {
      return isReady
    },
    get(key) {
      return getValue<T, typeof key>(snap.values, key)
    },
    all() {
      return snap.values
    },
    snapshot() {
      return snap
    },
    subscribe(fn) {
      changeFns.add(fn)
      return () => {
        changeFns.delete(fn)
      }
    },
    on(event: 'error' | 'gap' | 'stale' | 'change', fn: unknown) {
      if (event === 'error') {
        const f = fn as (e: EnvError) => void
        errorFns.add(f)
        return () => {
          errorFns.delete(f)
        }
      }
      if (event === 'gap') {
        const f = fn as (g: EnvGap) => void
        gapFns.add(f)
        return () => {
          gapFns.delete(f)
        }
      }
      if (event === 'stale') {
        const f = fn as (s: EnvStale) => void
        staleFns.add(f)
        return () => {
          staleFns.delete(f)
        }
      }
      const f = fn as ChangeFn
      changeFns.add(f)
      return () => {
        changeFns.delete(f)
      }
    },
    refresh() {
      const run = () => (inflight ? inflight.then(() => fetchLatest()) : fetchLatest())
      return boot ? boot.then(run) : run()
    },
    override(values) {
      if (closed) return
      if (!config.devOverrides) {
        emitError({ reason: 'override_disabled', message: 'env.override() requires devOverrides: true (set it to import.meta.env.DEV)', source: 'override' })
        return
      }
      const merged = Object.create(null) as Record<string, string>
      for (const k of Object.keys(snap.values)) merged[k] = (snap.values as Record<string, string>)[k]!
      for (const k of Object.keys(values)) {
        const v = (values as Record<string, unknown>)[k]
        if (typeof v === 'string') merged[k] = v
      }
      snap = { values: Object.freeze(merged) as Readonly<Partial<T>>, version: snap.version, hash: snap.hash }
      source = 'override'
      emitChange()
    },
    close() {
      if (closed) return
      closed = true
      suspend()
      clearTimer(staleTimer)
      staleTimer = null
      if (doc && typeof doc.removeEventListener === 'function') doc.removeEventListener('visibilitychange', onVisibility)
      changeFns.clear()
      errorFns.clear()
      gapFns.clear()
      staleFns.clear()
      markReady()
    },
  }
  return env
}
