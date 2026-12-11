import type { NextConfig } from 'next'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))

const config: NextConfig = {
  // Monorepo: trace from the workspace root so symlinked @envfront/* packages resolve.
  outputFileTracingRoot: resolve(here, '../..'),
  turbopack: { root: resolve(here, '../..') },
}

export default config
