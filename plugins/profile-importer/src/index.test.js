import test from 'node:test';
import assert from 'node:assert/strict';
import { importProfile, importProfileJson, ProfileImportError, validateManifest, manifest } from './index.js';
test('importProfile accepts a valid printer profile and defaults settings to {}', () => {
    const result = importProfile({ id: 'voron-2.4', vendor: 'Voron', type: 'printer', version: '1.0.0' });
    assert.deepEqual(result, { id: 'voron-2.4', vendor: 'Voron', type: 'printer', version: '1.0.0', settings: {} });
});
test('importProfile rejects missing/invalid fields with all errors listed', () => {
    assert.throws(() => importProfile({ type: 'engraver', version: 'v1' }), (err) => {
        assert.ok(err instanceof ProfileImportError);
        assert.deepEqual(err.errors, [
            'id is required (string)',
            'vendor is required (string)',
            'type must be "printer" or "filament"',
            'version is required and must be semver (x.y.z)'
        ]);
        return true;
    });
});
test('importProfileJson surfaces JSON parse errors as ProfileImportError', () => {
    assert.throws(() => importProfileJson('{not json'), ProfileImportError);
});
test('validateManifest passes for the plugin\'s own manifest', () => {
    assert.deepEqual(validateManifest(manifest), []);
});
