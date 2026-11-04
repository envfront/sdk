import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import feenv from '@feenv/vite'

export default defineConfig({
  plugins: [svelte(), feenv()],
})
