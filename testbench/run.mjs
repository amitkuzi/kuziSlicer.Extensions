// Test bench for "rapid printer extension" plugins -- validates a plugin
// against mock protocol servers (no real hardware needed). Follows the
// no-test-framework pattern already used by the main app's scripts/test-*.mjs
// (node:assert + esbuild bundling), extended with a small mock-server helper
// per plugin type. Run: node testbench/run.mjs [plugin-name]
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import esbuild from 'esbuild'
import { createRequire } from 'node:module'
import { startMockSdcpServer } from './mocks/mockSdcpServer.mjs'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const pluginsDir = path.resolve(__dirname, '..', 'plugins')

async function bundleAndLoad(entryFile) {
  const result = await esbuild.build({
    entryPoints: [entryFile],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
  })
  const mod = { exports: {} }
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(mod, mod.exports, require)
  return mod.exports
}

const requestedPlugin = process.argv[2]
let ranAny = false

// ---- 1. Manifest validation (every plugin under plugins/, template excluded) ----
async function testManifest(name) {
  const contractMod = await bundleAndLoad(path.join(pluginsDir, name, 'src', 'printer-extension-contract.ts'))
  const indexMod = await bundleAndLoad(path.join(pluginsDir, name, 'src', 'index.ts'))
  const manifest = indexMod.default.manifest
  assert.ok(contractMod.validatePrinterExtensionManifest(manifest), `${name}: manifest must pass validatePrinterExtensionManifest`)
  assert.equal(manifest.name, name, `${name}: manifest.name must match folder name`)
  for (const cap of manifest.capabilities) {
    const methodName = { discover: 'discover', upload: 'uploadFile', print: 'startPrint', pause: 'pausePrint', resume: 'resumePrint', cancel: 'cancelPrint', status: 'getStatus', camera: 'captureSnapshot' }[cap]
    assert.equal(typeof indexMod.default[methodName], 'function', `${name}: capability "${cap}" declared but ${methodName}() is not a function`)
  }
  console.log(`PASS: ${name} manifest + capability wiring`)
}

// ---- 2. Protocol-level tests against elegoo-centauri-carbon's sdcp.ts, using mock servers ----
async function testElegooProtocol() {
  const MAINBOARD_ID = 'mock-mainboard-0001'
  const ports = { discovery: 30001, ws: 30031, upload: 8081, camera: 30032 }
  const mock = startMockSdcpServer({ discoveryPort: ports.discovery, wsPort: ports.ws, uploadPort: ports.upload, mainboardId: MAINBOARD_ID })
  // give servers a tick to bind
  await new Promise((r) => setTimeout(r, 150))

  try {
    const sdcp = await bundleAndLoad(path.join(pluginsDir, 'elegoo-centauri-carbon', 'src', 'sdcp.ts'))

    const discovered = await sdcp.discover('127.0.0.1', 3000, ports.discovery)
    assert.equal(discovered.mainboardId, MAINBOARD_ID, 'discover() must return the mainboard ID from the mock UDP reply')
    console.log('PASS: elegoo-centauri-carbon discover()')

    const remoteName = await sdcp.uploadFile('127.0.0.1', 'G1 X10\nG1 Y10\n', 'testbench.gcode', ports.upload)
    assert.equal(remoteName, 'testbench.gcode')
    console.log('PASS: elegoo-centauri-carbon uploadFile()')

    // GET_FILE_LIST-based existence check -- verifies the file is present,
    // does NOT rewrite the name startPrint should use (that's always bare,
    // per Elegoo's own client -- see sdcp.ts's verifyFileUploaded doc).
    await sdcp.verifyFileUploaded('127.0.0.1', MAINBOARD_ID, 'testbench.gcode', 5000, ports.ws)
    console.log('PASS: elegoo-centauri-carbon verifyFileUploaded()')

    mock.state.nextStartPrintAck = 0
    await sdcp.startPrint('127.0.0.1', MAINBOARD_ID, 'testbench.gcode', 5000, ports.ws)
    console.log('PASS: elegoo-centauri-carbon startPrint() Ack=0 resolves')

    // Regression test for the real root cause found via live validation +
    // Elegoo's own SDK source: startPrint's payload must include
    // Calibration_switch/PrintPlatformType/Tlp_Switch/slot_map (with off/
    // empty defaults) alongside Filename/StartLayer -- a prior "minimal
    // payload" version omitting these was suspected of crashing the
    // printer's SDCP stack outright on repeated live attempts.
    const sentPayload = mock.state.lastStartPrintPayload
    assert.equal(sentPayload.Filename, 'testbench.gcode', 'Filename must be the bare uploaded name, never path-prefixed')
    assert.equal(sentPayload.StartLayer, 0)
    assert.equal(sentPayload.Calibration_switch, 0)
    assert.equal(sentPayload.PrintPlatformType, 0)
    assert.equal(sentPayload.Tlp_Switch, 0)
    assert.deepEqual(sentPayload.slot_map, [])
    console.log('PASS: elegoo-centauri-carbon startPrint() sends the full required payload shape (regression: minimal {Filename,StartLayer}-only payload is suspected of crashing real firmware)')

    mock.state.nextStartPrintAck = 2
    await assert.rejects(
      () => sdcp.startPrint('127.0.0.1', MAINBOARD_ID, 'missing.gcode', 5000, ports.ws),
      /File not found on the printer.*Ack=2/,
      'startPrint() must reject with the decoded Ack=2 reason, not silently succeed'
    )
    console.log('PASS: elegoo-centauri-carbon startPrint() Ack=2 rejects with decoded reason (regression: past bug treated any WS response as success)')
    mock.state.nextStartPrintAck = 0

    const status = await sdcp.getStatus('127.0.0.1', MAINBOARD_ID, 5000, ports.ws)
    assert.equal(status.state, 'printing')
    assert.equal(status.nozzleTemp, 205)
    assert.equal(status.currentLayer, 42)
    assert.equal(status.progressPct, 42)
    console.log('PASS: elegoo-centauri-carbon getStatus() parses status push correctly')

    mock.state.nextControlAck = 0
    await sdcp.pausePrint('127.0.0.1', MAINBOARD_ID, ports.ws)
    await sdcp.resumePrint('127.0.0.1', MAINBOARD_ID, ports.ws)
    await sdcp.cancelPrint('127.0.0.1', MAINBOARD_ID, ports.ws)
    console.log('PASS: elegoo-centauri-carbon pause/resume/cancel Ack=0 resolve')
  } finally {
    await mock.close()
  }
}

if (!requestedPlugin || requestedPlugin === 'elegoo-centauri-carbon') {
  await testManifest('elegoo-centauri-carbon')
  await testElegooProtocol()
  ranAny = true
}

if (!ranAny) {
  console.error(`No tests matched plugin "${requestedPlugin}"`)
  process.exit(1)
}

console.log('\nALL TESTS PASSED')
