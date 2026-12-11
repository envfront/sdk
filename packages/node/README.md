# @envfront/node

envfront for servers, SSR and edge runtimes (Node ≥ 20, Bun, Deno, Workers). Same verification rules as the browser SDK; the public key is the trust anchor.

## `fetchEnv()` — one shot with cache

```ts
import { fetchEnv } from '@envfront/node'

const r = await fetchEnv<{ API_URL: string }>({
  projectId: 'prj_...',
  environment: 'production',
  publicKeys: ['ed25519:...'],
  baseUrl: 'https://cdn.envfront.app',
  cacheTtlMs: 30_000,          // serve from memory this long, then revalidate with ETag (304)
  onStale: 'warn',             // 'reject' throws when expires_at has passed
  embedded: snapshot,          // optional build-time envelope: fallback when the network fails
  offline: process.env.ENVFRONT_OFFLINE === '1',   // never touch the network (CI builds)
})
r.values.API_URL
r.version; r.hash; r.issuedAt; r.expiresAt; r.stale
r.source        // 'fetch' | 'cache' | 'embedded'
r.envelope      // verified envelope: pass to the browser SDK as `embedded` (it re-verifies)
```

Resolution order: in-memory cache within TTL → `GET /latest` with `If-None-Match` → on network failure: cache of any age → `embedded`. A release older than the cached one is rejected (`rollback`); the same version re-served is a no-op. Throws `EnvfrontVerifyError` with `reason` (`bad_sig`, `unknown_key`, `rollback`, `stale`, `mismatch`, `network`, `not_found`, `no_source`, …) and `status` for HTTP failures. `clearCache()` drops the cache (tests, key rotation).

## `createNodeEnv()` — long-lived, polling

```ts
import { createNodeEnv } from '@envfront/node'

const env = createNodeEnv({ projectId, environment, publicKeys, pollInterval: 60_000 })
await env.ready
env.get('API_URL'); env.subscribe(...); env.on('error', ...); env.close()
```

The `@envfront/core` engine in polling mode (no SSE, no localStorage). Timers are `unref`'d.

See `examples/next-app` for SSR + client hydration without a flash.


## Security notes

- The cache key includes the `publicKeys` set: a caller with a different trust anchor never receives a release that was verified against another one.
- `content-length` above `2 × maxPayload` is rejected before the body is parsed; the same strict payload rules as `@envfront/core` apply, and `values` is a frozen null-prototype object.
