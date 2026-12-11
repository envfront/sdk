import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { DEFAULT_BASE_URL, newKeySet, verifyEnvelope, type Envelope } from '@envfront/core'

export interface EnvfrontViteOptions {
  projectId?: string
  /** Defaults to ENVFRONT_ENV, then envfront.json environments.default, then "production". */
  environment?: string
  publicKeys?: string[]
  /** Delivery base URL. Defaults to envfront.json cdnUrl, then https://cdn.envfront.app */
  baseUrl?: string
  /** Path (relative to root) for generated types. Default "src/envfront.d.ts". false disables. */
  typegen?: string | false
  /** envfront.json path relative to root. Default "envfront.json". false disables. */
  configFile?: string | false
  /** Use only the local cache (.envfront/embedded.json). Also ENVFRONT_OFFLINE=1. */
  offline?: boolean
  /** Do not fail the build when nothing can be embedded (network down, no cache). Default false. */
  optional?: boolean
  /** Cache file relative to root. Default ".envfront/embedded.json". */
  cacheFile?: string
  /** Injectable for tests. */
  fetch?: typeof fetch
  logger?: { warn(msg: string): void; info(msg: string): void }
}

interface EnvfrontJson {
  projectId?: string
  environments?: { default?: string }
  publicKeys?: string[]
  cdnUrl?: string
  baseUrl?: string
}

interface Resolved {
  projectId: string
  environment: string
  publicKeys: string[]
  baseUrl: string
  typegen: string | false
  cacheFile: string
  offline: boolean
  optional: boolean
}

interface CacheFile {
  projectId: string
  environment: string
  fetched_at: string
  envelope: Envelope
}

export const EMBEDDED_GLOBAL = '__ENVFRONT_EMBEDDED__'
export const CONFIG_GLOBAL = '__ENVFRONT_CONFIG__'

function readJson<T>(path: string): T | null {
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch (e) {
    throw new Error(`[envfront] cannot parse ${path}: ${(e as Error).message}`)
  }
}

export function resolveOptions(root: string, opts: EnvfrontViteOptions): Resolved {
  const file = opts.configFile === false ? null : readJson<EnvfrontJson>(resolve(root, opts.configFile ?? 'envfront.json'))
  const projectId = opts.projectId ?? file?.projectId
  const publicKeys = opts.publicKeys ?? file?.publicKeys
  if (!projectId) throw new Error('[envfront] projectId missing (option or envfront.json)')
  if (!publicKeys || publicKeys.length === 0) throw new Error('[envfront] publicKeys missing (option or envfront.json)')
  return {
    projectId,
    environment: opts.environment ?? process.env.ENVFRONT_ENV ?? file?.environments?.default ?? 'production',
    publicKeys,
    baseUrl: (opts.baseUrl ?? file?.cdnUrl ?? file?.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, ''),
    typegen: opts.typegen === undefined ? 'src/envfront.d.ts' : opts.typegen,
    cacheFile: opts.cacheFile ?? '.envfront/embedded.json',
    offline: opts.offline ?? process.env.ENVFRONT_OFFLINE === '1',
    optional: opts.optional ?? false,
  }
}

function verifyOrThrow(envelope: Envelope, r: Resolved, origin: string) {
  const v = verifyEnvelope(envelope, newKeySet(r.publicKeys))
  if (!v.ok) throw new Error(`[envfront] ${origin}: release failed verification (${v.reason}: ${v.message}). Refusing to embed.`)
  const p = v.value.payload
  if (p.project !== r.projectId || p.env !== r.environment) {
    throw new Error(`[envfront] ${origin}: release is for ${p.project}/${p.env}, expected ${r.projectId}/${r.environment}`)
  }
  return v.value
}

