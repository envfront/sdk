import { createEnv } from '@feenv/core'
import type { FeenvEnv } from './feenv'

export const env = createEnv<FeenvEnv>({
  ...__FEENV_CONFIG__,
  embedded: __FEENV_EMBEDDED__,
  allowQueryOverride: import.meta.env.DEV,
})
