// Copies the static assets the Amp-up.io item player needs at runtime (its PCI
// sandbox page and the CSS/JS that page loads) from the installed package into
// public/assets. They are not part of this repository; they stay as the
// player's own files, fetched by `npm install`.
import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const from = join(root, 'node_modules', 'qti3-item-player-vue3', 'dist', 'assets')
const to = join(root, 'public', 'assets')

if (!existsSync(from)) {
  console.warn('copy-assets: qti3-item-player-vue3 is not installed yet; run `npm install` first.')
  process.exit(0)
}
mkdirSync(to, { recursive: true })
cpSync(from, to, { recursive: true })
console.log('copy-assets: player assets copied to public/assets')
