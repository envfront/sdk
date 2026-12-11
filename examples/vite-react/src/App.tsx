import { useEffect, useState } from 'react'
import { useEnv } from '@envfront/react'
import type { EnvError, EnvGap } from '@envfront/core'
import { env } from './env'

export function App() {
  const { values, version, hash } = useEnv()
  const [errors, setErrors] = useState<EnvError[]>([])
  const [gaps, setGaps] = useState<EnvGap[]>([])
  const [updates, setUpdates] = useState<string[]>([])

  useEffect(() => {
    const offErr = env.on('error', (e) => setErrors((xs) => [...xs, e]))
    const offGap = env.on('gap', (g) => setGaps((xs) => [...xs, g]))
    const offChange = env.subscribe((_v, meta) => setUpdates((xs) => [...xs, `${new Date().toLocaleTimeString()} v${meta.version} via ${meta.source}`]))
    return () => {
      offErr()
      offGap()
      offChange()
    }
  }, [])

  return (
    <main style={{ fontFamily: 'system-ui', maxWidth: 720, margin: '2rem auto', lineHeight: 1.5 }}>
      <h1>envfront example</h1>
      <p>
        <strong>{env.projectId}</strong> / {env.environment} · version <code>{version}</code> · hash <code>{hash.slice(0, 19)}…</code>
      </p>
      <table>
        <tbody>
          {Object.entries(values).map(([k, v]) => (
            <tr key={k}>
              <td style={{ paddingRight: 16 }}>
                <code>{k}</code>
              </td>
              <td>
                <code>{v}</code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button onClick={() => void env.refresh()}>Refresh</button>
      <h2>Updates</h2>
      <ul>{updates.map((u, i) => <li key={i}>{u}</li>)}</ul>
      <h2>Gaps</h2>
      <ul>{gaps.map((g, i) => <li key={i}>missed releases between v{g.from} and v{g.to}</li>)}</ul>
      <h2>Errors</h2>
      <ul style={{ color: 'crimson' }}>
        {errors.map((e, i) => (
          <li key={i}>
            <code>{e.reason}</code> ({e.source}) {e.message}
          </li>
        ))}
      </ul>
    </main>
  )
}
