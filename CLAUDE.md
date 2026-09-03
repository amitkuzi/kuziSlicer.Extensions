# kuziSlicer.extensions — CLAUDE.md

## Overview

This repository contains the plugin and extension ecosystem for **kuziSlicer**. Each plugin is a self-contained TypeScript module that extends the main application's capabilities.

## Directory Structure

```
plugins/               # Individual plugin packages
  ├── example-plugin/  # Example plugin template
  │   ├── src/
  │   ├── package.json
  │   └── tsconfig.json
examples/             # Runnable examples for plugin developers
docs/                 # Plugin development guides
```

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

## Build & Distribution

```bash
npm run build        # Compile all plugins
npm run dev          # Watch mode
```

Output: `plugins/*/dist/` directories ready for distribution.

## Git Conventions

- Branch: `feature/plugin-name` for new plugins
- Commits: `feat(plugin-name): description`
- Keep plugins modular — one responsibility per plugin
