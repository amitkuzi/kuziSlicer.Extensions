/**
 * Elegoo Centauri Carbon LAN print client -- Smart Device Control Protocol
 * (SDCP) v3. Ported from the app's original inline client
 * (src/main/clients/elegooPrinterClient.ts) into this plugin, and extended
 * with status/pause/resume/cancel per the community-documented API
 * (github.com/OpenCentauri/OpenCentauri, docs/software/api.md -- written by
 * remmylee on the Elegoo Discord against real firmware behavior, more
 * authoritative here than the SDCP v3.0.0 spec's own wording).
 *
 * OpenCentauri is a set of *add-on* tools (SSH/shell access, firmware
 * flashing, wifi config) layered on top of the stock firmware -- it does not
 * replace SDCP, so stock and OpenCentauri-modded units speak identically
 * over these four channels:
 *  - UDP 3000: discovery probe "M99999" -> JSON with MainboardID.
 *  - WebSocket ws://<ip>:3030/websocket: JSON command envelopes.
 *  - HTTP :80 POST /uploadFile/upload: chunked multipart file transfer.
 *  - HTTP :3031 GET /video: MJPEG camera stream.
 *
 * Ports are constructor-overridable so the testbench can point this client
 * at local mock servers instead of real hardware/network ports.
 */
import * as dgram from 'dgram'
import WebSocket from 'ws'
import axios from 'axios'
import FormData from 'form-data'
import * as crypto from 'crypto'
import { randomUUID } from 'crypto'
import type { PrinterStatusInfo } from './printer-extension-contract'

export interface SdcpPorts {
  discovery: number
  ws: number
  upload: number
  camera: number
}

export const DEFAULT_PORTS: SdcpPorts = { discovery: 3000, ws: 3030, upload: 80, camera: 3031 }

const CHUNK_SIZE = 1024 * 1024 // 1 MiB

// Cmd codes, per docs/software/api.md.
const CMD_STATUS_REFRESH = 0
const CMD_START_PRINT = 128
const CMD_PAUSE_PRINT = 129
const CMD_STOP_PRINT = 130
const CMD_CONTINUE_PRINT = 131
const CMD_GET_FILE_LIST = 258

// SDCP_PRINT_CTRL_ACK_* codes for the Cmd 128 response.
const PRINT_ACK_MESSAGES: Record<number, string> = {
  0: 'OK',
  1: 'Printer is busy',
  2: 'File not found on the printer',
  3: 'File MD5 checksum failed',
  4: 'File I/O error on the printer',
  5: 'Invalid resolution',
  6: 'Unknown file format',
  7: 'Unknown model',
}

export interface DiscoveryResult {
  mainboardId: string
  name?: string
}

/** Unicast the SDCP probe directly at a known IP (skips broadcast). */
export function discover(ip: string, timeoutMs = 5000, port = DEFAULT_PORTS.discovery): Promise<DiscoveryResult> {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4')
    const timeout = setTimeout(() => {
      socket.close()
      reject(new Error(`No SDCP discovery response from ${ip}:${port} after ${timeoutMs}ms`))
    }, timeoutMs)

    socket.on('message', (msg) => {
      try {
        const obj = JSON.parse(msg.toString('utf-8'))
        const mainboardId: string | undefined = obj?.Data?.MainboardID || obj?.MainboardID
        if (mainboardId) {
          clearTimeout(timeout)
          socket.close()
          resolve({ mainboardId, name: obj?.Data?.Name || obj?.Data?.MachineName })
        }
      } catch {
        // ignore malformed/unrelated UDP traffic
      }
    })

    socket.on('error', (err) => {
      clearTimeout(timeout)
      socket.close()
      reject(err)
    })

    socket.send('M99999', port, ip)
  })
}

