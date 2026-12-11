import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import envfront from '@envfront/vite'

export default defineConfig({
  plugins: [svelte(), envfront()],
})
