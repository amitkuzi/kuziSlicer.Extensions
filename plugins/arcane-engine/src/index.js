/**
 * Arcane Engine — kuziSlicer slicing plugin (perimeters, infill, G-code).
 *
 * GPL-3.0-or-later (see ../LICENSE). Runs isolated from the rest of
 * kuziSlicer per HLD-3d-slicer-P0.md §1.1 — only this plugin directory
 * carries the GPL obligation.
 *
 * This is a real, working slicer (mesh -> layers -> perimeters -> infill ->
 * G-code) but not Arachne: perimeters are constant-width, not variable-width.
 * Arachne itself is a large algorithm ported from PrusaSlicer; this plugin
 * is the seam where that port lands once §0 (engine licensing) is final.
 */
export function validateManifest(m) {
    const errors = [];
    if (!/^\d+\.\d+\.\d+$/.test(m.version))
        errors.push(`version "${m.version}" is not semver (x.y.z)`);
    if (!m.license)
        errors.push('license is required');
    return errors;
}
export const manifest = {
    id: 'arcane-engine',
    version: '0.1.0',
    license: 'GPL-3.0-or-later',
    permissions: []
};
const EPS = 1e-6;
function lerp(a, b, t) {
    return a + (b - a) * t;
}
function intersectEdgeAtZ(a, b, z) {
    const [ax, ay, az] = a;
    const [bx, by, bz] = b;
    if ((az < z && bz < z) || (az > z && bz > z))
        return null;
    if (Math.abs(az - bz) < EPS)
        return null; // coplanar edge; the other two edges carry the crossing
    const t = (z - az) / (bz - az);
    if (t < 0 || t > 1)
        return null;
    return [lerp(ax, bx, t), lerp(ay, by, t)];
}
function sliceTriangleAtZ(tri, z) {
    const pts = [];
    const edges = [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]];
    for (const [a, b] of edges) {
        const p = intersectEdgeAtZ(a, b, z);
        if (p)
            pts.push(p);
    }
    if (pts.length < 2)
        return null;
    return [pts[0], pts[1]];
}
// ponytail: O(n^2) endpoint matching to chain segments into closed loops.
// Fine at the segment counts a single layer produces for typical parts;
// swap in a spatial hash / union-find if profiling shows this is hot.
function chainSegmentsIntoPolygons(segments) {
    const remaining = segments.map(s => [s[0], s[1]]);
    const polygons = [];
    const closeEnough = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-3;
    while (remaining.length > 0) {
        const start = remaining.shift();
        const loop = [start[0], start[1]];
        let extended = true;
        while (extended) {
            extended = false;
            const tail = loop[loop.length - 1];
            for (let i = 0; i < remaining.length; i++) {
                const [a, b] = remaining[i];
                if (closeEnough(tail, a)) {
                    loop.push(b);
                    remaining.splice(i, 1);
                    extended = true;
                    break;
                }
                if (closeEnough(tail, b)) {
                    loop.push(a);
                    remaining.splice(i, 1);
                    extended = true;
                    break;
                }
            }
        }
        if (loop.length >= 3)
            polygons.push(loop);
    }
    return polygons;
}
// ponytail: naive per-vertex normal-bisector offset, not a true polygon
// inset (Clipper / straight-skeleton). Breaks down on sharp concave
// corners; upgrade to a real offsetting library if perimeter quality on
// concave parts matters.
function offsetPolygon(poly, distance) {
    const n = poly.length;
    return poly.map((p, i) => {
        const prev = poly[(i - 1 + n) % n];
        const next = poly[(i + 1) % n];
        const e1 = normalize([p[0] - prev[0], p[1] - prev[1]]);
        const e2 = normalize([next[0] - p[0], next[1] - p[1]]);
        const n1 = [-e1[1], e1[0]];
        const n2 = [-e2[1], e2[0]];
        const bis = normalize([n1[0] + n2[0], n1[1] + n2[1]]);
        return [p[0] - bis[0] * distance, p[1] - bis[1] * distance];
    });
}
function normalize(v) {
    const len = Math.hypot(v[0], v[1]) || 1;
    return [v[0] / len, v[1] / len];
}
function buildPerimeters(outlines, settings) {
    const result = [];
    for (const outline of outlines) {
        let current = outline;
        for (let i = 0; i < settings.perimeterCount; i++) {
            result.push(current);
            current = offsetPolygon(current, settings.nozzleDiameterMm);
        }
    }
    return result;
}
function polygonBounds(poly) {
    let minY = Infinity, maxY = -Infinity;
    for (const [, y] of poly) {
        if (y < minY)
            minY = y;
        if (y > maxY)
            maxY = y;
    }
    return { minY, maxY };
}
// Standard scanline polygon fill: intersect a horizontal line with every
// edge, sort the crossings, pair them up even-odd to get "inside" spans.
function scanlineSpans(poly, y) {
    const xs = [];
    const n = poly.length;
    for (let i = 0; i < n; i++) {
        const [x1, y1] = poly[i];
        const [x2, y2] = poly[(i + 1) % n];
        if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
            xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
        }
    }
    return xs.sort((a, b) => a - b);
}
function buildInfill(outlines, settings) {
    if (settings.infillDensity <= 0)
        return [];
    const spacing = settings.nozzleDiameterMm / settings.infillDensity;
    const segments = [];
    for (const outline of outlines) {
        const { minY, maxY } = polygonBounds(outline);
        for (let y = minY + spacing / 2; y < maxY; y += spacing) {
            const xs = scanlineSpans(outline, y);
            for (let i = 0; i + 1 < xs.length; i += 2) {
                segments.push([[xs[i], y], [xs[i + 1], y]]);
            }
        }
    }
    return segments;
}
export function sliceMesh(triangles, settings) {
    let minZ = Infinity, maxZ = -Infinity;
    for (const tri of triangles) {
        for (const [, , z] of tri) {
            if (z < minZ)
                minZ = z;
            if (z > maxZ)
                maxZ = z;
        }
    }
    const layers = [];
    for (let z = minZ + settings.layerHeightMm / 2; z < maxZ; z += settings.layerHeightMm) {
        const segments = [];
        for (const tri of triangles) {
            const seg = sliceTriangleAtZ(tri, z);
            if (seg)
                segments.push(seg);
        }
        const outlines = chainSegmentsIntoPolygons(segments);
        layers.push({
            z,
            perimeters: buildPerimeters(outlines, settings),
            infill: buildInfill(outlines, settings)
        });
    }
    return layers;
}
function segmentLength(seg) {
    return Math.hypot(seg[1][0] - seg[0][0], seg[1][1] - seg[0][1]);
}
// ponytail: constant round-filament flow model, no pressure-advance /
// variable-width extrusion. Real Arachne variable-width perimeters are the
// upgrade path once the §0 licensing decision lands.
export function generateGcode(layers, settings) {
    const mult = settings.extrusionMultiplier ?? 1;
    const flowPerMm = (settings.nozzleDiameterMm * settings.layerHeightMm * mult) / (Math.PI * (1.75 / 2) ** 2);
    const lines = ['; generated by kuziSlicer arcane-engine (simplified, pre-Arachne)', 'G21', 'G90', 'M83'];
    let e = 0;
    const emitPath = (points) => {
        if (points.length === 0)
            return;
        lines.push(`G0 X${points[0][0].toFixed(3)} Y${points[0][1].toFixed(3)}`);
        for (let i = 1; i < points.length; i++) {
            e += segmentLength([points[i - 1], points[i]]) * flowPerMm;
            lines.push(`G1 X${points[i][0].toFixed(3)} Y${points[i][1].toFixed(3)} E${e.toFixed(5)}`);
        }
    };
    for (const layer of layers) {
        lines.push(`; layer z=${layer.z.toFixed(3)}`, `G1 Z${layer.z.toFixed(3)} F600`);
        for (const poly of layer.perimeters)
            emitPath([...poly, poly[0]]);
        for (const seg of layer.infill)
            emitPath(seg);
    }
    return lines.join('\n') + '\n';
}