/** Upload a G-code file via chunked multipart POST. Returns the remote filename. */
export async function uploadFile(
  ip: string,
  gcode: string,
  fileName: string,
  port = DEFAULT_PORTS.upload
): Promise<string> {
  const buffer = Buffer.from(gcode, 'utf-8')
  const md5 = crypto.createHash('md5').update(buffer).digest('hex')
  const uploadId = randomUUID().replace(/-/g, '')
  const total = buffer.length
  const url = `http://${ip}:${port}/uploadFile/upload`

  for (let offset = 0; offset < total; offset += CHUNK_SIZE) {
    const chunk = buffer.subarray(offset, Math.min(offset + CHUNK_SIZE, total))
    const form = new FormData()
    form.append('Check', '1')
    form.append('S-File-MD5', md5)
    form.append('Offset', String(offset))
    form.append('Uuid', uploadId)
    form.append('TotalSize', String(total))
    form.append('File', chunk, { filename: fileName, contentType: 'application/octet-stream' })

    const resp = await axios.post(url, form, {
      headers: form.getHeaders(),
      timeout: 30000,
      maxContentLength: Infinity,
      maxBodyLength: Infinity,
    })
    if (resp.data?.code !== '000000') {
      throw new Error(`Upload chunk at offset ${offset} rejected: ${JSON.stringify(resp.data)}`)
    }
  }

  return fileName
}

function buildEnvelope(mainboardId: string, cmd: number, data: Record<string, unknown>) {
  return {
    Id: mainboardId,
    Data: {
      Cmd: cmd,
      Data: data,
      RequestID: randomUUID().replace(/-/g, '').slice(0, 16),
      MainboardID: mainboardId,
      TimeStamp: Date.now(),
      From: 0,
    },
    Topic: `sdcp/request/${mainboardId}`,
  }
}

/**
 * Send a command and wait for its `sdcp/response/...` envelope. Resolves the
 * response's `Data.Data` payload. A single short-lived WebSocket connection
 * per call -- simple and matches the original client; fine for the
 * request-per-action cadence this plugin uses (no long-lived status stream).
 */
function sendCommand(
  ip: string,
  mainboardId: string,
  cmd: number,
  data: Record<string, unknown>,
  timeoutMs: number,
  wsPort: number
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${ip}:${wsPort}/websocket`)

    const timeout = setTimeout(() => {
      ws.terminate()
      reject(new Error(`Timed out waiting for a response to Cmd ${cmd}`))
    }, timeoutMs)

    ws.on('open', () => {
      ws.send(JSON.stringify(buildEnvelope(mainboardId, cmd, data)))
    })

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString())
        if (typeof msg?.Topic === 'string' && msg.Topic.includes('/response/') && msg?.Data?.Cmd === cmd) {
          clearTimeout(timeout)
          ws.close()
          resolve(msg.Data.Data ?? {})
        }
        // Status pushes (Topic .../status/...) may arrive interleaved; a
        // plain command call ignores them, getStatus() below listens for
        // them explicitly instead.
      } catch {
        // ignore unparseable frames
      }
    })

    ws.on('error', (err) => {
      clearTimeout(timeout)
      reject(err)
    })
  })
}

interface FileListEntry {
  name: string
  type: number
  FileSize: number
}

/**
 * Cmd 258 (get file list). `dirUrl` follows the printer's own path
 * convention ("/local/" onboard storage, "/usb/" for USB storage).
 */
export async function getFileList(
  ip: string,
  mainboardId: string,
  dirUrl = '/local/',
  timeoutMs = 8000,
  wsPort = DEFAULT_PORTS.ws
): Promise<FileListEntry[]> {
  const responseData = await sendCommand(ip, mainboardId, CMD_GET_FILE_LIST, { Url: dirUrl }, timeoutMs, wsPort)
  return (responseData?.FileList as FileListEntry[]) ?? []
}

/**
 * Confirm a just-uploaded file actually landed, via GET_FILE_LIST, before
 * trusting startPrint with it. NOTE: the file list itself shows entries
 * prefixed with the storage path (e.g. "/local//<fileName>") -- that is
 * purely how the firmware *displays* a stored file, and is NOT what
 * startPrint's `Filename` field should contain. Elegoo's own client
 * (elegoo-link SDK, used by ElegooSlicer) always sends the bare fileName to
 * Cmd 128, regardless of what GET_FILE_LIST shows -- confirmed against real
 * hardware. Do not "fix" startPrint by passing this function's resolved
 * name into it.
 */
export async function verifyFileUploaded(
  ip: string,
  mainboardId: string,
  fileName: string,
  timeoutMs = 8000,
  wsPort = DEFAULT_PORTS.ws
): Promise<void> {
  // The printer's file-list backend doesn't always register a just-uploaded
  // file instantly -- observed live: a lookup immediately after a successful
  // upload can miss it, while the exact same file is present a couple of
  // seconds later. Safe to retry (read-only query, unlike startPrint).
  const RETRIES = 5
  const RETRY_DELAY_MS = 2000
  for (let attempt = 1; attempt <= RETRIES; attempt++) {
    const entries = await getFileList(ip, mainboardId, '/local/', timeoutMs, wsPort)
    const found = entries.some((e) => e.name === fileName || e.name.endsWith('/' + fileName))
    if (found) return
    if (attempt < RETRIES) await new Promise((r) => setTimeout(r, RETRY_DELAY_MS))
  }
  throw new Error(`Uploaded file "${fileName}" not found in the printer's own file list after upload (waited ${(RETRIES - 1) * RETRY_DELAY_MS}ms)`)
}

