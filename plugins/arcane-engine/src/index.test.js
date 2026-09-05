import test from 'node:test';
import assert from 'node:assert/strict';
import { sliceMesh, generateGcode, validateManifest, manifest } from './index.js';
// 20x20x10mm box, two triangles per face
function boxTriangles(sx, sy, sz) {
    const v = (x, y, z) => [x, y, z];
    const bottom = [
        [v(0, 0, 0), v(sx, 0, 0), v(sx, sy, 0)],
        [v(0, 0, 0), v(sx, sy, 0), v(0, sy, 0)]
    ];
    const top = [
        [v(0, 0, sz), v(sx, sy, sz), v(sx, 0, sz)],
        [v(0, 0, sz), v(0, sy, sz), v(sx, sy, sz)]
    ];
    const front = [
        [v(0, 0, 0), v(sx, 0, sz), v(sx, 0, 0)],
        [v(0, 0, 0), v(0, 0, sz), v(sx, 0, sz)]
    ];
    const back = [
        [v(0, sy, 0), v(sx, sy, 0), v(sx, sy, sz)],
        [v(0, sy, 0), v(sx, sy, sz), v(0, sy, sz)]
    ];
    const left = [
        [v(0, 0, 0), v(0, sy, 0), v(0, sy, sz)],
        [v(0, 0, 0), v(0, sy, sz), v(0, 0, sz)]
    ];
    const right = [
        [v(sx, 0, 0), v(sx, sy, sz), v(sx, sy, 0)],
        [v(sx, 0, 0), v(sx, 0, sz), v(sx, sy, sz)]
    ];
    return [...bottom, ...top, ...front, ...back, ...left, ...right];
}
test('sliceMesh produces one closed outline per layer for a box', () => {
    const layers = sliceMesh(boxTriangles(20, 20, 10), {
        layerHeightMm: 2,
        perimeterCount: 2,
        infillDensity: 0.2,
        nozzleDiameterMm: 0.4
    });
    assert.equal(layers.length, 5); // 10mm / 2mm layer height
    for (const layer of layers) {
        assert.equal(layer.perimeters.length, 2, 'perimeterCount=2 -> 2 loops per outline');
        assert.ok(layer.infill.length > 0, 'infillDensity=0.2 should produce infill lines');
    }
});
test('sliceMesh with infillDensity=0 produces no infill', () => {
    const layers = sliceMesh(boxTriangles(20, 20, 4), {
        layerHeightMm: 2,
        perimeterCount: 1,
        infillDensity: 0,
        nozzleDiameterMm: 0.4
    });
    for (const layer of layers)
        assert.equal(layer.infill.length, 0);
});
test('generateGcode emits monotonically increasing extrusion and one Z move per layer', () => {
    const settings = { layerHeightMm: 2, perimeterCount: 1, infillDensity: 0, nozzleDiameterMm: 0.4 };
    const layers = sliceMesh(boxTriangles(10, 10, 4), settings);
    const gcode = generateGcode(layers, settings);
    const eValues = [...gcode.matchAll(/E([\d.]+)/g)].map(m => Number(m[1]));
    for (let i = 1; i < eValues.length; i++) {
        assert.ok(eValues[i] >= eValues[i - 1], 'extrusion must never go backward');
    }
    assert.equal((gcode.match(/^G1 Z/gm) ?? []).length, layers.length);
});
test('validateManifest rejects missing license and non-semver version', () => {
    assert.deepEqual(validateManifest(manifest), []);
    assert.deepEqual(validateManifest({ ...manifest, license: '' }), ['license is required']);
    assert.deepEqual(validateManifest({ ...manifest, version: 'latest' }), ['version "latest" is not semver (x.y.z)']);
});
