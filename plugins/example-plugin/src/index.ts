/**
 * Example Plugin for kuziSlicer
 *
 * This plugin demonstrates the basic structure and lifecycle
 * of a kuziSlicer extension.
 */

export interface PluginContext {
  appVersion: string
  ipc: any // Electron IPC bridge from main app
}

export interface KuziPlugin {
  name: string
  version: string
  initialize(context: PluginContext): Promise<void>
  cleanup?(): Promise<void>
}

export const createExamplePlugin = (): KuziPlugin => {
  return {
    name: 'example-plugin',
    version: '0.1.0',

    async initialize(context: PluginContext) {
      console.log(`[example-plugin] Initialized with kuziSlicer ${context.appVersion}`)

      // Register IPC listeners
      // context.ipc.on('custom:event', (data) => { ... })

      // Example: Listen for printer connected event
      // context.ipc.on('printer:connected', (printer) => {
      //   console.log('Printer connected:', printer)
      // })
    },

    async cleanup() {
      console.log('[example-plugin] Cleaning up')
      // Unregister listeners, close resources
    }
  }
}
