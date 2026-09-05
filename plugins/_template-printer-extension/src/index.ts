/**
 * Template for a "rapid printer extension" plugin. Copy this whole folder,
 * rename it (and the `name` fields in manifest.json + package.json), then
 * fill in the TODOs below. See ../elegoo-centauri-carbon for a complete
 * reference implementation, and ../../testbench/TESTPLAN.md for how new
 * plugins get validated.
 */
import type {
  PrinterExtensionPlugin,
  PrinterExtensionManifest,
  PrinterConnection,
  PrinterStatusInfo,
  PrintCommandResult,
} from './printer-extension-contract'

const manifest: PrinterExtensionManifest = {
  name: 'template-printer-extension',
  version: '0.1.0',
  title: 'TODO: Printer Display Name',
  vendor: 'TODO: Vendor',
  type: 'rapid-printer-extension',
  protocol: 'TODO: e.g. sdcp-v3, moonraker, octoprint',
  nozzleDiameters: [0.4],
  capabilities: ['discover', 'upload', 'print', 'status'],
  entrypoint: 'dist/index.js',
}

const plugin: PrinterExtensionPlugin = {
  manifest,

  async discover(ip: string, _timeoutMs = 5000) {
    // TODO: probe `ip` for this printer type (UDP broadcast, HTTP identify
    // endpoint, etc). Resolve { found: false } on timeout/mismatch — never
    // throw for "this isn't our printer", only for genuine transport errors.
    void ip
    return { found: false }
  },

  async uploadFile(conn: PrinterConnection, gcode: string, fileName: string) {
    // TODO: transfer `gcode` to the printer's storage, return the filename
    // the printer will recognize in startPrint().
    void conn
    void gcode
    void fileName
    throw new Error('not implemented')
  },

  async startPrint(conn: PrinterConnection, remoteFileName: string): Promise<PrintCommandResult> {
    // TODO: send the print-start command. Check the printer's actual
    // acknowledgement code, don't treat "got a response" as success.
    void conn
    void remoteFileName
    throw new Error('not implemented')
  },

  async getStatus(conn: PrinterConnection, _timeoutMs = 5000): Promise<PrinterStatusInfo> {
    // TODO: query live status (temps, progress, current file).
    void conn
    return { state: 'unknown' }
  },

  // Optional capabilities — implement + add to manifest.capabilities if supported.
  // async pausePrint(conn) { ... },
  // async resumePrint(conn) { ... },
  // async cancelPrint(conn) { ... },
  // async captureSnapshot(conn) { ... },
}

export default plugin
