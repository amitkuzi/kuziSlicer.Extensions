// Tier 3 (read-only): grab one camera frame for visual confirmation.
// Run: node testbench/live-snapshot.mjs <ip> <output-file.jpg>
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import esbuild from 'esbuild'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const result = await esbuild.build({
  entryPoints: [path.join(__dirname, '..', 'plugins', 'elegoo-centauri-carbon', 'src', 'sdcp.ts')],
  bundle: true, platform: 'node', format: 'cjs', write: false,
})
const mod = { exports: {} }
new Function('module', 'exports', 'require', result.outputFiles[0].text)(mod, mod.exports, require)
const sdcp = mod.exports

const ip = process.argv[2]
const out = process.argv[3] || 'snapshot.jpg'
const buf = await sdcp.captureSnapshot(ip, 10000)
fs.writeFileSync(out, buf)
console.log(`Saved ${buf.length} bytes to ${out}`)
