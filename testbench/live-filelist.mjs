// Tier 3 (read-only): list files stored on a real Centauri Carbon, to
// confirm what name an uploaded file actually ends up under (used to debug
// the startPrint filename-resolution fix in sdcp.ts's resolveStoredFileName).
// Run: node testbench/live-filelist.mjs <ip> [/local/|/usb/|/]
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import esbuild from 'esbuild'
import { createRequire } from 'node:module'
import WebSocket from 'ws'
import { randomUUID } from 'node:crypto'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const result = await esbuild.build({
  entryPoints: [path.join(__dirname, '..', 'plugins', 'elegoo-centauri-carbon', 'src', 'sdcp.ts')],
  bundle: true, platform: 'node', format: 'cjs', write: false,
})
const mod = { exports: {} }
new Function('module', 'exports', 'require', result.outputFiles[0].text)(mod, mod.exports, require)
const sdcp = mod.exports

const ip = process.argv[2] || '192.168.1.12'
const { mainboardId } = await sdcp.discover(ip, 5000)
console.log('mainboardId:', mainboardId)

function getFileList(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${ip}:3030/websocket`)
    const timeout = setTimeout(() => { ws.terminate(); reject(new Error('timeout')) }, 8000)
    ws.on('open', () => {
      const packet = {
        Id: mainboardId,
        Data: { Cmd: 258, Data: { Url: url }, RequestID: randomUUID().replace(/-/g,'').slice(0,16), MainboardID: mainboardId, TimeStamp: Date.now(), From: 0 },
        Topic: `sdcp/request/${mainboardId}`,
      }
      ws.send(JSON.stringify(packet))
    })
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString())
        if (msg?.Topic?.includes('/response/') && msg?.Data?.Cmd === 258) {
          clearTimeout(timeout); ws.close()
          resolve(msg.Data.Data)
        }
      } catch {}
    })
    ws.on('error', reject)
  })
}

for (const url of ['/local/', '/', '/usb/']) {
  try {
    console.log(`--- ${url} ---`)
    console.log(JSON.stringify(await getFileList(url), null, 2))
  } catch (err) {
    console.log(`  (failed: ${err.message})`)
  }
}
