# @envfront/vite

Build-time plugin: fetches the latest release, verifies it with your public keys (a tampered or mismatched release fails the build), embeds it, and generates key types.

```ts
// vite.config.ts
import envfront from '@envfront/vite'
export default defineConfig({ plugins: [envfront()] })   // reads envfront.json; options override
```

```ts
// src/env.ts
import { createEnv } from '@envfront/core'            // or '@envfront/core/light'
export const env = createEnv<EnvfrontEnv>({ ...__ENVFRONT_CONFIG__, embedded: __ENVFRONT_EMBEDDED__ })
```

| Option        | Default                                                 |
| ------------- | ------------------------------------------------------- |
| `projectId`   | `envfront.json` `projectId`                             |
| `environment` | `ENVFRONT_ENV` → `envfront.json` default → `production` |
| `publicKeys`  | `envfront.json` `publicKeys`                            |
| `baseUrl`     | `envfront.json` `cdnUrl` → `https://cdn.envfront.app`   |
| `typegen`     | `src/envfront.d.ts` (`false` disables)                  |
| `cacheFile`   | `.envfront/embedded.json`                               |
| `offline`     | `ENVFRONT_OFFLINE=1`: use the cache only                |
| `optional`    | `false`: nothing to embed fails the build               |

Defines `__ENVFRONT_EMBEDDED__` (envelope JSON string) and `__ENVFRONT_CONFIG__` (`{ projectId, environment, publicKeys, baseUrl }`). The embedded release is the version floor: the SDK never accepts an older one.
