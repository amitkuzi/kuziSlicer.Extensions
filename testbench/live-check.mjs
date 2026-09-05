// Tier 3 (read-only): confirm a real Centauri Carbon is reachable and its
// SDCP services (UDP/WS) are actually responding -- this printer has
// previously gone silent on those ports mid-session while still answering
// ping, so this is the fast, side-effect-free way to check before anything
// that touches its print queue. Never uploads or starts anything.
// Run: node testbench/live-check.mjs <ip>
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import esbuild from 'esbuild'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))

const ip = process.argv[2]
if (!ip) {
  console.error('Usage: node testbench/live-check.mjs <printer-ip>')
  process.exit(1)
}

const result = await esbuild.build({
  entryPoints: [path.join(__dirname, '..', 'plugins', 'elegoo-centauri-carbon', 'src', 'sdcp.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false,
})
const mod = { exports: {} }
new Function('module', 'exports', 'require', result.outputFiles[0].text)(mod, mod.exports, require)
const sdcp = mod.exports

console.log(`Discovering ${ip} ...`)
const { mainboardId, name } = await sdcp.discover(ip, 5000)
console.log(`  found: ${name ?? '(no name)'}  MainboardID: ${mainboardId}`)

console.log('Requesting status ...')
const status = await sdcp.getStatus(ip, mainboardId, 8000)
console.log('  state:', status.state)
console.log('  nozzle:', status.nozzleTemp, '/', status.nozzleTargetTemp)
console.log('  bed:', status.bedTemp, '/', status.bedTargetTemp)
if (status.fileName) console.log('  current file:', status.fileName, `layer ${status.currentLayer}/${status.totalLayer}`)

console.log('\nOK: printer is reachable and SDCP services are responding.')
