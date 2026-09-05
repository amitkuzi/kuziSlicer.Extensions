/**
 * Profile Importer — kuziSlicer plugin for validating and normalizing
 * printer/filament profile JSON, per PRD-3d-slicer-unified.md §8
 * (multi-vendor profile library: Anker/Anycubic/BambuLab/Creality/Prusa/
 * RatRig/Voron) and HLD-3d-slicer-P0.md Phase 2 task 2.3.
 *
 * YAML profiles are explicitly not parsed here — no YAML dependency is
 * installed in this repo yet; add one (or reuse the main kuziSlicer app's
 * existing profilesManager conversion) when a YAML source is actually needed.
 */

export type ProfileType = 'printer' | 'filament'

export interface RawProfile {
  id?: unknown
  vendor?: unknown
  type?: unknown
  version?: unknown
  settings?: unknown
}

export interface NormalizedProfile {
  id: string
  vendor: string
  type: ProfileType
  version: string
  settings: Record<string, unknown>
}

export class ProfileImportError extends Error {
  constructor(public readonly errors: string[]) {
    super(`invalid profile: ${errors.join('; ')}`)
    this.name = 'ProfileImportError'
  }
}

export interface PluginManifest {
  id: string
  version: string
  license: string
  permissions: string[]
}

export function validateManifest(m: PluginManifest): string[] {
  const errors: string[] = []
  if (!/^\d+\.\d+\.\d+$/.test(m.version)) errors.push(`version "${m.version}" is not semver (x.y.z)`)
  if (!m.license) errors.push('license is required')
  return errors
}

export const manifest: PluginManifest = {
  id: 'profile-importer',
  version: '0.1.0',
  license: 'Apache-2.0',
  permissions: ['fs:read']
}

function validateRaw(raw: RawProfile): string[] {
  const errors: string[] = []
  if (typeof raw.id !== 'string' || raw.id.length === 0) errors.push('id is required (string)')
  if (typeof raw.vendor !== 'string' || raw.vendor.length === 0) errors.push('vendor is required (string)')
  if (raw.type !== 'printer' && raw.type !== 'filament') errors.push('type must be "printer" or "filament"')
  if (typeof raw.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(raw.version)) {
    errors.push('version is required and must be semver (x.y.z)')
  }
  if (raw.settings !== undefined && (typeof raw.settings !== 'object' || raw.settings === null)) {
    errors.push('settings must be an object when present')
  }
  return errors
}

export function importProfile(raw: unknown): NormalizedProfile {
  if (typeof raw !== 'object' || raw === null) {
    throw new ProfileImportError(['profile must be a JSON object'])
  }
  const errors = validateRaw(raw as RawProfile)
  if (errors.length > 0) throw new ProfileImportError(errors)

  const p = raw as Required<RawProfile>
  return {
    id: p.id as string,
    vendor: p.vendor as string,
    type: p.type as ProfileType,
    version: p.version as string,
    settings: (p.settings as Record<string, unknown>) ?? {}
  }
}

export function importProfileJson(json: string): NormalizedProfile {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch (err) {
    throw new ProfileImportError([`invalid JSON: ${(err as Error).message}`])
  }
  return importProfile(parsed)
}
