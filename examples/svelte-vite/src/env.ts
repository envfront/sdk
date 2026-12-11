import { createEnv } from '@envfront/core'
import type { EnvfrontEnv } from './envfront'

export const env = createEnv<EnvfrontEnv>({
  ...__ENVFRONT_CONFIG__,
  embedded: __ENVFRONT_EMBEDDED__,
  allowQueryOverride: import.meta.env.DEV,
})
