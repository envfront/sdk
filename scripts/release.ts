#!/usr/bin/env bun
// Packs the packages, proves the tarballs work for a stranger, and (only with --publish) sends them to npm.
//   bun scripts/release.ts              build, pack, check, install the tarballs with npm in an empty project, import them
//   bun scripts/release.ts --no-build   the same on the existing dist/
//   bun scripts/release.ts --publish    the same, then `npm publish` every version npm does not have yet
//
// bun packs because it turns "workspace:^" into a real range; `npm pack` ships the word "workspace:" and the package
// cannot be installed. npm publishes the tarball because it signs provenance in GitHub Actions; bun does not.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, normalize } from 'node:path'

// @envfront/core first: the others depend on it
const NAMES = ['core', 'react', 'vue', 'svelte', 'vite', 'node']
const root = join(import.meta.dir, '..')
const args = process.argv.slice(2)
const work = mkdtempSync(join(tmpdir(), 'envfront-release-'))

type Manifest = Record<string, any> & { name: string; version: string }

async function run(cmd: string[], cwd: string, env: Record<string, string> = {}): Promise<string> {
  const p = Bun.spawn(cmd, { cwd, env: { ...process.env, ...env }, stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  if (code !== 0) throw new Error(`${cmd.join(' ')} (exit ${code})\n${out}${err}`)
  return out
}

function exportedFiles(m: Manifest): string[] {
  const found: string[] = []
  const walk = (v: unknown): void => {
    if (typeof v === 'string') found.push(v)
    else if (v && typeof v === 'object') Object.values(v).forEach(walk)
  }
  walk([m.main, m.module, m.types, m.svelte, m.exports])
  return [...new Set(found.map((f) => normalize(f)))].filter((f) => !f.includes('*'))
}

async function pack(name: string, dir: string): Promise<{ file: string; manifest: Manifest }> {
  const dest = join(dir, name)
  mkdirSync(dest, { recursive: true })
  await run(['bun', 'pm', 'pack', '--destination', dest], join(root, 'packages', name))
  const [tgz] = [...new Bun.Glob('*.tgz').scanSync(dest)]
  if (!tgz) throw new Error(`${name}: bun pm pack wrote no tarball`)
  const file = join(dest, tgz)
  const inside = new Set((await run(['tar', '-tzf', file], dest)).trim().split('\n').map((f) => f.replace(/^package\//, '')))
  const text = await run(['tar', '-xOzf', file, 'package/package.json'], dest)
  const manifest = JSON.parse(text) as Manifest
  const problems: string[] = []
  if (text.includes('workspace:')) problems.push('package.json still says "workspace:"')
  if (manifest.version === '0.0.0') problems.push('version is 0.0.0: run `bun run version` first')
  if (!inside.has('LICENSE')) problems.push('no LICENSE')
  for (const f of exportedFiles(manifest)) if (!inside.has(f)) problems.push(`package.json points to ${f}, which is not in the tarball`)
  if (problems.length) throw new Error(`${manifest.name}:\n  ${problems.join('\n  ')}`)
  console.log(`packed ${manifest.name}@${manifest.version} (${inside.size} files)`)
  return { file, manifest }
}

/** What a new user does: npm install in an empty project, then import every entry from ESM and CommonJS. */
async function tryAsStranger(packed: Array<{ file: string; manifest: Manifest }>): Promise<void> {
  const app = join(work, 'app')
  mkdirSync(app)
  const files = Object.fromEntries(packed.map((p) => [p.manifest.name, `file:${p.file}`]))
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'stranger', private: true, dependencies: files }, null, 2))
  await run(['npm', 'install', '--no-audit', '--no-fund', '--ignore-scripts'], app)
  const entries = packed.flatMap(({ manifest: m }) =>
    Object.entries(m.exports ?? { '.': {} })
      // a .svelte file needs the Svelte compiler, plain node cannot import it
      .filter(([, target]) => !JSON.stringify(target).includes('.svelte"'))
      .map(([sub, target]) => ({ id: m.name + sub.slice(1), cjs: JSON.stringify(target).includes('"require"') })),
  )
  const check = (id: string, load: string) => `{ const m = ${load}(${JSON.stringify(id)}); if (!Object.keys(m).length) throw new Error('empty: ${id}') }`
  writeFileSync(join(app, 'esm.mjs'), entries.map((e) => check(e.id, 'await import')).join('\n'))
  writeFileSync(join(app, 'cjs.cjs'), entries.filter((e) => e.cjs).map((e) => check(e.id, 'require')).join('\n'))
  await Promise.all([run(['node', 'esm.mjs'], app), run(['node', 'cjs.cjs'], app)])
  console.log(`installed with npm and imported: ${entries.map((e) => e.id).join(', ')}`)
}

async function publish({ file, manifest }: { file: string; manifest: Manifest }): Promise<void> {
  const id = `${manifest.name}@${manifest.version}`
  const res = await fetch(`https://registry.npmjs.org/${manifest.name.replace('/', '%2f')}`)
  if (res.ok && ((await res.json()) as { versions?: object }).versions?.hasOwnProperty(manifest.version)) {
    console.log(`already on npm: ${id}`)
    return
  }
  if (!res.ok && res.status !== 404) throw new Error(`npm registry answered ${res.status} for ${manifest.name}`)
  const cmd = ['npm', 'publish', file, '--access', 'public', ...(process.env.GITHUB_ACTIONS ? ['--provenance'] : [])]
  // inherits the terminal: npm may ask for a one-time password
  const p = Bun.spawn(cmd, { cwd: work, stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' })
  if ((await p.exited) !== 0) throw new Error(`npm publish failed for ${id}; run again, versions already published are skipped`)
  console.log(`published ${id}`)
}

try {
  if (!args.includes('--no-build')) await run(['bun', 'run', 'build'], root)
  const packed = await Promise.all(NAMES.map((n) => pack(n, work)))
  const core = packed[0]!.manifest.version
  for (const { manifest: m } of packed.slice(1)) {
    const range = m.dependencies?.['@envfront/core'] ?? m.peerDependencies?.['@envfront/core']
    if (!range || !Bun.semver.satisfies(core, range)) throw new Error(`${m.name} wants @envfront/core ${range}, this release has ${core}`)
  }
  await tryAsStranger(packed)
  if (args.includes('--publish')) for (const p of packed) await publish(p)
  else console.log('nothing was published (add --publish)')
} catch (e) {
  console.error(e instanceof Error ? e.message : e)
  process.exitCode = 1
} finally {
  rmSync(work, { recursive: true, force: true })
}
