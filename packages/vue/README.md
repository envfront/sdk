# @feenv/vue

Vue 3 bindings for [`@feenv/core`](../core).

```ts
// env.ts
import { createEnv } from '@feenv/core'
export const env = createEnv<{ API_URL: string }>({ ...__FEENV_CONFIG__, embedded: __FEENV_EMBEDDED__ })
```

```vue
<!-- App.vue -->
<script setup lang="ts">
import { EnvProvider } from '@feenv/vue'
import { env } from './env'
import Page from './Page.vue'
</script>

<template>
  <EnvProvider :env="env">
    <template #fallback><p>Loading env…</p></template>
    <Page />
  </EnvProvider>
</template>
```

```vue
<!-- Page.vue -->
<script setup lang="ts">
import { useEnv, useEnvValue, useEnvMeta } from '@feenv/vue'
const apiUrl = useEnvValue('API_URL')   // ShallowRef<string | undefined>, updates only when API_URL changes
const snap = useEnv()                   // ShallowRef<{ values, version, hash }>
const meta = useEnvMeta()               // ShallowRef<{ version, hash, source, issuedAt, expiresAt, stale }>
</script>

<template>
  <p>{{ apiUrl }} (v{{ snap.version }}, {{ meta.source }})</p>
</template>
```

| Export               | Returns                              | Notes                                                        |
| -------------------- | ------------------------------------ | ------------------------------------------------------------ |
| `EnvProvider`        | component                            | prop `env`; renders `#fallback` until `env.ready` resolves   |
| `provideEnv(env)`    | void                                 | alternative to the component, call in `setup()`              |
| `useEnv(env?)`       | `ShallowRef<EnvSnapshot>`            | whole snapshot                                               |
| `useEnvValue(key)`   | `ShallowRef<value \| undefined>`     | per-key, no trigger when other keys change                   |
| `useEnvMeta(env?)`   | `ShallowRef<EnvMeta>`                |                                                              |
| `useEnvReady(env?)`  | `ShallowRef<boolean>`                |                                                              |
| `useEnvInstance()`   | `Env`                                | the injected instance                                        |

All composables subscribe in the current effect scope and unsubscribe on unmount. No `window` access at import; safe for SSR (pass `embedded` for a no-flash first render).
