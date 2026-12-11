# @envfront/svelte

Svelte stores and an `EnvProvider` component for [`@envfront/core`](../core). Works with Svelte 4 and 5 (the component is runes-free).

```ts
// env.ts
import { createEnv } from '@envfront/core'
export const env = createEnv<{ API_URL: string }>({ ...__ENVFRONT_CONFIG__, embedded: __ENVFRONT_EMBEDDED__ })
```

```svelte
<!-- App.svelte -->
<script lang="ts">
  import EnvProvider from '@envfront/svelte/EnvProvider.svelte'
  import Page from './Page.svelte'
  import { env } from './env'
</script>

<EnvProvider {env}>
  <p slot="fallback">Loading env…</p>
  <Page />
</EnvProvider>
```

```svelte
<!-- Page.svelte -->
<script lang="ts">
  import { getEnvContext, envStore, envValue, envMeta } from '@envfront/svelte'
  const env = getEnvContext()
  const snap = envStore(env)        // Readable<{ values, version, hash }>
  const apiUrl = envValue(env, 'API_URL')
  const meta = envMeta(env)
</script>

<p>{$apiUrl} (v{$snap.version}, {$meta.source})</p>
```

| Export               | Returns                 | Notes                                                  |
| -------------------- | ----------------------- | ------------------------------------------------------ |
| `EnvProvider.svelte` | component               | prop `env`; slot `fallback` until `env.ready`          |
| `setEnvContext(env)` | `Env`                   | manual alternative to the component                    |
| `getEnvContext()`    | `Env`                   | throws when missing                                    |
| `envStore(env)`      | `Readable<EnvSnapshot>` | subscribes to env only while the store has subscribers |
| `envValue(env, key)` | `Readable<value>`       | notifies only when that value changes                  |
| `envMeta(env)`       | `Readable<EnvMeta>`     |                                                        |
| `envReady(env)`      | `Readable<boolean>`     |                                                        |
| `ready(env)`         | `Promise<void>`         | for `{#await ready(env)}`                              |

Stores are plain `svelte/store` readables, so they also work in `.svelte.ts` modules and in Svelte 4. No `window` access at import (SSR-safe); pass `embedded` for a no-flash first render.

`EnvProvider.svelte` ships as source (`svelte` export condition); your bundler's Svelte plugin compiles it. Component tests are not part of `bun test` (no Svelte compiler in the test runner); the stores are tested directly.
