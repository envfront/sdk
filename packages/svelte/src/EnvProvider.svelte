<script>
  // Runes-free so it compiles under Svelte 4 and Svelte 5 (legacy mode).
  import { setContext } from 'svelte'
  /** @type {import('@envfront/core').Env} */
  export let env
  setContext(Symbol.for('envfront.env'), env)
  let ready = env.isReady
  if (!ready) {
    env.ready.then(() => {
      ready = true
    })
  }
</script>

{#if ready}
  <slot />
{:else}
  <slot name="fallback" />
{/if}
