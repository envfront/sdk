'use client'
import { useEffect, useMemo, useState } from 'react'
import { createEnv, type Envelope, type EnvError } from '@envfront/core'
import { EnvProvider, useEnv } from '@envfront/react'

interface Props {
  config: { projectId: string; environment: string; publicKeys: string[]; baseUrl: string }
  embedded: Envelope
}

export function ClientEnv({ config, embedded }: Props) {
  // One instance per mounted component. `embedded` comes from the server render, already
  // verified there; the SDK verifies it again here with the same public key before applying.
  const env = useMemo(() => createEnv({ ...config, embedded }), [config, embedded])
  useEffect(() => () => env.close(), [env])
  return (
    <EnvProvider env={env} fallback={<p>Loading env…</p>}>
      <Values env={env} />
    </EnvProvider>
  )
}

function Values({ env }: { env: ReturnType<typeof createEnv> }) {
  const { values, version, hash } = useEnv()
  const [errors, setErrors] = useState<EnvError[]>([])
  const [updates, setUpdates] = useState<string[]>([])
  useEffect(() => {
    const offErr = env.on('error', (e) => setErrors((xs) => [...xs, e]))
    const offChange = env.subscribe((_v, meta) => setUpdates((xs) => [...xs, `v${meta.version} via ${meta.source}${meta.stale ? ' (stale)' : ''}`]))
    return () => {
      offErr()
      offChange()
    }
  }, [env])
  return (
    <>
      <p>
        version <code>{version}</code> · source <code>{env.meta.source}</code> · hash <code>{hash.slice(0, 19)}…</code>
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
      <h3>Updates</h3>
      <ul>{updates.map((u, i) => <li key={i}>{u}</li>)}</ul>
      <h3>Errors</h3>
      <ul style={{ color: 'crimson' }}>
        {errors.map((e, i) => (
          <li key={i}>
            <code>{e.reason}</code> ({e.source}) {e.message}
          </li>
        ))}
      </ul>
    </>
  )
}
