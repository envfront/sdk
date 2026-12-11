// Light entry (@envfront/core/light): WebCrypto Ed25519 + SHA-256, zero dependencies.
// Verification is asynchronous: the embedded release is applied right after its
// verification resolves (usually within a millisecond), then `ready` resolves.
// If this runtime lacks Ed25519 in SubtleCrypto, every release is rejected with
// reason `unsupported`; use the default entry (`@envfront/core`) there.
import { createEnvWith, validateConfig, type Env, type EnvConfig, type EnvValues } from './engine'
import { createVerifier, type SubtleLike } from './webcrypto'

export type {
  Env,
  EnvConfig,
  EnvError,
  EnvErrorReason,
  EnvGap,
  EnvMeta,
  EnvSnapshot,
  EnvSource,
  EnvStale,
  EnvTiming,
  EnvValues,
  EventSourceCtor,
  EventSourceLike,
  StorageLike,
} from './engine'
export { DEFAULT_BASE_URL } from './engine'
export {
  CLOCK_SKEW,
  DOMAIN,
  FORMAT_VERSION,
  HASH_PREFIX,
  KID_PREFIX,
  MAX_KEY_LEN,
  MAX_VALUE_LEN,
  PUBLIC_KEY_PREFIX,
  VerifyError,
  checkPayload,
  freezeValues,
  getValue,
  MAX_ENVELOPE_PAYLOAD_CHARS,
  MAX_SIG_CHARS,
  encodePublicKey,
  hashPayload,
  isSupported,
  kid,
  newKeySet,
  parsePayload,
  parsePublicKey,
  validateValues,
  verifyChain,
  verifyEnvelope,
} from './webcrypto'
export type {
  ChainItem,
  ChainResult,
  CheckOptions,
  CheckResult,
  CurrentState,
  Envelope,
  KeySet,
  Payload,
  Result,
  SubtleLike,
  Verified,
  Verifier,
  VerifyReason,
} from './webcrypto'
export { b64urlDecode, b64urlEncode } from './base64url'

export interface LightEnvConfig extends EnvConfig {
  /** Injectable SubtleCrypto (tests, polyfills). Default globalThis.crypto.subtle. */
  subtle?: SubtleLike
}

export function createEnv<T extends EnvValues = EnvValues>(config: LightEnvConfig): Env<T> {
  validateConfig(config)
  return createEnvWith<T>(config, createVerifier(config.publicKeys, config.subtle))
}
