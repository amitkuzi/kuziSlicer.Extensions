/**
 * Arcane Engine — kuziSlicer slicing plugin (perimeters, infill, G-code).
 *
 * GPL-3.0-or-later (see ../LICENSE). Runs isolated from the rest of
 * kuziSlicer per HLD-3d-slicer-P0.md §1.1 — only this plugin directory
 * carries the GPL obligation.
 *
 * Perimeters use Arachne's core idea — variable-width beading — rather than
 * a literal port of PrusaSlicer's skeletal-trapezoidation implementation
 * (that's a multi-thousand-line C++ subsystem over a Voronoi diagram, out
 * of scope to transliterate here). Where a wall is too thin to fit another
 * full-width loop, instead of leaving a gap (0 loops) or over-extruding two
 * colliding loops, this emits a single centerline "bead" whose width tracks
 * the locally measured wall thickness — same failure mode Arachne targets,
 * simpler geometry engine underneath (ray-cast thickness probing instead of
 * a Voronoi skeleton).
 */

export type Vec3 = [number, number, number]
export type Vec2 = [number, number]
export type Triangle = [Vec3, Vec3, Vec3]
export type Polygon = Vec2[]
export type Segment = [Vec2, Vec2]

export interface SliceSettings {
  layerHeightMm: number
  perimeterCount: number
  infillDensity: number // 0..1, 0 = no infill
  nozzleDiameterMm: number
  extrusionMultiplier?: number // default 1
  minBeadWidthFactor?: number // fraction of nozzleDiameterMm below which a thin wall is skipped, default 0.25
}

// A single closed perimeter loop with a per-point extrusion width — full-width
// loops carry a constant width; a thin-wall loop carries a varying one.
export interface Bead {
  points: Vec2[]
  widths: number[]
}

export interface Layer {
  z: number
  perimeters: Bead[]
  infill: Segment[]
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
  id: 'arcane-engine',
  version: '0.1.0',
  license: 'GPL-3.0-or-later',
  permissions: []
}

const EPS = 1e-6

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function intersectEdgeAtZ(a: Vec3, b: Vec3, z: number): Vec2 | null {
  const [ax, ay, az] = a
  const [bx, by, bz] = b
  if ((az < z && bz < z) || (az > z && bz > z)) return null
  if (Math.abs(az - bz) < EPS) return null // coplanar edge; the other two edges carry the crossing
  const t = (z - az) / (bz - az)
  if (t < 0 || t > 1) return null
  return [lerp(ax, bx, t), lerp(ay, by, t)]
}

function sliceTriangleAtZ(tri: Triangle, z: number): Segment | null {
  const pts: Vec2[] = []
  const edges: Array<[Vec3, Vec3]> = [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]]
  for (const [a, b] of edges) {
    const p = intersectEdgeAtZ(a, b, z)
    if (p) pts.push(p)
  }
  if (pts.length < 2) return null
  return [pts[0], pts[1]]
}

// ponytail: O(n^2) endpoint matching to chain segments into closed loops.
// Fine at the segment counts a single layer produces for typical parts;
// swap in a spatial hash / union-find if profiling shows this is hot.
function chainSegmentsIntoPolygons(segments: Segment[]): Polygon[] {
  const remaining = segments.map(s => [s[0], s[1]] as Segment)
  const polygons: Polygon[] = []
  const closeEnough = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-3

  while (remaining.length > 0) {
    const start = remaining.shift() as Segment
    const loop: Vec2[] = [start[0], start[1]]

    let extended = true
    while (extended) {
      extended = false
      const tail = loop[loop.length - 1]
      for (let i = 0; i < remaining.length; i++) {
        const [a, b] = remaining[i]
        if (closeEnough(tail, a)) {
          loop.push(b)
          remaining.splice(i, 1)
          extended = true
          break
        }
        if (closeEnough(tail, b)) {
          loop.push(a)
          remaining.splice(i, 1)
          extended = true
          break
        }
      }
    }
    // the loop closes back onto its own start point; drop the duplicate so
    // no zero-length closing edge corrupts the bisector/thickness math at
    // the seam (Polygon already implies an edge from the last point back
    // to the first).
    if (loop.length >= 2 && closeEnough(loop[loop.length - 1], loop[0])) loop.pop()
    if (loop.length >= 3) polygons.push(loop)
  }
  return polygons
}

function normalize(v: Vec2): Vec2 {
  const len = Math.hypot(v[0], v[1]) || 1
  return [v[0] / len, v[1] / len]
}

// Inward bisector direction at each vertex — shared by offsetting and by
// thickness ray-casting so both agree on "which way is inward". Always
// unit length: thickness ray-casting depends on that to read `t` as a real
// distance, so any corner-miter scaling must live in offsetPolygon instead,
// not here.
function vertexInwardDirs(poly: Polygon): Vec2[] {
  const n = poly.length
  return poly.map((p, i) => {
    const prev = poly[(i - 1 + n) % n]
    const next = poly[(i + 1) % n]
    const e1 = normalize([p[0] - prev[0], p[1] - prev[1]])
    const e2 = normalize([next[0] - p[0], next[1] - p[1]])
    const n1: Vec2 = [-e1[1], e1[0]]
    const n2: Vec2 = [-e2[1], e2[0]]
    return normalize([n1[0] + n2[0], n1[1] + n2[1]])
  })
}

