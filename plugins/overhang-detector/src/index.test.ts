import test from 'node:test'
import assert from 'node:assert/strict'
import { detectOverhangs, triangleNormal, validateManifest, manifest, type Triangle } from './index.js'

test('a flat downward-facing triangle is flagged with angleDeg ~ 0', () => {
  const flatCeiling: Triangle = [[0, 0, 0], [0, 1, 0], [1, 0, 0]]
  assert.deepEqual(triangleNormal(flatCeiling), [0, 0, -1])
  const results = detectOverhangs([flatCeiling])
  assert.equal(results.length, 1)
  assert.ok(Math.abs(results[0].angleDeg) < 1e-9)
})

test('an upward-facing triangle is never flagged', () => {
  const flatFloor: Triangle = [[0, 0, 0], [1, 0, 0], [0, 1, 0]]
  const results = detectOverhangs([flatFloor])
  assert.equal(results.length, 0)
})

test('a triangle at exactly the threshold angle is not flagged (strict <)', () => {
  const tilted45: Triangle = [[0, 0, 0], [0, 1, -1], [1, 0, 0]]
  const results = detectOverhangs([tilted45], { thresholdDeg: 45 })
  assert.equal(results.length, 0)
})

test('the same triangle is flagged once the threshold is raised past its angle', () => {
  const tilted45: Triangle = [[0, 0, 0], [0, 1, -1], [1, 0, 0]]
  const results = detectOverhangs([tilted45], { thresholdDeg: 46 })
  assert.equal(results.length, 1)
  assert.ok(Math.abs(results[0].angleDeg - 45) < 1e-9)
})

test('validateManifest passes for the plugin\'s own manifest', () => {
  assert.deepEqual(validateManifest(manifest), [])
})