export async function loadEnvelope(
  root: string,
  r: Resolved,
  command: 'build' | 'serve',
  fetchFn: typeof fetch | undefined,
  log: { warn(msg: string): void; info(msg: string): void },
): Promise<{ envelope: Envelope; keys: string[]; source: 'network' | 'cache' } | null> {
  const cachePath = resolve(root, r.cacheFile)
  const readCache = (): Envelope | null => {
    let c: CacheFile | null
    try {
      c = readJson<CacheFile>(cachePath)
    } catch (e) {
      // A corrupt cache file is not a verification failure: ignore it (the network path or giveUp decides).
      log.warn(`[envfront] ignoring unreadable cache ${r.cacheFile}: ${(e as Error).message}`)
      return null
    }
    if (!c || c.projectId !== r.projectId || c.environment !== r.environment || !c.envelope) return null
    return c.envelope
  }
  const finish = (envelope: Envelope, source: 'network' | 'cache') => {
    const verified = verifyOrThrow(envelope, r, source)
    return { envelope, keys: Object.keys(verified.payload.values).sort(), source }
  }
  const giveUp = (reason: string): null => {
    const msg = `[envfront] nothing to embed for ${r.projectId}/${r.environment}: ${reason}`
    if (command === 'build' && !r.optional) throw new Error(msg + ' (set optional: true to allow building without an embedded release)')
    log.warn(msg)
    return null
  }

  if (r.offline) {
    const c = readCache()
    if (c) return finish(c, 'cache')
    return giveUp('ENVFRONT_OFFLINE set and no cache at ' + r.cacheFile)
  }
  if (!fetchFn) return giveUp('fetch is not available')
  const url = `${r.baseUrl}/v1/p/${encodeURIComponent(r.projectId)}/${encodeURIComponent(r.environment)}/latest`
  let networkError: string | null = null
  try {
    const res = await fetchFn(url, { headers: { accept: 'application/json' } })
    if (res.status === 404) networkError = 'no release published yet (404)'
    else if (!res.ok) networkError = `HTTP ${res.status}`
    else {
      const envelope = (await res.json()) as Envelope
      const out = finish(envelope, 'network')
      mkdirSync(dirname(cachePath), { recursive: true })
      const c: CacheFile = { projectId: r.projectId, environment: r.environment, fetched_at: new Date().toISOString(), envelope }
      writeFileSync(cachePath, JSON.stringify(c, null, 2) + '\n')
      log.info(`[envfront] embedded ${r.projectId}/${r.environment} v${verifyOrThrow(envelope, r, 'network').payload.version} from ${r.baseUrl}`)
      return out
    }
  } catch (e) {
    if ((e as Error).message?.startsWith('[envfront]')) throw e // verification failures are fatal
    networkError = (e as Error).message
  }
  const cached = readCache()
  if (cached) {
    log.warn(`[envfront] fetch failed (${networkError}); using cached release from ${r.cacheFile}`)
    return finish(cached, 'cache')
  }
  return giveUp(networkError ?? 'unknown error')
}

export function renderTypes(keys: string[]): string {
  const union = keys.length ? keys.map((k) => JSON.stringify(k)).join(' | ') : 'never'
  return [
    '// Generated by @envfront/vite. Do not edit.',
    `export type EnvfrontKey = ${union}`,
    'export type EnvfrontEnv = { [K in EnvfrontKey]: string }',
    '',
    'declare global {',
    `  const ${EMBEDDED_GLOBAL}: string | undefined`,
    `  const ${CONFIG_GLOBAL}: { projectId: string; environment: string; publicKeys: string[]; baseUrl: string }`,
    '}',
    'export {}',
    '',
  ].join('\n')
}

export default function envfront(opts: EnvfrontViteOptions = {}): Plugin {
  const log = opts.logger ?? { warn: (m: string) => console.warn(m), info: (m: string) => console.info(m) }
  return {
    name: 'envfront',
    async config(userConfig, { command }) {
      const root = resolve(userConfig.root ?? process.cwd())
      const r = resolveOptions(root, opts)
      const fetchFn = opts.fetch ?? (typeof fetch === 'function' ? fetch : undefined)
      const loaded = await loadEnvelope(root, r, command, fetchFn, log)
      if (r.typegen) {
        const path = resolve(root, r.typegen)
        mkdirSync(dirname(path), { recursive: true })
        const content = renderTypes(loaded?.keys ?? [])
        if (!existsSync(path) || readFileSync(path, 'utf8') !== content) writeFileSync(path, content)
      }
      return {
        define: {
          [EMBEDDED_GLOBAL]: loaded ? JSON.stringify(JSON.stringify(loaded.envelope)) : 'undefined',
          [CONFIG_GLOBAL]: JSON.stringify({ projectId: r.projectId, environment: r.environment, publicKeys: r.publicKeys, baseUrl: r.baseUrl }),
        },
      }
    },
  }
}