// ponytail: miter join only (no bevel/round corner limit beyond the
// clamp below), not a true polygon inset (Clipper / straight-skeleton) —
// still breaks down on sharp concave corners. Upgrade to a real offsetting
// library if perimeter quality on concave parts matters.
//
// Moving every vertex by exactly `distance` along its unit inward bisector
// under-shoots at any corner: a 90° corner needs distance/cos(45°) along
// the bisector to reach the point where the two offset EDGES actually
// intersect, not `distance` itself. Skipping this scaling leaves the
// corner vertex short of its neighbors, punching a tiny non-convex notch
// into every corner of every offset loop — which then reads as a false
// "thin wall" to the thickness probe above. `cosHalf` is the cosine of the
// half-angle between the bisector and either adjacent edge normal; the
// miter length is distance / cosHalf, clamped to guard against a near-180°
// reflex corner blowing the offset up to a spike.
function offsetPolygon(poly: Polygon, dirs: Vec2[], distance: number): Polygon {
  const n = poly.length
  return poly.map((p, i) => {
    const prev = poly[(i - 1 + n) % n]
    const e1 = normalize([p[0] - prev[0], p[1] - prev[1]])
    const n1: Vec2 = [-e1[1], e1[0]]
    const cosHalf = Math.abs(dirs[i][0] * n1[0] + dirs[i][1] * n1[1])
    const miterScale = 1 / Math.max(cosHalf, 0.25) // clamp: cap miter length at 4x distance
    return [p[0] + dirs[i][0] * distance * miterScale, p[1] + dirs[i][1] * distance * miterScale] as Vec2
  })
}

function raySegmentIntersection(o: Vec2, d: Vec2, a: Vec2, b: Vec2): number | null {
  const e: Vec2 = [b[0] - a[0], b[1] - a[1]]
  const denom = d[0] * e[1] - d[1] * e[0]
  if (Math.abs(denom) < 1e-12) return null
  const diff: Vec2 = [a[0] - o[0], a[1] - o[1]]
  const t = (diff[0] * e[1] - diff[1] * e[0]) / denom
  const s = (diff[0] * d[1] - diff[1] * d[0]) / denom
  if (t <= EPS || s < 0 || s > 1) return null
  return t
}

// Distance from `origin` (a vertex of `poly`, index `originIndex`) to the
// nearest opposite boundary along `dir` — a ray-cast local-thickness probe.
// Edges touching the origin vertex itself are skipped since they always
// intersect at t≈0.
function castThickness(poly: Polygon, originIndex: number, origin: Vec2, dir: Vec2): number {
  const n = poly.length
  let closest = Infinity
  for (let i = 0; i < n; i++) {
    if (i === originIndex || i === (originIndex - 1 + n) % n) continue
    const t = raySegmentIntersection(origin, dir, poly[i], poly[(i + 1) % n])
    if (t !== null && t < closest) closest = t
  }
  return closest
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

// ponytail: thickness is only probed AT polygon vertices — a coarse mesh
// (e.g. a box's 4-corner cross-section) can have long straight edges with
// no vertex in the middle, so a thin wall between two far-apart corners
// goes completely unsampled. Resample edges longer than maxLen before
// beading so every wall gets at least one interior sample point. O(n)
// extra points -> thickness probing is O(n^2) per iteration; swap in a
// spatial-hash / BVH edge lookup if this gets hot on dense meshes.
function subdividePolygon(poly: Polygon, maxLen: number): Polygon {
  const n = poly.length
  const result: Vec2[] = []
  for (let i = 0; i < n; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % n]
    result.push(a)
    const segments = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / maxLen)
    for (let s = 1; s < segments; s++) {
      const t = s / segments
      result.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t)])
    }
  }
  return result
}

