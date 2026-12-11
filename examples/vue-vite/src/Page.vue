<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useEnv, useEnvMeta } from '@envfront/vue'
import type { EnvError, EnvGap } from '@envfront/core'
import { env } from './env'

const snap = useEnv()
const meta = useEnvMeta()
const errors = ref<EnvError[]>([])
const gaps = ref<EnvGap[]>([])
const updates = ref<string[]>([])
let offs: Array<() => void> = []
onMounted(() => {
  offs = [
    env.on('error', (e) => errors.value.push(e)),
    env.on('gap', (g) => gaps.value.push(g)),
    env.subscribe((_v, m) => updates.value.push(`${new Date().toLocaleTimeString()} v${m.version} via ${m.source}`)),
  ]
})
onUnmounted(() => offs.forEach((off) => off()))
</script>

<template>
  <main style="font-family: system-ui; max-width: 720px; margin: 2rem auto; line-height: 1.5">
    <h1>envfront vue example</h1>
    <p>
      <strong>{{ env.projectId }}</strong> / {{ env.environment }} · version <code>{{ snap.version }}</code> · hash <code>{{ snap.hash.slice(0, 19) }}…</code>
      · source <code>{{ meta.source }}</code>
      <span v-if="meta.stale" style="color: darkorange"> · stale</span>
    </p>
    <table>
      <tbody>
        <tr v-for="(v, k) in snap.values" :key="k">
          <td style="padding-right: 16px"><code>{{ k }}</code></td>
          <td><code>{{ v }}</code></td>
        </tr>
      </tbody>
    </table>
    <button @click="env.refresh()">Refresh</button>
    <h2>Updates</h2>
    <ul><li v-for="(u, i) in updates" :key="i">{{ u }}</li></ul>
    <h2>Gaps</h2>
    <ul><li v-for="(g, i) in gaps" :key="i">missed releases between v{{ g.from }} and v{{ g.to }}</li></ul>
    <h2>Errors</h2>
    <ul style="color: crimson"><li v-for="(e, i) in errors" :key="i"><code>{{ e.reason }}</code> ({{ e.source }}) {{ e.message }}</li></ul>
  </main>
</template>
