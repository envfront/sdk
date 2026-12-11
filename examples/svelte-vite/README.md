# example: svelte-vite

```sh
bun install
bun run dev                     # fetches latest from cdnUrl in feenv.json (localhost:45089)
FEENV_OFFLINE=1 bun run build   # builds from .feenv/embedded.json (test-vector release)
```

`feenv.json` points at the test-vector project/public key so the example builds without a backend. Replace with your own after `feenv init`.
