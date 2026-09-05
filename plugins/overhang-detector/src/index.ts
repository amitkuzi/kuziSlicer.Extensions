/**
 * Overhang Detector — kuziSlicer plugin for per-triangle overhang
 * detection, feeding PS-style auto support-spot detection (PRD §4,
 * HLD Phase 1 task 1.3).
 *
 * angleDeg convention: 0 = facet faces straight down (worst-case flat
 * ceiling), 90 = vertical wall (safe, never flagged). A facet is an
 * overhang when angleDeg < settings.thresholdDeg.
 */

export type Vec3 = [number, number, number]
export type Triangle = [Vec3, Vec3, Vec3]

export interface OverhangSettings {
  thresholdDeg: number // default 45
}

export interface OverhangResult {
  triangleIndex: number
  angleDeg: number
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
  id: 'overhang-detector',
  version: '0.1.0',
  license: 'Apache-2.0',
  permissions: []
}

function subtract(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / len, v[1] / len, v[2] / len]
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

export function triangleNormal(tri: Triangle): Vec3 {
  const e1 = subtract(tri[1], tri[0])
  const e2 = subtract(tri[2], tri[0])
  return normalize(cross(e1, e2))
}

export function detectOverhangs(
  triangles: Triangle[],
  settings: OverhangSettings = { thresholdDeg: 45 }
): OverhangResult[] {
  const results: OverhangResult[] = []
  triangles.forEach((tri, triangleIndex) => {
    const normal = triangleNormal(tri)
    if (normal[2] >= 0) return // faces up or sideways — not a downward-facing ceiling
    const angleDeg = (Math.acos(clamp(-normal[2], -1, 1)) * 180) / Math.PI
    if (angleDeg < settings.thresholdDeg) results.push({ triangleIndex, angleDeg })
  })
  return results
}
