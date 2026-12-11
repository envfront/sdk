# @feenv/vite

Build-time plugin: fetches the latest release, verifies it with your public keys (a tampered or mismatched release fails the build), embeds it, and generates key types.

```ts
// vite.config.ts
import feenv from '@feenv/vite'
export default defineConfig({ plugins: [feenv()] })   // reads feenv.json; options override
```

```ts
// src/env.ts
import { createEnv } from '@feenv/core'            // or '@feenv/core/light'
export const env = createEnv<FeenvEnv>({ ...__FEENV_CONFIG__, embedded: __FEENV_EMBEDDED__ })
```

| Option        | Default                                            |
| ------------- | -------------------------------------------------- |
| `projectId`   | `feenv.json` `projectId`                           |
| `environment` | `FEENV_ENV` → `feenv.json` default → `production`  |
| `publicKeys`  | `feenv.json` `publicKeys`                          |
| `baseUrl`     | `feenv.json` `cdnUrl` → `https://cdn.envfront.app` |
| `typegen`     | `src/feenv.d.ts` (`false` disables)                |
| `cacheFile`   | `.feenv/embedded.json`                             |
| `offline`     | `FEENV_OFFLINE=1`: use the cache only              |
| `optional`    | `false`: nothing to embed fails the build          |

Defines `__FEENV_EMBEDDED__` (envelope JSON string) and `__FEENV_CONFIG__` (`{ projectId, environment, publicKeys, baseUrl }`). The embedded release is the version floor: the SDK never accepts an older one.
