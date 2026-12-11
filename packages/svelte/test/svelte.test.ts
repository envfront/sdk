import { describe, expect, test } from 'bun:test'
import { get } from 'svelte/store'
import { createEnv, type Env } from '@envfront/core'
import { envMeta, envReady, envStore, envValue, ready } from '../src/index'
import { makePayload, PROJECT, ENV, PUBLIC_KEY, sign, MemoryStorage } from '../../core/test/helpers'

type Values = { API_URL: string; FEATURE_X: string }

function counted<T extends Record<string, string>>(env: Env<T>): { env: Env<T>; live: () => number } {
  let live = 0
  const proxy = new Proxy(env, {
    get(target, prop, receiver) {
      if (prop === 'subscribe') {
        return (fn: Parameters<Env<T>['subscribe']>[0]) => {
          live++
          const off = target.subscribe(fn)
          return () => {
            live--
            off()
          }
        }
      }
      return Reflect.get(target, prop, receiver)
    },
  })
  return { env: proxy, live: () => live }
}

const embedded = () => createEnv<Values>({ projectId: PROJECT, environment: ENV, publicKeys: [PUBLIC_KEY], embedded: sign(makePayload()), autoStart: false, storage: new MemoryStorage(), devOverrides: true })

describe('@envfront/svelte', () => {
  test('envStore / envValue / envMeta reflect the env and update on change', () => {
    const base = embedded()
    const { env, live } = counted(base)
    const store = envStore(env)
    const url = envValue(env, 'API_URL')
    const meta = envMeta(env)
    const seen: Array<string | undefined> = []
    const off1 = store.subscribe(() => {})
    const off2 = url.subscribe((v) => seen.push(v))
    const off3 = meta.subscribe(() => {})
    expect(live()).toBe(3)
    expect(get(store).version).toBe(1)
    expect(get(url)).toBe('https://api.example.com')
    expect(get(meta).source).toBe('embedded')
    env.override({ FEATURE_X: 'off' }) // other key: envValue store does not notify (same primitive)
    env.override({ API_URL: 'http://x' })
    expect(seen).toEqual(['https://api.example.com', 'http://x'])
    expect(get(store).values.FEATURE_X).toBe('off')
    off1()
    off2()
    off3()
    expect(live()).toBe(0) // readable stop → env unsubscribed
    base.close()
  })

  test('stores work without subscribers via get() and resubscribe cleanly', () => {
    const env = embedded()
    const store = envStore(env)
    expect(get(store).hash.startsWith('sha256:')).toBe(true)
    expect(get(envValue(env, 'FEATURE_X'))).toBe('true')
    env.close()
  })

  test('envReady + ready() resolve after the first fetch', async () => {
    const v1 = sign(makePayload({ version: 1 }))
    let resolveFetch: (r: Response) => void = () => {}
    const fetchFn = (() => new Promise<Response>((r) => (resolveFetch = r))) as unknown as typeof fetch
    const env = createEnv<Values>({ projectId: PROJECT, environment: ENV, publicKeys: [PUBLIC_KEY], baseUrl: 'https://cdn.test', fetch: fetchFn, realtime: false, storage: new MemoryStorage(), devOverrides: true })
    const r = envReady(env)
    const states: boolean[] = []
    const off = r.subscribe((v) => states.push(v))
    expect(states).toEqual([false])
    resolveFetch(new Response(JSON.stringify(v1), { status: 200, headers: { 'content-type': 'application/json' } }))
    await ready(env)
    await Promise.resolve()
    expect(states).toEqual([false, true])
    expect(get(envStore(env)).version).toBe(1)
    off()
    env.close()
  })

  test('ready() resolves immediately for an embedded env', async () => {
    const env = embedded()
    expect(get(envReady(env))).toBe(true)
    await ready(env)
    env.close()
  })
})
