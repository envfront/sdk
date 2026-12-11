import { SvelteComponent } from 'svelte'
import type { Env, EnvValues } from '@envfront/core'

/** Provides `env` via context and renders the `fallback` slot until env.ready resolves. */
export default class EnvProvider extends SvelteComponent<{ env: Env<EnvValues> }, Record<string, never>, { default: Record<string, never>; fallback: Record<string, never> }> {}
