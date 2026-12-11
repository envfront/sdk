import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import envfront from '@envfront/vite'

export default defineConfig({
  plugins: [react(), envfront()],
})
