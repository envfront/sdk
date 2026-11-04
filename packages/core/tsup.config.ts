import { defineConfig } from 'tsup'

export default defineConfig({
  entry: { index: 'src/index.ts', light: 'src/light.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  target: 'es2020',
  treeshake: true,
  minify: false,
  splitting: false,
})
