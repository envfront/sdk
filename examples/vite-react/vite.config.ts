import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import feenv from '@feenv/vite'

export default defineConfig({
  plugins: [react(), feenv()],
})
