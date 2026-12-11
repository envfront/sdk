// Server component: verifies the latest release on the server with @envfront/node and
// renders values during SSR. The verified envelope is handed to the client SDK as
// `embedded`, so the browser renders the same values on first paint and then follows
// realtime updates (the browser re-verifies with the public key in envfront.json).
import { fetchEnv } from '@envfront/node'
import envfront from '../envfront.json'
import cache from '../.envfront/embedded.json'
import { ClientEnv } from './client-env'

const config = {
  projectId: envfront.projectId,
  environment: envfront.environments.default,
  publicKeys: envfront.publicKeys,
  baseUrl: envfront.cdnUrl,
}

export default async function Page() {
  const r = await fetchEnv({
    ...config,
    // Build-time snapshot (written by `envfront pull` or @envfront/vite's cache). Used when
    // the network is unavailable, and exclusively when ENVFRONT_OFFLINE=1 (e.g. `next build` in CI).
    embedded: cache.envelope,
    offline: process.env.ENVFRONT_OFFLINE === '1',
  })
  return (
    <main>
      <h1>envfront + Next.js</h1>
      <p>
        <strong>{config.projectId}</strong> / {config.environment}
      </p>
      <h2>Server (SSR via @envfront/node)</h2>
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
      <h2>Client (@envfront/core + @envfront/react, live)</h2>
      <ClientEnv config={config} embedded={r.envelope} />
    </main>
  )
}
