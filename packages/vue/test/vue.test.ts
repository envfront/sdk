import { describe, expect, test } from 'bun:test'
import { defineComponent, h, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { createEnv, type Env } from '@envfront/core'
import { EnvProvider, provideEnv, useEnv, useEnvMeta, useEnvValue } from '../src/index'
import { makePayload, PROJECT, ENV, PUBLIC_KEY, sign, MemoryStorage } from '../../core/test/helpers'

type Values = { API_URL: string; FEATURE_X: string }

/** Wraps an env so tests can count live subscriptions. */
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

const Child = defineComponent({
  setup() {
    const url = useEnvValue<Values, 'API_URL'>('API_URL')
    const snap = useEnv<Values>()
    const meta = useEnvMeta()
    return () => h('div', [h('span', { 'data-testid': 'url' }, url.value ?? ''), h('span', { 'data-testid': 'version' }, String(snap.value.version)), h('span', { 'data-testid': 'source' }, meta.value.source)])
  },
})

describe('@envfront/vue', () => {
  test('renders fallback until ready, then values; updates on change', async () => {
    const v1 = sign(makePayload({ version: 1 }))
    let resolveFetch: (r: Response) => void = () => {}
    const fetchFn = (() => new Promise<Response>((r) => (resolveFetch = r))) as unknown as typeof fetch
    const env = createEnv<Values>({ projectId: PROJECT, environment: ENV, publicKeys: [PUBLIC_KEY], baseUrl: 'https://cdn.test', fetch: fetchFn, realtime: false, storage: new MemoryStorage(), devOverrides: true })
    const w = mount(EnvProvider, { props: { env: env as unknown as Env }, slots: { default: () => h(Child), fallback: () => h('p', { 'data-testid': 'loading' }, 'loading') } })
    expect(w.find('[data-testid=loading]').text()).toBe('loading')
    resolveFetch(new Response(JSON.stringify(v1), { status: 200, headers: { 'content-type': 'application/json' } }))
    await env.ready
    await nextTick()
    expect(w.find('[data-testid=url]').text()).toBe('https://api.example.com')
    expect(w.find('[data-testid=version]').text()).toBe('1')
    expect(w.find('[data-testid=source]').text()).toBe('fetch')
    env.override({ API_URL: 'http://override' })
    await nextTick()
    expect(w.find('[data-testid=url]').text()).toBe('http://override')
    w.unmount()
    env.close()
  })

  test('ready env renders immediately without fallback', () => {
    const env = createEnv<Values>({ projectId: PROJECT, environment: ENV, publicKeys: [PUBLIC_KEY], embedded: sign(makePayload()), autoStart: false, storage: new MemoryStorage(), devOverrides: true })
    const w = mount(EnvProvider, { props: { env: env as unknown as Env }, slots: { default: () => h(Child), fallback: () => h('p', 'loading') } })
    expect(w.find('[data-testid=version]').text()).toBe('1')
    expect(w.find('[data-testid=source]').text()).toBe('embedded')
    w.unmount()
    env.close()
  })

  test('provideEnv + unsubscribe on unmount; useEnvValue only updates on its key', async () => {
    const base = createEnv<Values>({ projectId: PROJECT, environment: ENV, publicKeys: [PUBLIC_KEY], embedded: sign(makePayload()), autoStart: false, storage: new MemoryStorage(), devOverrides: true })
    const { env, live } = counted(base)
    let urlRenders = 0
    const Leaf = defineComponent({
      setup() {
        const url = useEnvValue<Values, 'API_URL'>('API_URL')
        return () => {
          urlRenders++
          return h('i', url.value ?? '')
        }
      },
    })
    const Root = defineComponent({
      setup() {
        provideEnv(env)
        return () => h(Leaf)
      },
    })
    const w = mount(Root)
    expect(live()).toBe(1)
    expect(w.find('i').text()).toBe('https://api.example.com')
    const before = urlRenders
    env.override({ FEATURE_X: 'off' }) // other key: no re-render of Leaf
    await nextTick()
    expect(urlRenders).toBe(before)
    env.override({ API_URL: 'http://x' })
    await nextTick()
    expect(urlRenders).toBe(before + 1)
    expect(w.find('i').text()).toBe('http://x')
    w.unmount()
    expect(live()).toBe(0)
    base.close()
  })

  test('useEnv outside a provider throws a clear error', () => {
    const Bad = defineComponent({
      setup() {
        useEnv()
        return () => h('i')
      },
    })
    expect(() => mount(Bad, { global: { config: { warnHandler: () => {} } } })).toThrow(/EnvProvider/)
  })
})
