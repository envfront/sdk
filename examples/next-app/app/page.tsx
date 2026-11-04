// Server component: verifies the latest release on the server with @feenv/node and
// renders values during SSR. The verified envelope is handed to the client SDK as
// `embedded`, so the browser renders the same values on first paint and then follows
// realtime updates (the browser re-verifies with the public key in feenv.json).
import { fetchEnv } from '@feenv/node'
import feenv from '../feenv.json'
import cache from '../.feenv/embedded.json'
import { ClientEnv } from './client-env'

const config = {
  projectId: feenv.projectId,
  environment: feenv.environments.default,
  publicKeys: feenv.publicKeys,
  baseUrl: feenv.cdnUrl,
}

export default async function Page() {
  const r = await fetchEnv({
    ...config,
    // Build-time snapshot (written by `feenv pull` or @feenv/vite's cache). Used when
    // the network is unavailable, and exclusively when FEENV_OFFLINE=1 (e.g. `next build` in CI).
    embedded: cache.envelope,
    offline: process.env.FEENV_OFFLINE === '1',
  })
  return (
    <main>
      <h1>feenv + Next.js</h1>
      <p>
        <strong>{config.projectId}</strong> / {config.environment}
      </p>
      <h2>Server (SSR via @feenv/node)</h2>
      <p>
        version <code>{r.version}</code> · source <code>{r.source}</code> · hash <code>{r.hash.slice(0, 19)}…</code>
        {r.stale ? <strong style={{ color: 'darkorange' }}> · stale</strong> : null}
      </p>
      <table>
        <tbody>
          {Object.entries(r.values).map(([k, v]) => (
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
      <h2>Client (@feenv/core + @feenv/react, live)</h2>
      <ClientEnv config={config} embedded={r.envelope} />
    </main>
  )
}