// Places perimeter loops inward at nozzle width. Before placing each loop,
// probes local wall thickness (ray-cast to the opposite boundary): placing
// a full loop AND still leaving room to offset inward again next iteration
// needs 2x nozzle width of material. Below that but above the min bead
// width, the wall is too thin for another full loop without colliding with
// the opposite side — emit one variable-width bead in the remaining gap and
// stop, instead of letting the next full loop self-intersect.
function buildBeadsForOutline(outline: Polygon, settings: SliceSettings): Bead[] {
  const minWidth = settings.nozzleDiameterMm * (settings.minBeadWidthFactor ?? 0.25)
  const beads: Bead[] = []
  let current = subdividePolygon(outline, settings.nozzleDiameterMm)

  for (let i = 0; i < settings.perimeterCount; i++) {
    const dirs = vertexInwardDirs(current)
    const thickness = current.map((p, idx) => castThickness(current, idx, p, dirs[idx]))
    const minThickness = Math.min(...thickness)

    if (minThickness >= 2 * settings.nozzleDiameterMm) {
      beads.push({ points: current, widths: current.map(() => settings.nozzleDiameterMm) })
      current = offsetPolygon(current, dirs, settings.nozzleDiameterMm)
      continue
    }

    if (minThickness >= minWidth) {
      // ponytail: bead is centered using half of its own (possibly
      // clamped) width, not half the true remaining gap — a simple
      // approximation, not a precise medial-axis center.
      const widths = thickness.map(t => clamp(t, minWidth, settings.nozzleDiameterMm))
      const points = current.map((p, idx) => [
        p[0] + dirs[idx][0] * (widths[idx] / 2),
        p[1] + dirs[idx][1] * (widths[idx] / 2)
      ] as Vec2)
      beads.push({ points, widths })
    }
    break
  }
  return beads
}

function polygonBounds(poly: Polygon) {
  let minY = Infinity, maxY = -Infinity
  for (const [, y] of poly) {
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return { minY, maxY }
}

// Standard scanline polygon fill: intersect a horizontal line with every
// edge, sort the crossings, pair them up even-odd to get "inside" spans.
function scanlineSpans(poly: Polygon, y: number): number[] {
  const xs: number[] = []
  const n = poly.length
  for (let i = 0; i < n; i++) {
    const [x1, y1] = poly[i]
    const [x2, y2] = poly[(i + 1) % n]
    if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
      xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1))
    }
  }
  return xs.sort((a, b) => a - b)
}

function buildInfill(outlines: Polygon[], settings: SliceSettings): Segment[] {
  if (settings.infillDensity <= 0) return []
  const spacing = settings.nozzleDiameterMm / settings.infillDensity
  const segments: Segment[] = []
  for (const outline of outlines) {
    const { minY, maxY } = polygonBounds(outline)
    for (let y = minY + spacing / 2; y < maxY; y += spacing) {
      const xs = scanlineSpans(outline, y)
      for (let i = 0; i + 1 < xs.length; i += 2) {
        segments.push([[xs[i], y], [xs[i + 1], y]])
      }
    }
  }
  return segments
}

export function sliceMesh(triangles: Triangle[], settings: SliceSettings): Layer[] {
  let minZ = Infinity, maxZ = -Infinity
  for (const tri of triangles) {
    for (const [, , z] of tri) {
      if (z < minZ) minZ = z
      if (z > maxZ) maxZ = z
    }
  }
  const layers: Layer[] = []
  for (let z = minZ + settings.layerHeightMm / 2; z < maxZ; z += settings.layerHeightMm) {
    const segments: Segment[] = []
    for (const tri of triangles) {
      const seg = sliceTriangleAtZ(tri, z)
      if (seg) segments.push(seg)
    }
    const outlines = chainSegmentsIntoPolygons(segments)
    layers.push({
      z,
      perimeters: outlines.flatMap(outline => buildBeadsForOutline(outline, settings)),
      infill: buildInfill(outlines, settings)
    })
  }
  return layers
}

function segmentLength(seg: Segment): number {
  return Math.hypot(seg[1][0] - seg[0][0], seg[1][1] - seg[0][1])
}

function filamentCrossSectionMm2(): number {
  return Math.PI * (1.75 / 2) ** 2
}

// ponytail: no pressure-advance modeling; extrusion width does vary now
// (per-bead, following local wall thickness) but flow within a single
// infill segment is still constant-width.
export function generateGcode(layers: Layer[], settings: SliceSettings): string {
  const mult = settings.extrusionMultiplier ?? 1
  const lines: string[] = ['; generated by kuziSlicer arcane-engine (variable-width thin-wall beading)', 'G21', 'G90', 'M83']
  let e = 0

  const flowPerMm = (width: number) => (width * settings.layerHeightMm * mult) / filamentCrossSectionMm2()

  const emitPath = (points: Vec2[], widths: number[]) => {
    if (points.length === 0) return
    lines.push(`G0 X${points[0][0].toFixed(3)} Y${points[0][1].toFixed(3)}`)
    for (let i = 1; i < points.length; i++) {
      const width = (widths[i - 1] + widths[i]) / 2
      e += segmentLength([points[i - 1], points[i]]) * flowPerMm(width)
      lines.push(`G1 X${points[i][0].toFixed(3)} Y${points[i][1].toFixed(3)} E${e.toFixed(5)}`)
    }
  }

  for (const layer of layers) {
    lines.push(`; layer z=${layer.z.toFixed(3)}`, `G1 Z${layer.z.toFixed(3)} F600`)
    for (const bead of layer.perimeters) {
      emitPath([...bead.points, bead.points[0]], [...bead.widths, bead.widths[0]])
    }
    for (const seg of layer.infill) emitPath(seg, [settings.nozzleDiameterMm, settings.nozzleDiameterMm])
  }
  return lines.join('\n') + '\n'
}
