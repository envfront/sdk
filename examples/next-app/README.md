# example-next-app

Next.js (app router) with envfront:

- `app/page.tsx` (server component) calls `fetchEnv()` from `@envfront/node`: verified on the server, cached per project/env with ETag revalidation. Renders values during SSR.
- The verified envelope is passed to `app/client-env.tsx` (`'use client'`) as `embedded`, so the browser paints the same values immediately, re-verifies them, then follows SSE updates via `@envfront/core` + `@envfront/react`.
- `.envfront/embedded.json` is a build-time snapshot (vector chain v3). `bun run build` sets `ENVFRONT_OFFLINE=1` so `next build` never needs the network; at runtime without that flag the server fetches from `envfront.json.cdnUrl`.

```sh
bun run build   # ENVFRONT_OFFLINE=1 next build
bun run dev
```
