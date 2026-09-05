// Each plugin has its own tsconfig.json/package.json (self-contained per
// CLAUDE.md), so the root tsc glob can't compile them all into one rootDir —
// build each independently instead. Pass --watch to run all of them in
// watch mode concurrently.
import { execSync, spawn } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import path from 'node:path'

const watch = process.argv.includes('--watch')
const pluginsDir = path.resolve('plugins')
const dirs = readdirSync(pluginsDir).filter(d => statSync(path.join(pluginsDir, d)).isDirectory())

for (const dir of dirs) {
  const tsconfig = path.join('plugins', dir, 'tsconfig.json')
  if (watch) {
    console.log(`Watching ${dir}...`)
    spawn('npx', ['tsc', '-p', tsconfig, '--watch'], { stdio: 'inherit', shell: true })
  } else {
    console.log(`Building ${dir}...`)
    execSync(`npx tsc -p "${tsconfig}"`, { stdio: 'inherit' })
  }
}
