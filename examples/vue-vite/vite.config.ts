import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import envfront from '@envfront/vite'

export default defineConfig({
  plugins: [vue(), envfront()],
})
