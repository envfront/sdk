// Default entry: synchronous verification with @noble/ed25519. Embedded releases
// are applied before createEnv returns (no flash of empty values).
import { createEnvWith, validateConfig, type Env, type EnvConfig, type EnvValues } from './engine'
import { createVerifier } from './verify'

export * from './engine'

export function createEnv<T extends EnvValues = EnvValues>(config: EnvConfig): Env<T> {
  validateConfig(config)
  return createEnvWith<T>(config, createVerifier(config.publicKeys))
}
