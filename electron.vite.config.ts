import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import tailwindcss from '@tailwindcss/vite'

const shared = resolve(__dirname, 'src/shared')

/** Writes Hangul from bundled library tables as escapes, so the output holds only the text meant to be read. */
function escapeLibraryText(): Plugin {
  return {
    name: 'escape-library-text',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type === 'chunk') file.code = file.code.replace(/[\u1100-\u11ff\u3130-\u318f\ua960-\ua97f\uac00-\ud7ff]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
      }
    }
  }
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ['@galaxysj/v4a'] })],
    resolve: { alias: { '@shared': shared } }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': shared } },
    build: { rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } } }
  },
  renderer: {
    plugins: [react(), tailwindcss(), escapeLibraryText()],
    resolve: { alias: { '@shared': shared, '@': resolve(__dirname, 'src/renderer/src') } }
  }
})
