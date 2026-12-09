import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { readFileSync } from 'node:fs'

// Versions shown on the page: this app's, and the third-party components that
// run in it, read from the installed packages.
const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const app = readJson('./package.json')
const installed = (name) => readJson(`./node_modules/${name}/package.json`)
const COMPONENTS = [
  ['qti3-item-player-vue3', 'Amp-up.io QTI 3 item player', 'https://github.com/amp-up-io/qti3-item-player-vue3'],
  ['qti3-test-vue3', 'Amp-up.io QTI 3 test component', 'https://github.com/amp-up-io/qti3-test-vue3'],
  ['@citolab/qti-components', 'Cito QTI components', 'https://github.com/Citolab/qti-components'],
  ['vue', 'Vue', 'https://github.com/vuejs/core'],
  ['lit', 'Lit', 'https://github.com/lit/lit'],
  ['jszip', 'JSZip', 'https://github.com/Stuk/jszip']
].map(([name, title, url]) => {
  const p = installed(name)
  return { name, title, url, version: p.version, license: typeof p.license === 'string' ? p.license : (p.license && p.license.type) || '' }
})

// Basic dev app that embeds the amp-up.io QTI 3 item player to verify packages.
export default defineConfig({
  plugins: [vue()],
  server: { port: 5178, strictPort: false },
  // The item player compiles item/PCI templates at runtime, so it needs the
  // full Vue build (with the template compiler), not the runtime-only default.
  resolve: {
    alias: { vue: 'vue/dist/vue.esm-bundler.js' }
  },
  define: {
    __VUE_PROD_DEVTOOLS__: false,
    __APP_VERSION__: JSON.stringify(app.version),
    __COMPONENTS__: JSON.stringify(COMPONENTS)
  },
  // cito.html is the separate frame for the Cito player.
  build: { rollupOptions: { input: ['index.html', 'cito.html'] } },
  // Prebundle the prebuilt library deps.
  optimizeDeps: { include: ['qti3-item-player-vue3', 'jszip'] }
})
