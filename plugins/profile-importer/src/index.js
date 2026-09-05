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
export class ProfileImportError extends Error {
    constructor(errors) {
        super(`invalid profile: ${errors.join('; ')}`);
        this.errors = errors;
        this.name = 'ProfileImportError';
    }
}
export function validateManifest(m) {
    const errors = [];
    if (!/^\d+\.\d+\.\d+$/.test(m.version))
        errors.push(`version "${m.version}" is not semver (x.y.z)`);
    if (!m.license)
        errors.push('license is required');
    return errors;
}
export const manifest = {
    id: 'profile-importer',
    version: '0.1.0',
    license: 'Apache-2.0',
    permissions: ['fs:read']
};
function validateRaw(raw) {
    const errors = [];
    if (typeof raw.id !== 'string' || raw.id.length === 0)
        errors.push('id is required (string)');
    if (typeof raw.vendor !== 'string' || raw.vendor.length === 0)
        errors.push('vendor is required (string)');
    if (raw.type !== 'printer' && raw.type !== 'filament')
        errors.push('type must be "printer" or "filament"');
    if (typeof raw.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(raw.version)) {
        errors.push('version is required and must be semver (x.y.z)');
    }
    if (raw.settings !== undefined && (typeof raw.settings !== 'object' || raw.settings === null)) {
        errors.push('settings must be an object when present');
    }
    return errors;
}
export function importProfile(raw) {
    if (typeof raw !== 'object' || raw === null) {
        throw new ProfileImportError(['profile must be a JSON object']);
    }
    const errors = validateRaw(raw);
    if (errors.length > 0)
        throw new ProfileImportError(errors);
    const p = raw;
    return {
        id: p.id,
        vendor: p.vendor,
        type: p.type,
        version: p.version,
        settings: p.settings ?? {}
    };
}
export function importProfileJson(json) {
    let parsed;
    try {
        parsed = JSON.parse(json);
    }
    catch (err) {
        throw new ProfileImportError([`invalid JSON: ${err.message}`]);
    }
    return importProfile(parsed);
}
