import { createEnv } from '@envfront/core'
import type { EnvfrontEnv } from './envfront'

export const env = createEnv<EnvfrontEnv>({
  ...__ENVFRONT_CONFIG__,
  embedded: __ENVFRONT_EMBEDDED__,
  devOverrides: import.meta.env.DEV, // enables override() and ?__envfront_env=; compiled out of production builds
})
