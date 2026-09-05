# kuziSlicer.extensions — CLAUDE.md

## Overview

This repository contains the plugin and extension ecosystem for **kuziSlicer**. Each plugin is a self-contained TypeScript module that extends the main application's capabilities.

It also holds the P0 "starter extensions" from `PRD-3d-slicer-unified.md` and `HLD-3d-slicer-P0.md`: `arcane-engine` (slicing), `profile-importer`, and `overhang-detector`. See `plugins/*/LICENSE` for per-plugin licensing — `arcane-engine` is GPL-3.0-or-later (the PRD §15/HLD §0 decision was to reuse GPL engine code); it must stay isolated as its own OS subprocess/plugin boundary so the GPL obligation doesn't spread to the rest of kuziSlicer.

## Directory Structure

```
plugins/
  ├── example-plugin/       # Plugin template
  ├── arcane-engine/         # Slicing engine: mesh -> layers -> perimeters/infill -> G-code (GPL-3.0-or-later)
  ├── profile-importer/      # Printer/filament profile JSON validation & normalization
  └── overhang-detector/     # Per-triangle overhang angle detection (support auto-detect input)
scripts/build.mjs          # Builds (or --watch's) every plugins/*/tsconfig.json independently
```

Each plugin is fully self-contained: its own `package.json`, `tsconfig.json`, `LICENSE`, and locally-defined `PluginManifest`/`KuziPlugin` types (deliberately duplicated per plugin rather than shared via a common package — see `plugins/example-plugin/src/index.ts` for the base shape). There is no per-plugin install step or lockfile; `typescript` and `@types/node` live once in the root `devDependencies` and resolve upward via Node's module resolution.

There used to be a root `tsconfig.json` that tried to compile all plugins in one `tsc` invocation via an `include` glob — that doesn't work once plugins have divergent `rootDir`s (e.g. test files), so it's gone. Builds now go through `scripts/build.mjs`, which shells out to `tsc -p <plugin>/tsconfig.json` per plugin.

## Plugin Development

### Creating a Plugin

1. Create directory under `plugins/your-plugin-name/`
2. Add `package.json`, `tsconfig.json`, and `src/index.ts`
3. Implement `KuziPlugin` interface
4. Export plugin factory function

### Plugin Lifecycle

- **initialize()**: Called when plugin loads; set up IPC listeners, register handlers
- **cleanup()**: Optional; called on unload; tear down resources

### IPC Communication

Plugins communicate with the main kuziSlicer app via Electron IPC:

```typescript
// In plugin
window.electron.ipc.invoke('custom:action', data)
```

Main app must register corresponding handler:
```typescript
ipcMain.handle('custom:action', (event, data) => { ... })
```

## Build, Test & Distribution

```bash
npm install       # Install root deps (typescript, @types/node)
npm run build      # scripts/build.mjs — tsc each plugins/*/tsconfig.json independently
npm run dev         # same, with --watch (all plugins concurrently)
npm test             # build, then `node --test` on every plugins/*/dist/*.test.js
npm run clean         # rm -rf dist/ plugins/*/dist
```

Output: `plugins/*/dist/` directories ready for distribution. Tests use Node's built-in `node:test`/`node:assert` — no test framework dependency. Every plugin with non-trivial logic (`arcane-engine`, `profile-importer`, `overhang-detector`) ships a `src/index.test.ts` alongside it; add one for any new plugin that isn't a trivial passthrough.

## Git Conventions

- Branch: `feature/plugin-name` for new plugins
- Commits: `feat(plugin-name): description`
- Keep plugins modular — one responsibility per plugin
