import { getContext, setContext } from 'svelte'
import { readable, type Readable } from 'svelte/store'
import type { Env, EnvMeta, EnvSnapshot, EnvValues } from '@envfront/core'

/** Context key shared with EnvProvider.svelte (Symbol.for so the .svelte file needs no import). */
export const ENV_CONTEXT_KEY: symbol = Symbol.for('envfront.env')

/** Put an Env into Svelte context (call during component init). */
export function setEnvContext<T extends EnvValues = EnvValues>(env: Env<T>): Env<T> {
  setContext(ENV_CONTEXT_KEY, env)
  return env
}

/** Read the Env from context; throws when none was provided. */
export function getEnvContext<T extends EnvValues = EnvValues>(): Env<T> {
  const env = getContext<Env<T> | undefined>(ENV_CONTEXT_KEY)
  if (!env) throw new Error('envfront: no Env in context; wrap the tree in <EnvProvider> or call setEnvContext(env)')
  return env
}

/**
 * Readable store of the whole snapshot { values, version, hash }.
 * Subscribes to env while it has store subscribers; unsubscribes when the last one leaves.
 */
export function envStore<T extends EnvValues = EnvValues>(env: Env<T>): Readable<EnvSnapshot<T>> {
  return readable<EnvSnapshot<T>>(env.snapshot(), (set) => {
    set(env.snapshot())
    return env.subscribe(() => set(env.snapshot()))
  })
}

/** Readable store of one value; only notifies when that value changes (Svelte stores skip equal primitives). */
export function envValue<T extends EnvValues = EnvValues, K extends keyof T & string = keyof T & string>(env: Env<T>, key: K): Readable<T[K] | undefined> {
  return readable<T[K] | undefined>(env.get(key), (set) => {
    set(env.get(key))
    return env.subscribe(() => set(env.get(key)))
  })
}

/** Readable store of the release meta (version, hash, source, issuedAt, expiresAt, stale). */
export function envMeta<T extends EnvValues = EnvValues>(env: Env<T>): Readable<EnvMeta> {
  return readable<EnvMeta>(env.meta, (set) => {
    set(env.meta)
    return env.subscribe((_v, meta) => set(meta))
  })
}

/** Readable store that becomes true once env.ready resolves. */
export function envReady<T extends EnvValues = EnvValues>(env: Env<T>): Readable<boolean> {
  return readable<boolean>(env.isReady, (set) => {
    if (env.isReady) {
      set(true)
      return
    }
    let active = true
    void env.ready.then(() => {
      if (active) set(true)
    })
    return () => {
      active = false
    }
  })
}

/** Promise that resolves once the env is ready (sugar for {#await ready(env)}). */
export function ready<T extends EnvValues = EnvValues>(env: Env<T>): Promise<void> {
  return env.isReady ? Promise.resolve() : env.ready
}
