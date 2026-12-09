import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

const coreSrc = resolve(__dirname, '../../packages/core/src')
const audioSrc = resolve(__dirname, '../../packages/audio/src')

export default defineConfig({
  main: {
    plugins: [
      externalizeDepsPlugin({
        // Workspace packages are bundled: `@setforge/sync` must share the same
        // CJS Firebase instance as the main process. If it is left external it
        // loads as ESM and registers Firestore in a second SDK registry.
        exclude: ['@setforge/core', '@setforge/audio', '@setforge/sync', 'music-metadata']
      })
    ],
    resolve: {
      alias: {
        '@setforge/core': coreSrc,
        '@setforge/audio': audioSrc
      }
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          analysisWorker: resolve(__dirname, 'src/main/analysisWorker.ts')
        },
        output: {
          // The worker runs in a worker thread without Electron modules, so it
          // must not require the whole `index` entry. Keep modules shared with
          // the main entry (e.g. `@setforge/core`) in their own chunk instead of
          // letting Rolldown fold them into `index.js`.
          advancedChunks: {
            groups: [{ name: 'setforge-core', test: /packages[\\/]core[\\/]/ }]
          }
        }
      }
    }
  },
  preload: {
    // Bundle the toolkit helper: sandboxed preloads can only `require`
    // Electron itself, not arbitrary node_modules.
    plugins: [externalizeDepsPlugin({ exclude: ['@electron-toolkit/preload'] })]
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@setforge/core': coreSrc
      }
    },
    plugins: [react()]
  }
})
