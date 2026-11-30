import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

const coreSrc = resolve(__dirname, '../../packages/core/src')

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ['@setforge/core', 'music-metadata'] })],
    resolve: {
      alias: {
        '@setforge/core': coreSrc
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
