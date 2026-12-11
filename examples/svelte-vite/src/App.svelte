<script lang="ts">
  import EnvProvider from '@envfront/svelte/EnvProvider.svelte'
  import Page from './Page.svelte'
  import { env } from './env'
</script>

<EnvProvider {env}>
  <p slot="fallback">Loading env…</p>
  <Page />
</EnvProvider>
