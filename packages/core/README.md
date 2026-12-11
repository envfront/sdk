# @envfront/core

Runtime env for the frontend, end-to-end signed. The SDK only accepts releases signed by your team's Ed25519 key; the public key lives in your app code and is never fetched from the server.

```ts
import { createEnv } from '@envfront/core'

export const env = createEnv<{ API_URL: string; FEATURE_X: string }>({
  projectId: 'prj_01HX8K...',
  environment: 'production',               // or () => string, e.g. by hostname
  publicKeys: ['ed25519:...'],             // trust anchor, >= 1
  embedded: __ENVFRONT_EMBEDDED__,            // from @envfront/vite (optional)
  realtime: true,                          // SSE, default
  pollInterval: 60_000,                    // fallback polling
  onStale: 'warn',                         // 'warn' | 'reject' when expires_at passed
  persist: 'localStorage',                 // | 'memory'
  baseUrl: 'https://cdn.envfront.app',
})

await env.ready
env.get('API_URL')
env.all()
env.version
env.meta                                   // { version, hash, source, issuedAt, expiresAt, stale }
env.subscribe((values, meta) => {})       // meta.source: embedded | persisted | fetch | sse
env.on('error', (e) => {})                 // e.reason: bad_sig | rollback | unknown_key | stale | network | ...
env.on('gap', ({ from, to }) => {})
env.on('stale', ({ version, expiresAt }) => {})   // once per applied release, when expires_at passes
env.refresh()
env.close()
```

## Two entries

| Entry                  | Crypto                             | Verify | Embedded apply                              | Size (min+gz) | Runtime                                                    |
| ---------------------- | ---------------------------------- | ------ | ------------------------------------------- | ------------- | ---------------------------------------------------------- |
| `@envfront/core`       | `@noble/ed25519` + `@noble/hashes` | sync   | before `createEnv` returns                  | 13.1 KB       | any ES2020 runtime                                         |
| `@envfront/core/light` | WebCrypto (SubtleCrypto Ed25519)   | async  | right after verification resolves (`ready`) | 5.6 KB        | Chrome 113+, Safari 17+, Firefox 130+, Node 20+, Bun, Deno |

Same API, same rules, same tests. Pick `light` when bundle size matters and your browser floor supports Ed25519 in WebCrypto; on a runtime without it every release is rejected with reason `unsupported` and `env.all()` stays empty (misconfiguration, not a data problem; it is reported, never thrown). The default entry applies `embedded` synchronously, so the first render already has values; with `light`, render after `await env.ready` (or use `<EnvProvider fallback>` from `@envfront/react`).

```ts
import { createEnv, isSupported } from '@envfront/core/light'
```

Budgets enforced by `bun run size`: light ≤ 8 KB gz, default ≤ 14 KB gz.

## Verification order

Every release, every source: known kid → Ed25519 signature over `"envfront/release/v1\n" + payload bytes` → parse → project/env match → version strictly greater than current → `issued_at` not in the future → `expires_at` policy → chain link (`prev`) → apply. A rejected release never changes state; it is reported through `on('error')`.

Boot order: `embedded` (build-time, sets the version floor) → persisted copy from `localStorage` (if newer) → `GET /latest` (ETag) → SSE `/events?since=<version>`. SSE failing 3 times switches to polling and retries SSE after 5 minutes. Hidden tabs close the SSE connection and reopen on focus. Timers are `unref`'d, so a Node process is never kept alive by the SDK.

## Expiry

`expires_at` is set by the publisher (project setting). `env.meta.stale` is evaluated at read time. With `onStale: 'warn'` (default) an expired release is applied, reported once as `error` reason `stale`, and `on('stale')` fires; if the applied release expires while the page is open, `on('stale')` fires then. With `'reject'` an expired release is never applied.

## SSR / non-browser

With no `fetch`, `EventSource`, `localStorage` or `document` the instance works from `embedded` only. For servers use [`@envfront/node`](../node).

Dev helpers: `devOverrides: import.meta.env.DEV` enables `env.override({...})` and `?__envfront_env=staging`. Without it `override()` is a no-op that emits an `override_disabled` error, so production bundles cannot be steered by a query string or a console call. (`allowQueryOverride` is a deprecated alias for the query part.)

Low-level exports: `verifyEnvelope`, `checkPayload`, `verifyChain`, `newKeySet`, `kid`, `hashPayload`, `parsePayload`, `createVerifier`, `createEnvWith` (bring your own `Verifier`).


## Security notes

- The public keys in `publicKeys` are the only trust anchor. Nothing fetched from the network, `localStorage`, `embedded` or the Vite cache is applied before its Ed25519 signature verifies against them.
- Size guards run before any decoding or crypto: payload strings over 1 MiB (`MAX_ENVELOPE_PAYLOAD_CHARS`), signatures over 128 chars and `content-length` above `2 × maxPayload` are rejected with `too_large` / `bad_format` without touching the body.
- Payload parsing is strict: keys must match `^[A-Z][A-Z0-9_]*$` (so `__proto__`, `constructor`, `prototype` are impossible), values must be strings, `prev` must be `sha256:<64 hex>`, versions are safe integers. JSON is only parsed after the signature check.
- Values are exposed as frozen objects with a `null` prototype; `env.get()` is an own-property lookup, so `env.get('constructor')` is `undefined`, never `Object`.
- A `304 Not Modified` never changes state; a persisted release is re-verified before it is applied and deleted if it fails.
- `override()` and `?__envfront_env` only work with `devOverrides: true`; set it to `import.meta.env.DEV` so they disappear from production builds.
- The vite plugin writes `.envfront/embedded.json` only after verification and re-verifies it before embedding from cache; a corrupt cache file is ignored, a tampered one fails the build.
