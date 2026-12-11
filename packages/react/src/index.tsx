import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Env, EnvSnapshot, EnvValues } from '@envfront/core'

const EnvContext = createContext<Env<EnvValues> | null>(null)

export interface EnvProviderProps<T extends EnvValues = EnvValues> {
  env: Env<T>
  /** Rendered until env.ready resolves. */
  fallback?: ReactNode
  children?: ReactNode
}

/** Provides an Env to the tree and defers rendering until it is ready. */
export function EnvProvider<T extends EnvValues = EnvValues>({ env, fallback = null, children }: EnvProviderProps<T>) {
  const [ready, setReady] = useState(env.isReady)
  useEffect(() => {
    let active = true
    if (env.isReady) {
      setReady(true)
      return
    }
    void env.ready.then(() => {
      if (active) setReady(true)
    })
    return () => {
      active = false
    }
  }, [env])
  if (!ready) return <>{fallback}</>
  return <EnvContext.Provider value={env as unknown as Env<EnvValues>}>{children}</EnvContext.Provider>
}

/** Returns the Env instance from context (or the explicitly passed one). */
export function useEnvInstance<T extends EnvValues = EnvValues>(env?: Env<T>): Env<T> {
  const ctx = useContext(EnvContext)
  const e = env ?? (ctx as unknown as Env<T> | null)
  if (!e) throw new Error('envfront: useEnv must be used inside <EnvProvider> or be given an env')
  return e
}

/** Subscribes to the whole snapshot: { values, version, hash }. */
export function useEnv<T extends EnvValues = EnvValues>(env?: Env<T>): EnvSnapshot<T> {
  const e = useEnvInstance(env)
  return useSyncExternalStore(e.subscribe, e.snapshot, e.snapshot)
}

/** Subscribes to a single key; re-renders only when that value changes. */
export function useEnvValue<T extends EnvValues = EnvValues, K extends keyof T & string = keyof T & string>(key: K, env?: Env<T>): T[K] | undefined {
  const e = useEnvInstance(env)
  return useSyncExternalStore(
    e.subscribe,
    () => e.get(key),
    () => e.get(key),
  )
}
