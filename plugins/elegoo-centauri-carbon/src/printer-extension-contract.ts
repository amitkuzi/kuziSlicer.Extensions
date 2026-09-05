/**
 * "rapid printer extension" plugin contract — copied verbatim into every
 * plugin of this type (no shared package/workspace; each plugin is
 * self-contained and independently buildable). Keep this file identical to
 * the one in sibling plugins unless intentionally bumping the contract
 * version below.
 */

export const PRINTER_EXTENSION_CONTRACT_VERSION = '1.0.0'

export type PrinterExtensionCapability =
  | 'discover'
  | 'upload'
  | 'print'
  | 'pause'
  | 'resume'
  | 'cancel'
  | 'status'
  | 'camera'

export interface PrinterExtensionManifest {
  /** kebab-case unique id, e.g. "elegoo-centauri-carbon". */
  name: string
  /** semver. */
  version: string
  title: string
  vendor: string
  /** Always this literal for plugins of this type. */
  type: 'rapid-printer-extension'
  /** Free-text protocol identifier, e.g. "sdcp-v3". */
  protocol: string
  /** Nozzle diameters (mm) this plugin/printer combo supports. */
  nozzleDiameters: number[]
  capabilities: PrinterExtensionCapability[]
  /** Relative path to the compiled entrypoint, e.g. "dist/index.js". */
  entrypoint: string
}

export function validatePrinterExtensionManifest(m: unknown): m is PrinterExtensionManifest {
  if (!m || typeof m !== 'object') return false
  const o = m as Record<string, unknown>
  if (typeof o.name !== 'string' || !/^[a-z0-9-]+$/.test(o.name)) return false
  if (typeof o.version !== 'string' || !/^\d+\.\d+\.\d+/.test(o.version)) return false
  if (typeof o.title !== 'string' || typeof o.vendor !== 'string') return false
  if (o.type !== 'rapid-printer-extension') return false
  if (typeof o.protocol !== 'string') return false
  if (!Array.isArray(o.nozzleDiameters) || !o.nozzleDiameters.every((n) => typeof n === 'number' && n > 0)) return false
  const validCaps: PrinterExtensionCapability[] = ['discover', 'upload', 'print', 'pause', 'resume', 'cancel', 'status', 'camera']
  if (!Array.isArray(o.capabilities) || !o.capabilities.every((c) => validCaps.includes(c as PrinterExtensionCapability))) return false
  if (typeof o.entrypoint !== 'string') return false
  return true
}

/** LAN connection info — every printer of this plugin type is addressed by IP. */
export interface PrinterConnection {
  ip: string
}

export type PrinterMachineState = 'idle' | 'printing' | 'paused' | 'error' | 'unknown'

export interface PrinterStatusInfo {
  state: PrinterMachineState
  nozzleTemp?: number
  nozzleTargetTemp?: number
  bedTemp?: number
  bedTargetTemp?: number
  currentLayer?: number
  totalLayer?: number
  progressPct?: number
  fileName?: string
  errorMessage?: string
}

export interface PrintCommandResult {
  success: boolean
  message: string
}

/**
 * Every "rapid printer extension" plugin exports a default object matching
 * this shape. Methods for capabilities not declared in the manifest may be
 * omitted (marked optional here); callers must check the manifest's
 * `capabilities` array before invoking them.
 */
export interface PrinterExtensionPlugin {
  manifest: PrinterExtensionManifest

  /** Probe `ip` for this printer type. Resolves found:false on timeout, never rejects on "not this printer". */
  discover(ip: string, timeoutMs?: number): Promise<{ found: boolean; deviceId?: string; name?: string }>

  uploadFile(conn: PrinterConnection, gcode: string, fileName: string): Promise<{ remoteFileName: string }>

  startPrint(conn: PrinterConnection, remoteFileName: string): Promise<PrintCommandResult>

  getStatus(conn: PrinterConnection, timeoutMs?: number): Promise<PrinterStatusInfo>

  pausePrint?(conn: PrinterConnection): Promise<PrintCommandResult>
  resumePrint?(conn: PrinterConnection): Promise<PrintCommandResult>
  cancelPrint?(conn: PrinterConnection): Promise<PrintCommandResult>
  captureSnapshot?(conn: PrinterConnection, timeoutMs?: number): Promise<Buffer>
}
