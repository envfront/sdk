import { createEnv } from '@feenv/core'
import type { FeenvEnv } from './feenv'

export const env = createEnv<FeenvEnv>({
  ...__FEENV_CONFIG__,
  embedded: __FEENV_EMBEDDED__,
  devOverrides: import.meta.env.DEV, // enables override() and ?__feenv_env=; compiled out of production builds
})
