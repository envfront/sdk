import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import feenv from '@feenv/vite'

export default defineConfig({
  plugins: [vue(), feenv()],
})
