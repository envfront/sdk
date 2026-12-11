import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Plugin } from 'vite'
import envfront, { renderTypes, resolveOptions } from '../src/index'
import { envelopeBytes, makePayload, PROJECT, PUBLIC_KEY, sign } from '../../core/test/helpers'
import { hashPayload } from '@envfront/core'

const v1 = sign(makePayload({ version: 1 }))
const v2 = sign(makePayload({ version: 2, prev: hashPayload(envelopeBytes(v1)), values: { API_URL: 'x', NEW_KEY: 'y' } }))

let root: string
const quiet = { warn: () => {}, info: () => {} }

beforeEach(() => {
  root = join(tmpdir(), `envfront-vite-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  mkdirSync(root, { recursive: true })
  writeFileSync(join(root, 'envfront.json'), JSON.stringify({ projectId: PROJECT, environments: { default: 'production' }, publicKeys: [PUBLIC_KEY], cdnUrl: 'https://cdn.test' }))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  delete process.env.ENVFRONT_OFFLINE
  delete process.env.ENVFRONT_ENV
})

const fetchWith = (handler: (url: string) => Response) => ((url: string) => Promise.resolve(handler(url))) as unknown as typeof fetch

async function runConfig(plugin: Plugin, command: 'build' | 'serve' = 'build') {
  const hook = plugin.config as (this: unknown, c: { root: string }, env: { command: string; mode: string }) => Promise<{ define: Record<string, string> }>
  return hook.call({}, { root }, { command, mode: command === 'build' ? 'production' : 'development' })
}

describe('resolveOptions', () => {
  test('merges envfront.json and env vars', () => {
    process.env.ENVFRONT_ENV = 'staging'
    const r = resolveOptions(root, {})
    expect(r.projectId).toBe(PROJECT)
    expect(r.environment).toBe('staging')
    expect(r.baseUrl).toBe('https://cdn.test')
    expect(r.publicKeys).toEqual([PUBLIC_KEY])
    expect(resolveOptions(root, { environment: 'production' }).environment).toBe('production')
  })
  test('missing projectId throws', () => {
    expect(() => resolveOptions(root, { configFile: false })).toThrow(/projectId/)
  })
})

describe('plugin', () => {
  test('fetches, verifies, defines embedded + config, writes cache and types', async () => {
    const fetch = fetchWith((url) => {
      expect(url).toBe(`https://cdn.test/v1/p/${PROJECT}/production/latest`)
      return new Response(JSON.stringify(v2), { status: 200 })
    })
    const cfg = await runConfig(envfront({ fetch, logger: quiet }))
    expect(JSON.parse(JSON.parse(cfg.define.__ENVFRONT_EMBEDDED__!))).toEqual(v2)
    expect(JSON.parse(cfg.define.__ENVFRONT_CONFIG__!)).toEqual({ projectId: PROJECT, environment: 'production', publicKeys: [PUBLIC_KEY], baseUrl: 'https://cdn.test' })
    const cache = JSON.parse(readFileSync(join(root, '.envfront/embedded.json'), 'utf8'))
    expect(cache.envelope).toEqual(v2)
    const types = readFileSync(join(root, 'src/envfront.d.ts'), 'utf8')
    expect(types).toContain(`export type EnvfrontKey = "API_URL" | "NEW_KEY"`)
    expect(types).toContain('__ENVFRONT_EMBEDDED__')
  })

  test('tampered release fails the build even in serve mode', async () => {
    const bytes = envelopeBytes(v1)
    bytes[4]! ^= 1
    const tampered = { ...v1, payload: Buffer.from(bytes).toString('base64url') }
    const fetch = fetchWith(() => new Response(JSON.stringify(tampered), { status: 200 }))
    await expect(runConfig(envfront({ fetch, logger: quiet }), 'serve')).rejects.toThrow(/bad_sig/)
    expect(existsSync(join(root, '.envfront/embedded.json'))).toBe(false)
  })

  test('wrong project in release is rejected', async () => {
    const other = sign(makePayload({ project: 'prj_other' }))
    const fetch = fetchWith(() => new Response(JSON.stringify(other), { status: 200 }))
    await expect(runConfig(envfront({ fetch, logger: quiet }))).rejects.toThrow(/expected/)
  })

  test('network failure falls back to cache with a warning', async () => {
    mkdirSync(join(root, '.envfront'))
    writeFileSync(join(root, '.envfront/embedded.json'), JSON.stringify({ projectId: PROJECT, environment: 'production', fetched_at: 'x', envelope: v1 }))
    const warnings: string[] = []
    const fetch = fetchWith(() => {
      throw new Error('ENOTFOUND')
    })
    const cfg = await runConfig(envfront({ fetch, logger: { warn: (m) => warnings.push(m), info: () => {} } }))
    expect(JSON.parse(JSON.parse(cfg.define.__ENVFRONT_EMBEDDED__!))).toEqual(v1)
    expect(warnings[0]).toMatch(/cached/)
  })

  test('ENVFRONT_OFFLINE=1 uses cache only; no cache -> build fails, serve warns', async () => {
    process.env.ENVFRONT_OFFLINE = '1'
    let called = false
    const fetch = fetchWith(() => {
      called = true
      return new Response(JSON.stringify(v1))
    })
    await expect(runConfig(envfront({ fetch, logger: quiet }))).rejects.toThrow(/nothing to embed/)
    const cfg = await runConfig(envfront({ fetch, logger: quiet }), 'serve')
    expect(cfg.define.__ENVFRONT_EMBEDDED__).toBe('undefined')
    expect(called).toBe(false)
    mkdirSync(join(root, '.envfront'))
    writeFileSync(join(root, '.envfront/embedded.json'), JSON.stringify({ projectId: PROJECT, environment: 'production', fetched_at: 'x', envelope: v1 }))
    const ok = await runConfig(envfront({ fetch, logger: quiet }))
    expect(JSON.parse(JSON.parse(ok.define.__ENVFRONT_EMBEDDED__!))).toEqual(v1)
  })

  test('404 with optional: true builds without embed', async () => {
    const fetch = fetchWith(() => new Response('{}', { status: 404 }))
    await expect(runConfig(envfront({ fetch, logger: quiet }))).rejects.toThrow(/404/)
    const cfg = await runConfig(envfront({ fetch, logger: quiet, optional: true }))
    expect(cfg.define.__ENVFRONT_EMBEDDED__).toBe('undefined')
    expect(readFileSync(join(root, 'src/envfront.d.ts'), 'utf8')).toContain('EnvfrontKey = never')
  })

  test('typegen: false skips the d.ts', async () => {
    const fetch = fetchWith(() => new Response(JSON.stringify(v1)))
    await runConfig(envfront({ fetch, logger: quiet, typegen: false }))
    expect(existsSync(join(root, 'src/envfront.d.ts'))).toBe(false)
  })

  test('renderTypes shape', () => {
    expect(renderTypes(['B', 'A'])).toContain('"B" | "A"')
  })
})

