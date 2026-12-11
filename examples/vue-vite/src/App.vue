<script setup lang="ts">
import { EnvProvider } from '@envfront/vue'
import { env } from './env'
import Page from './Page.vue'
</script>

<template>
  <EnvProvider :env="env">
    <template #fallback><p>Loading env…</p></template>
    <Page />
  </EnvProvider>
</template>
