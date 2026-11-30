import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

const coreSrc = resolve(__dirname, '../../packages/core/src')
const audioSrc = resolve(__dirname, '../../packages/audio/src')

export default defineConfig({
  main: {
    plugins: [
      externalizeDepsPlugin({
        exclude: ['@setforge/core', '@setforge/audio', 'music-metadata']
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
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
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
