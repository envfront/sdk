# example-hostname-env

Vanilla Vite + TypeScript. One build, environment chosen at runtime:

```ts
environment: () => (location.hostname.startsWith('staging') ? 'staging' : 'production')
```

Also sets `onStale: 'reject'`: a release whose `expires_at` has passed is never applied and shows up in the error list as `stale`; `env.on('stale')` fires when the applied release expires while the page is open.

```sh
bun run build      # offline, no embed
bun run dev        # ?__envfront_env=staging switches env in dev
```
