import * as ed from '@noble/ed25519'
import { sha512 } from '@noble/hashes/sha2.js'
import { hexToBytes } from '@noble/hashes/utils.js'
import { b64urlEncode } from '../src/base64url'
import { DOMAIN, encodePublicKey, kid, type Envelope, type Payload } from '../src/verify'
import type { EventSourceLike } from '../src/env'
import vectors from './vectors/bundle.json'

ed.hashes.sha512 = sha512

export const SEED = hexToBytes(vectors.seed_hex)
export const PUB = ed.getPublicKey(SEED)
export const PUBLIC_KEY = encodePublicKey(PUB)
export const KID = kid(PUB)
export const PROJECT = 'prj_01HX8KTESTVECTOR'
export const ENV = 'production'
export const NOW = Math.floor(Date.now() / 1000)

const enc = new TextEncoder()

export function makePayload(over: Partial<Payload> = {}): Payload {
  return {
    v: 1,
    project: PROJECT,
    env: ENV,
    version: 1,
    issued_at: NOW - 10,
    expires_at: null,
    prev: null,
    kid: KID,
    values: { API_URL: 'https://api.example.com', FEATURE_X: 'true' },
    ...over,
  }
}

export function signBytes(bytes: Uint8Array, seed: Uint8Array = SEED): Envelope {
  const msg = new Uint8Array(enc.encode(DOMAIN).length + bytes.length)
  msg.set(enc.encode(DOMAIN), 0)
  msg.set(bytes, enc.encode(DOMAIN).length)
  const sig = ed.sign(msg, seed)
  return { payload: b64urlEncode(bytes), sig: b64urlEncode(sig), kid: kid(ed.getPublicKey(seed)) }
}

export function sign(p: Payload, seed: Uint8Array = SEED): Envelope {
  return signBytes(enc.encode(JSON.stringify(p)), seed)
}

export function envelopeBytes(e: Envelope): Uint8Array {
  const b64 = e.payload.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (e.payload.length % 4)) % 4)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export class MemoryStorage {
  map = new Map<string, string>()
  getItem(k: string) {
    return this.map.has(k) ? this.map.get(k)! : null
  }
  setItem(k: string, v: string) {
    this.map.set(k, v)
  }
  removeItem(k: string) {
    this.map.delete(k)
  }
}

export class FakeEventSource implements EventSourceLike {
  static instances: FakeEventSource[] = []
  static reset() {
    FakeEventSource.instances = []
  }
  onopen: ((ev: unknown) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null
  closed = false
  listeners = new Map<string, Array<(ev: { data: string }) => void>>()
  constructor(public url: string) {
    FakeEventSource.instances.push(this)
  }
  addEventListener(type: string, fn: (ev: { data: string }) => void) {
    const arr = this.listeners.get(type) ?? []
    arr.push(fn)
    this.listeners.set(type, arr)
  }
  close() {
    this.closed = true
  }
  open() {
    this.onopen?.({})
  }
  emit(type: string, data: unknown) {
    for (const fn of this.listeners.get(type) ?? []) fn({ data: typeof data === 'string' ? data : JSON.stringify(data) })
  }
  fail() {
    this.onerror?.({})
  }
}

export type FetchHandler = (url: string, init?: RequestInit) => Response | Promise<Response>

/** Creates a fetch mock that records calls and delegates to a handler. */
export function mockFetch(handler: FetchHandler) {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    calls.push({ url, init })
    return handler(url, init)
  }) as unknown as typeof fetch
  return { fn, calls }
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
}

export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
