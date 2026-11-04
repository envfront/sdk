# @feenv/react

React bindings for `@feenv/core` (React ≥ 18, `useSyncExternalStore`).

```tsx
import { EnvProvider, useEnv, useEnvValue } from '@feenv/react'

<EnvProvider env={env} fallback={<Splash />}>   // waits env.ready (needed with @feenv/core/light)
  <App />
</EnvProvider>

const apiUrl = useEnvValue('API_URL')            // re-renders only when that key changes
const { values, version, hash } = useEnv()       // whole snapshot
const env = useEnvInstance()                     // the Env: env.meta, env.on('stale'), ...
```

Works with both `@feenv/core` entries. For Next.js app router see `examples/next-app`: the server verifies with `@feenv/node` and passes the envelope to a client component as `embedded`.