export interface StartPrintOptions {
  autoBedLeveling?: boolean
  /** 0 = textured high-temp plate, 1 = smooth low-temp plate. */
  heatedBedType?: 0 | 1
  enableTimeLapse?: boolean
}

/**
 * Cmd 128 (start print). Payload verified against Elegoo's own C++ SDK
 * (github.com/ELEGOO-3D/elegoo-link, elegoo_fdm_cc_message_adapter.cpp,
 * used by ElegooSlicer itself -- confirmed working live against this same
 * printer). `Filename` is the bare name given to uploadFile, never a
 * path-prefixed one.
 *
 * A prior version of this function sent only `{Filename, StartLayer}`,
 * reasoning that pycentauri's extra fields were unrecognized cruft causing
 * an Ack=2 rejection on older firmware -- that theory was wrong.
 * `Calibration_switch`/`PrintPlatformType`/`Tlp_Switch`/`slot_map` are
 * fields the real client always sends (with these off/empty defaults when
 * not configured), not optional. Omitting them didn't just risk a clean
 * Ack=2 -- live testing reproduced the printer's whole SDCP network stack
 * going unresponsive (crashing, not merely busy) shortly after sending Cmd
 * 128 without them, 5 times in a row regardless of Filename correctness.
 * Never go back to the minimal-payload shape.
 */
export async function startPrint(
  ip: string,
  mainboardId: string,
  remoteFileName: string,
  timeoutMs = 15000,
  wsPort = DEFAULT_PORTS.ws,
  options: StartPrintOptions = {}
): Promise<void> {
  const responseData = await sendCommand(
    ip,
    mainboardId,
    CMD_START_PRINT,
    {
      Filename: remoteFileName,
      StartLayer: 0,
      Calibration_switch: options.autoBedLeveling ? 1 : 0,
      PrintPlatformType: options.heatedBedType ?? 0,
      Tlp_Switch: options.enableTimeLapse ? 1 : 0,
      slot_map: [],
    },
    timeoutMs,
    wsPort
  )
  const ack = responseData?.Ack as number | undefined
  if (ack !== 0) {
    const reason = (ack !== undefined && PRINT_ACK_MESSAGES[ack]) || `unknown Ack code ${ack}`
    throw new Error(`Printer rejected the print command: ${reason} (Ack=${ack})`)
  }
}

async function sendSimpleControl(ip: string, mainboardId: string, cmd: number, wsPort: number, timeoutMs: number): Promise<void> {
  const responseData = await sendCommand(ip, mainboardId, cmd, {}, timeoutMs, wsPort)
  const ack = responseData?.Ack as number | undefined
  if (ack !== 0) {
    throw new Error(`Printer rejected command ${cmd}: Ack=${ack}`)
  }
}

export const pausePrint = (ip: string, mainboardId: string, wsPort = DEFAULT_PORTS.ws, timeoutMs = 10000) =>
  sendSimpleControl(ip, mainboardId, CMD_PAUSE_PRINT, wsPort, timeoutMs)

export const resumePrint = (ip: string, mainboardId: string, wsPort = DEFAULT_PORTS.ws, timeoutMs = 10000) =>
  sendSimpleControl(ip, mainboardId, CMD_CONTINUE_PRINT, wsPort, timeoutMs)

