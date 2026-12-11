# example: svelte-vite

```sh
bun install
bun run dev                     # fetches latest from cdnUrl in envfront.json (localhost:45089)
ENVFRONT_OFFLINE=1 bun run build   # builds from .envfront/embedded.json (test-vector release)
```

`envfront.json` points at the test-vector project/public key so the example builds without a backend. Replace with your own after `envfront init`.
