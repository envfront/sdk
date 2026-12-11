# @envfront/react

React bindings for `@envfront/core` (React ≥ 18, `useSyncExternalStore`).

```tsx
import { EnvProvider, useEnv, useEnvValue } from '@envfront/react'

<EnvProvider env={env} fallback={<Splash />}>   // waits env.ready (needed with @envfront/core/light)
  <App />
</EnvProvider>

const apiUrl = useEnvValue('API_URL')            // re-renders only when that key changes
const { values, version, hash } = useEnv()       // whole snapshot
const env = useEnvInstance()                     // the Env: env.meta, env.on('stale'), ...
```

Works with both `@envfront/core` entries. For Next.js app router see `examples/next-app`: the server verifies with `@envfront/node` and passes the envelope to a client component as `embedded`.