describe('cache hardening', () => {
  test('a corrupt cache file is ignored with a warning, not fatal', async () => {
    mkdirSync(join(root, '.envfront'), { recursive: true })
    writeFileSync(join(root, '.envfront/embedded.json'), '{not json')
    const warnings: string[] = []
    const failing = (() => Promise.reject(new Error('ECONNREFUSED'))) as unknown as typeof globalThis.fetch
    const cfg = await runConfig(envfront({ fetch: failing, optional: true, logger: { warn: (m) => warnings.push(m), info: () => {} } }))
    expect(cfg.define.__ENVFRONT_EMBEDDED__).toBe('undefined')
    expect(warnings.some((w) => /unreadable cache/.test(w))).toBe(true)
  })

  test('a tampered cached envelope is rejected on the offline path', async () => {
    const fetch = fetchWith(() => new Response(JSON.stringify(v1), { status: 200 }))
    await runConfig(envfront({ fetch, logger: quiet }))
    const cache = JSON.parse(readFileSync(join(root, '.envfront/embedded.json'), 'utf8'))
    cache.envelope.payload = cache.envelope.payload.slice(0, -2) + 'AA'
    writeFileSync(join(root, '.envfront/embedded.json'), JSON.stringify(cache))
    process.env.ENVFRONT_OFFLINE = '1'
    await expect(runConfig(envfront({ fetch, logger: quiet }))).rejects.toThrow(/failed verification/)
  })
})
