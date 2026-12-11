// Picks the environment at runtime from the hostname: the same build serves
// staging.example.com and example.com. Rejects releases whose expires_at has passed.
import { createEnv, type EnvError } from '@feenv/core'

const environment = () => (location.hostname.startsWith('staging') ? 'staging' : 'production')

const env = createEnv({
  projectId: 'prj_01HX8KTESTVECTOR',
  environment, // resolved once at creation
  publicKeys: ['ed25519:Pqto9XgF2hOAAEm64lw8b8x2MHTMy3gPPv65CDSV81c'],
  baseUrl: import.meta.env.VITE_FEENV_CDN ?? 'http://localhost:45089',
  onStale: 'reject', // an expired release is never applied; the error list shows `stale`
  devOverrides: import.meta.env.DEV, // override() + ?__feenv_env=staging in dev only
})

const $ = (id: string) => document.getElementById(id)!
$('which').innerHTML = `hostname <code>${location.hostname}</code> → environment <code>${env.environment}</code>`

function render() {
  const m = env.meta
  $('meta').innerHTML =
    `version <code>${m.version}</code> · source <code>${m.source}</code>` +
    (m.expiresAt ? ` · expires <code>${new Date(m.expiresAt * 1000).toISOString()}</code>` : '') +
    (m.stale ? ' · <span class="stale">stale</span>' : '')
  $('values').innerHTML = Object.entries(env.all())
    .map(([k, v]) => `<tr><td style="padding-right:16px"><code>${k}</code></td><td><code>${v}</code></td></tr>`)
    .join('')
}
const addError = (e: EnvError) => {
  const li = document.createElement('li')
  li.innerHTML = `<code>${e.reason}</code> (${e.source}) ${e.message}`
  $('errors').appendChild(li)
}

env.subscribe(render)
env.on('error', addError)
env.on('stale', ({ version, expiresAt }) => {
  const li = document.createElement('li')
  li.innerHTML = `release v${version} expired at ${new Date(expiresAt * 1000).toISOString()}`
  $('errors').appendChild(li)
  render()
})
render()
