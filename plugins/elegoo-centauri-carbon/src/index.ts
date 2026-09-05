/**
 * "rapid printer extension" adapter for the Elegoo Centauri Carbon.
 * Thin wrapper over ./sdcp.ts (the wire protocol) onto the
 * PrinterExtensionPlugin contract. Supports stock and OpenCentauri-modded
 * firmware identically -- see sdcp.ts's header comment for why.
 */
import type {
  PrinterExtensionPlugin,
  PrinterExtensionManifest,
  PrinterConnection,
  PrinterStatusInfo,
  PrintCommandResult,
} from './printer-extension-contract'
import * as sdcp from './sdcp'

const manifest: PrinterExtensionManifest = {
  name: 'elegoo-centauri-carbon',
  version: '1.0.0',
  title: 'Elegoo Centauri Carbon',
  vendor: 'Elegoo',
  type: 'rapid-printer-extension',
  protocol: 'sdcp-v3',
  nozzleDiameters: [0.2, 0.4, 0.6, 0.8],
  capabilities: ['discover', 'upload', 'print', 'pause', 'resume', 'cancel', 'status', 'camera'],
  entrypoint: 'dist/index.js',
}

/**
 * Cache MainboardID per IP for the lifetime of the process -- every command
 * envelope needs it, and it never changes for a given printer, so re-running
 * discovery before every single call would be wasted round-trips (and extra
 * unsolicited UDP traffic to a printer that had stability issues before).
 */
const mainboardIdCache = new Map<string, string>()

async function resolveMainboardId(conn: PrinterConnection): Promise<string> {
  const cached = mainboardIdCache.get(conn.ip)
  if (cached) return cached
  const { mainboardId } = await sdcp.discover(conn.ip)
  mainboardIdCache.set(conn.ip, mainboardId)
  return mainboardId
}

const plugin: PrinterExtensionPlugin = {
  manifest,

  async discover(ip: string, timeoutMs = 5000) {
    try {
      const { mainboardId, name } = await sdcp.discover(ip, timeoutMs)
      mainboardIdCache.set(ip, mainboardId)
      return { found: true, deviceId: mainboardId, name }
    } catch {
      return { found: false }
    }
  },

  async uploadFile(conn: PrinterConnection, gcode: string, fileName: string) {
    await sdcp.uploadFile(conn.ip, gcode, fileName)
    // The name to pass to startPrint isn't simply what we uploaded as --
    // the printer prepends its own storage path. Resolve the authoritative
    // stored name from the printer's own file list rather than guess the
    // path convention (see sdcp.ts's resolveStoredFileName doc comment).
    // Falls back to the bare fileName if the lookup itself fails (e.g. a
    // firmware/protocol variant without Cmd 258), so upload still succeeds
    // in that case even if the subsequent startPrint then has to guess.
    const mainboardId = await resolveMainboardId(conn)
    try {
      const remoteFileName = await sdcp.resolveStoredFileName(conn.ip, mainboardId, fileName)
      return { remoteFileName }
    } catch (err) {
      console.warn(`[elegoo-centauri-carbon] could not resolve stored file name via GET_FILE_LIST, falling back to bare filename: ${err instanceof Error ? err.message : String(err)}`)
      return { remoteFileName: fileName }
    }
  },

  async startPrint(conn: PrinterConnection, remoteFileName: string): Promise<PrintCommandResult> {
    try {
      const mainboardId = await resolveMainboardId(conn)
      await sdcp.startPrint(conn.ip, mainboardId, remoteFileName)
      return { success: true, message: `Started printing ${remoteFileName} on ${conn.ip}` }
    } catch (err) {
      return { success: false, message: err instanceof Error ? err.message : String(err) }
    }
  },

  async pausePrint(conn: PrinterConnection): Promise<PrintCommandResult> {
    try {
      const mainboardId = await resolveMainboardId(conn)
      await sdcp.pausePrint(conn.ip, mainboardId)
      return { success: true, message: 'Paused' }
    } catch (err) {
      return { success: false, message: err instanceof Error ? err.message : String(err) }
    }
  },

  async resumePrint(conn: PrinterConnection): Promise<PrintCommandResult> {
    try {
      const mainboardId = await resolveMainboardId(conn)
      await sdcp.resumePrint(conn.ip, mainboardId)
      return { success: true, message: 'Resumed' }
    } catch (err) {
      return { success: false, message: err instanceof Error ? err.message : String(err) }
    }
  },

  async cancelPrint(conn: PrinterConnection): Promise<PrintCommandResult> {
    try {
      const mainboardId = await resolveMainboardId(conn)
      await sdcp.cancelPrint(conn.ip, mainboardId)
      return { success: true, message: 'Cancelled' }
    } catch (err) {
      return { success: false, message: err instanceof Error ? err.message : String(err) }
    }
  },

  async getStatus(conn: PrinterConnection, timeoutMs = 8000): Promise<PrinterStatusInfo> {
    const mainboardId = await resolveMainboardId(conn)
    return sdcp.getStatus(conn.ip, mainboardId, timeoutMs)
  },

  async captureSnapshot(conn: PrinterConnection, timeoutMs = 10000): Promise<Buffer> {
    return sdcp.captureSnapshot(conn.ip, timeoutMs)
  },
}

export default plugin
