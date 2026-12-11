import {
  defineComponent,
  getCurrentScope,
  h,
  inject,
  onScopeDispose,
  provide,
  shallowRef,
  type InjectionKey,
  type PropType,
  type ShallowRef,
} from 'vue'
import type { Env, EnvMeta, EnvSnapshot, EnvValues } from '@envfront/core'

/** Injection key used by provideEnv / EnvProvider. */
export const ENV_KEY: InjectionKey<Env<EnvValues>> = Symbol.for('envfront.env') as InjectionKey<Env<EnvValues>>

/** Provide an Env to the component subtree (call inside setup()). */
export function provideEnv<T extends EnvValues = EnvValues>(env: Env<T>): void {
  provide(ENV_KEY, env as unknown as Env<EnvValues>)
}

/** Returns the Env from injection (or the explicitly passed one). */
export function useEnvInstance<T extends EnvValues = EnvValues>(env?: Env<T>): Env<T> {
  const e = env ?? (inject(ENV_KEY, null) as unknown as Env<T> | null)
  if (!e) throw new Error('envfront: useEnv must be used inside <EnvProvider> / after provideEnv(), or be given an env')
  return e
}

function dispose(off: () => void): void {
  if (getCurrentScope()) onScopeDispose(off)
}

/** Shallow ref of the whole snapshot: { values, version, hash }. Updates on every applied release. */
export function useEnv<T extends EnvValues = EnvValues>(env?: Env<T>): ShallowRef<EnvSnapshot<T>> {
  const e = useEnvInstance(env)
  const r = shallowRef<EnvSnapshot<T>>(e.snapshot())
  dispose(
    e.subscribe(() => {
      r.value = e.snapshot()
    }),
  )
  return r
}

/** Shallow ref of one value. Only triggers when that value changes. */
export function useEnvValue<T extends EnvValues = EnvValues, K extends keyof T & string = keyof T & string>(key: K, env?: Env<T>): ShallowRef<T[K] | undefined> {
  const e = useEnvInstance(env)
  const r = shallowRef(e.get(key)) as ShallowRef<T[K] | undefined>
  dispose(
    e.subscribe(() => {
      const next = e.get(key)
      if (next !== r.value) r.value = next
    }),
  )
  return r
}

/** Shallow ref of the release meta (version, hash, source, issuedAt, expiresAt, stale). */
export function useEnvMeta<T extends EnvValues = EnvValues>(env?: Env<T>): ShallowRef<EnvMeta> {
  const e = useEnvInstance(env)
  const r = shallowRef<EnvMeta>(e.meta)
  dispose(
    e.subscribe((_v, meta) => {
      r.value = meta
    }),
  )
  return r
}

/** Shallow ref that flips to true once env.ready resolves. */
export function useEnvReady<T extends EnvValues = EnvValues>(env?: Env<T>): ShallowRef<boolean> {
  const e = useEnvInstance(env)
  const r = shallowRef(e.isReady)
  if (!r.value) {
    let active = true
    dispose(() => {
      active = false
    })
    void e.ready.then(() => {
      if (active) r.value = true
    })
  }
  return r
}

/**
 * Provides `env` to the subtree and renders the `fallback` slot until env.ready resolves.
 * Usage: <EnvProvider :env="env"><template #fallback>Loading…</template><App /></EnvProvider>
 */
export const EnvProvider = defineComponent({
  name: 'EnvfrontEnvProvider',
  props: {
    env: { type: Object as PropType<Env<EnvValues>>, required: true },
  },
  setup(props, { slots }) {
    provide(ENV_KEY, props.env)
    const ready = shallowRef(props.env.isReady)
    if (!ready.value) {
      let active = true
      dispose(() => {
        active = false
      })
      void props.env.ready.then(() => {
        if (active) ready.value = true
      })
    }
    return () => (ready.value ? slots.default?.() ?? null : slots.fallback?.() ?? null)
  },
})

export { h }