export const cancelPrint = (ip: string, mainboardId: string, wsPort = DEFAULT_PORTS.ws, timeoutMs = 10000) =>
  sendSimpleControl(ip, mainboardId, CMD_STOP_PRINT, wsPort, timeoutMs)

/**
 * Cmd 0 (status refresh). The ack response itself carries no status fields
 * -- actual status arrives as a separate `sdcp/status/{id}` push, which the
 * printer sends "upon receiving the status refresh command" per the spec.
 * So: send Cmd 0, then wait (within the same timeout window) for either the
 * ack or a status push, whichever carries usable `Status` data.
 */
export function getStatus(ip: string, mainboardId: string, timeoutMs = 8000, wsPort = DEFAULT_PORTS.ws): Promise<PrinterStatusInfo> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${ip}:${wsPort}/websocket`)

    const timeout = setTimeout(() => {
      ws.terminate()
      reject(new Error('Timed out waiting for a status push'))
    }, timeoutMs)

    ws.on('open', () => {
      ws.send(JSON.stringify(buildEnvelope(mainboardId, CMD_STATUS_REFRESH, {})))
    })

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString())
        const status = msg?.Status
        if (typeof msg?.Topic === 'string' && msg.Topic.includes('/status/') && status) {
          clearTimeout(timeout)
          ws.close()
          resolve(parseStatus(status))
        }
      } catch {
        // ignore unparseable frames
      }
    })

    ws.on('error', (err) => {
      clearTimeout(timeout)
      reject(err)
    })
  })
}

function parseStatus(status: Record<string, unknown>): PrinterStatusInfo {
  const printInfo = (status.PrintInfo ?? {}) as Record<string, unknown>
  const printStatus = printInfo.Status as number | undefined
  const errorNumber = printInfo.ErrorNumber as number | undefined

  let state: PrinterStatusInfo['state'] = 'unknown'
  if (errorNumber && errorNumber !== 0) state = 'error'
  else if (printStatus === undefined) state = 'idle'
  else if (printStatus === 5 || printStatus === 6) state = 'paused'
  else if (printStatus === 0 || printStatus === 9) state = 'idle'
  else state = 'printing'

  const totalLayer = printInfo.TotalLayer as number | undefined
  const currentLayer = printInfo.CurrentLayer as number | undefined

  return {
    state,
    nozzleTemp: status.TempOfNozzle as number | undefined,
    nozzleTargetTemp: status.TempTargetNozzle as number | undefined,
    bedTemp: status.TempOfHotbed as number | undefined,
    bedTargetTemp: status.TempTargetHotbed as number | undefined,
    currentLayer,
    totalLayer,
    progressPct: totalLayer ? Math.round(((currentLayer ?? 0) / totalLayer) * 100) : undefined,
    fileName: printInfo.Filename as string | undefined,
    errorMessage: errorNumber && errorNumber !== 0 ? `Print error code ${errorNumber}` : undefined,
  }
}

/** Capture one JPEG frame from the onboard camera's MJPEG stream. */
export async function captureSnapshot(ip: string, timeoutMs = 10000, port = DEFAULT_PORTS.camera): Promise<Buffer> {
  const url = `http://${ip}:${port}/video`
  const response = await axios.get(url, { responseType: 'stream', timeout: timeoutMs })

  return new Promise((resolve, reject) => {
    const SOI = Buffer.from([0xff, 0xd8])
    const EOI = Buffer.from([0xff, 0xd9])
    let buf = Buffer.alloc(0)
    let start = -1
    const maxBytes = 8 * 1024 * 1024
    const timeout = setTimeout(() => {
      response.data.destroy()
      reject(new Error('Timed out waiting for a full JPEG frame from the camera'))
    }, timeoutMs)

    response.data.on('data', (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk])
      if (start === -1) start = buf.indexOf(SOI)
      if (start !== -1) {
        const end = buf.indexOf(EOI, start + 2)
        if (end !== -1) {
          clearTimeout(timeout)
          response.data.destroy()
          resolve(buf.subarray(start, end + 2))
        }
      }
      if (buf.length > maxBytes) {
        clearTimeout(timeout)
        response.data.destroy()
        reject(new Error('Camera frame exceeded size cap without completing'))
      }
    })
    response.data.on('error', (err: Error) => {
      clearTimeout(timeout)
      reject(err)
    })
  })
}
