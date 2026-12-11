// Minified + gzipped size of the store adapter alone (svelte and @envfront/core external).
import { gzipSync } from 'bun'

const BUDGET = 1.5 * 1024
const out = await Bun.build({
  entrypoints: [new URL('../src/index.ts', import.meta.url).pathname],
  target: 'browser',
  format: 'esm',
  minify: true,
  external: ['svelte', 'svelte/store', '@envfront/core'],
})
if (!out.success) {
  console.error(out.logs)
  process.exit(1)
}
const js = await out.outputs[0]!.text()
const gz = gzipSync(Buffer.from(js)).byteLength
const ok = gz <= BUDGET
console.log(`@envfront/svelte        min ${String(js.length).padStart(6)} B  gzip ${String(gz).padStart(6)} B  budget ${BUDGET} B  ${ok ? 'OK' : 'OVER by ' + (gz - BUDGET) + ' B'}`)
if (!ok) process.exit(1)
