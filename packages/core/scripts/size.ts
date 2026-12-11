// Bundles each @envfront/core entry with all deps, minified, and reports gzip size.
// Exits 1 when an entry exceeds its budget (used by CI).
import { gzipSync } from 'bun'

const ENTRIES: Array<{ name: string; file: string; budget: number }> = [
  { name: '@envfront/core', file: 'index.ts', budget: 14 * 1024 },
  { name: '@envfront/core/light', file: 'light.ts', budget: 8 * 1024 },
]

let over = false
for (const e of ENTRIES) {
  const out = await Bun.build({
    entrypoints: [new URL(`../src/${e.file}`, import.meta.url).pathname],
    target: 'browser',
    format: 'esm',
    minify: true,
  })
  if (!out.success) {
    console.error(out.logs)
    process.exit(1)
  }
  const js = await out.outputs[0]!.text()
  const gz = gzipSync(Buffer.from(js)).byteLength
  const ok = gz <= e.budget
  if (!ok) over = true
  console.log(`${e.name.padEnd(20)} min ${String(js.length).padStart(6)} B  gzip ${String(gz).padStart(6)} B  budget ${e.budget} B  ${ok ? 'OK' : 'OVER by ' + (gz - e.budget) + ' B'}`)
}
if (over) process.exit(1)
