// Tier 3 (real print): discover -> require idle -> upload -> startPrint ->
// poll status a bounded number of times, then exit. Refuses to proceed if
// the printer isn't idle (so it can never interrupt an existing job) and
// never retries a rejected/timed-out step automatically -- a failure is
// reported and left for a human, since this printer has known intermittent
// unresponsiveness and blind retries are more likely to make that worse.
// Run: node testbench/live-print.mjs <ip> <path-to-gcode-file>
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import esbuild from 'esbuild'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))

const [ip, gcodePath] = process.argv.slice(2)
if (!ip || !gcodePath) {
  console.error('Usage: node testbench/live-print.mjs <printer-ip> <path-to-gcode-file>')
  process.exit(1)
}
if (!fs.existsSync(gcodePath)) {
  console.error(`No such file: ${gcodePath}`)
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

console.log('Checking current status ...')
const preStatus = await sdcp.getStatus(ip, mainboardId, 8000)
console.log('  state:', preStatus.state)
if (preStatus.state !== 'idle') {
  console.error(`Refusing to start a print: printer state is "${preStatus.state}", not "idle". Aborting without sending any print command.`)
  process.exit(1)
}

const gcode = fs.readFileSync(gcodePath, 'utf-8')
const fileName = path.basename(gcodePath)
console.log(`Uploading ${fileName} (${gcode.length} bytes) ...`)
await sdcp.uploadFile(ip, gcode, fileName)

// The printer stores the file under its own path convention, not the bare
// name given to uploadFile -- resolve the real stored name via GET_FILE_LIST
// before startPrint. (Bug found live: this script used to pass the bare
// name straight to startPrint, which got Ack=2/rejected -- or, worse, no
// response at all and the printer's SDCP services going dark shortly after.
// Never repeat that call with an unresolved filename.)
const remoteFileName = await sdcp.resolveStoredFileName(ip, mainboardId, fileName)
console.log(`  uploaded, resolved stored name: ${remoteFileName}`)

console.log('Sending start-print command ...')
// Generous timeout: on this printer's weak hardware, Cmd 128 may involve an
// MD5 re-check of the file before it responds.
await sdcp.startPrint(ip, mainboardId, remoteFileName, 30000)
console.log('  printer acknowledged (Ack=0)')

const POLL_COUNT = 6
const POLL_DELAY_MS = 5000
console.log(`\nPolling status ${POLL_COUNT} times, ${POLL_DELAY_MS / 1000}s apart, then exiting (not an indefinite loop):`)
for (let i = 1; i <= POLL_COUNT; i++) {
  await new Promise((r) => setTimeout(r, POLL_DELAY_MS))
  try {
    const status = await sdcp.getStatus(ip, mainboardId, 8000)
    console.log(
      `  [${i}/${POLL_COUNT}] state=${status.state} file=${status.fileName ?? '-'} layer=${status.currentLayer ?? '-'}/${status.totalLayer ?? '-'} progress=${status.progressPct ?? '-'}% nozzle=${status.nozzleTemp?.toFixed(1)}/${status.nozzleTargetTemp} bed=${status.bedTemp?.toFixed(1)}/${status.bedTargetTemp}`
    )
  } catch (err) {
    console.log(`  [${i}/${POLL_COUNT}] status query failed: ${err.message}`)
  }
}

console.log('\nDone polling. Print left running on the printer -- check it directly (or via getStatus/camera) for final confirmation; this script does not wait for completion.')
