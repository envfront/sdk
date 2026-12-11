<script lang="ts">
  import { onDestroy } from 'svelte'
  import { envStore, envMeta, getEnvContext } from '@envfront/svelte'
  import type { EnvError, EnvGap } from '@envfront/core'

  const env = getEnvContext()
  const snap = envStore(env)
  const meta = envMeta(env)
  let errors: EnvError[] = []
  let gaps: EnvGap[] = []
  let updates: string[] = []
  const offs = [
    env.on('error', (e) => (errors = [...errors, e])),
    env.on('gap', (g) => (gaps = [...gaps, g])),
    env.subscribe((_v, m) => (updates = [...updates, `${new Date().toLocaleTimeString()} v${m.version} via ${m.source}`])),
  ]
  onDestroy(() => offs.forEach((off) => off()))
</script>

<main style="font-family: system-ui; max-width: 720px; margin: 2rem auto; line-height: 1.5">
  <h1>envfront svelte example</h1>
  <p>
    <strong>{env.projectId}</strong> / {env.environment} · version <code>{$snap.version}</code> · hash <code>{$snap.hash.slice(0, 19)}…</code>
    · source <code>{$meta.source}</code>{#if $meta.stale}<span style="color: darkorange"> · stale</span>{/if}
  </p>
  <table>
    <tbody>
      {#each Object.entries($snap.values) as [k, v] (k)}
        <tr><td style="padding-right: 16px"><code>{k}</code></td><td><code>{v}</code></td></tr>
      {/each}
    </tbody>
  </table>
  <button on:click={() => env.refresh()}>Refresh</button>
  <h2>Updates</h2>
  <ul>{#each updates as u, i (i)}<li>{u}</li>{/each}</ul>
  <h2>Gaps</h2>
  <ul>{#each gaps as g, i (i)}<li>missed releases between v{g.from} and v{g.to}</li>{/each}</ul>
  <h2>Errors</h2>
  <ul style="color: crimson">{#each errors as e, i (i)}<li><code>{e.reason}</code> ({e.source}) {e.message}</li>{/each}</ul>
</main>
