import { describe, expect, test } from 'bun:test'
import { act, render, screen } from '@testing-library/react'
import { createEnv } from '@envfront/core'
import { EnvProvider, useEnv, useEnvValue } from '../src/index'
import { makePayload, PROJECT, ENV, PUBLIC_KEY, sign, MemoryStorage } from '../../core/test/helpers'

type Values = { API_URL: string; FEATURE_X: string }

function App() {
  const url = useEnvValue<Values, 'API_URL'>('API_URL')
  const { version } = useEnv<Values>()
  return (
    <div>
      <span data-testid="url">{url}</span>
      <span data-testid="version">{version}</span>
    </div>
  )
}

describe('@envfront/react', () => {
  test('renders fallback until ready, then values; updates on change', async () => {
    const v1 = sign(makePayload({ version: 1 }))
    let resolveFetch: (r: Response) => void = () => {}
    const fetchFn = (() => new Promise<Response>((r) => (resolveFetch = r))) as unknown as typeof fetch
    const env = createEnv<Values>({
      projectId: PROJECT,
      environment: ENV,
      publicKeys: [PUBLIC_KEY],
      baseUrl: 'https://cdn.test',
      fetch: fetchFn,
      realtime: false,
      storage: new MemoryStorage(),
      devOverrides: true,
    })
    render(
      <EnvProvider env={env} fallback={<p data-testid="loading">loading</p>}>
        <App />
      </EnvProvider>,
    )
    expect(screen.getByTestId('loading').textContent).toBe('loading')
    await act(async () => {
      resolveFetch(new Response(JSON.stringify(v1), { status: 200, headers: { 'content-type': 'application/json' } }))
      await env.ready
    })
    expect(screen.getByTestId('url').textContent).toBe('https://api.example.com')
    expect(screen.getByTestId('version').textContent).toBe('1')
    act(() => env.override({ API_URL: 'http://override' }))
    expect(screen.getByTestId('url').textContent).toBe('http://override')
    env.close()
  })

  test('ready env renders immediately without fallback', () => {
    const env = createEnv<Values>({ projectId: PROJECT, environment: ENV, publicKeys: [PUBLIC_KEY], embedded: sign(makePayload()), autoStart: false, storage: new MemoryStorage(), devOverrides: true })
    render(
      <EnvProvider env={env} fallback={<p>loading</p>}>
        <App />
      </EnvProvider>,
    )
    expect(screen.getByTestId('version').textContent).toBe('1')
    env.close()
  })
})
