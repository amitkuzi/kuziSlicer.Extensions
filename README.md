# kuziSlicer Extensions

Plugin and extension ecosystem for kuziSlicer desktop application.

## Structure

```
plugins/          # Plugin modules
docs/            # Extension development documentation
examples/        # Example plugins
```

## Getting Started

1. Create a new plugin directory under `plugins/`
2. Follow the plugin template in `examples/`
3. Export your plugin via `index.ts`
4. Test with kuziSlicer main application

## Plugin Interface

Each plugin should export:

```typescript
export interface KuziPlugin {
  name: string
  version: string
  initialize(context: PluginContext): Promise<void>
  cleanup?(): Promise<void>
}
```

## Installation

For end users, place compiled plugins in the app's plugins directory:
```
~/kuziSlicer/plugins/
```

## Development

```bash
npm install
npm run dev      # Watch mode
npm run build    # Build plugins
```
