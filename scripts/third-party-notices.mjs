// Writes public/third-party-notices.html: the licence texts of the third-party
// code that a build of this app serves. Generated from what is installed (every
// non-dev package in package-lock.json), so it follows dependency updates.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))
const REPO = 'https://github.com/apenutmize/qti-package-previewer'
const CITO = '@citolab/qti-components'

const mit = (copyright) => `MIT License

${copyright}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`

// Libraries shipped inside other packages' files, so the lockfile does not list
// them. Check these when the players are updated.
const EMBEDDED = [
  {
    name: 'Bootstrap', version: '5.1.3', license: 'MIT', url: 'https://github.com/twbs/bootstrap',
    where: "in the Amp-up.io item player's assets",
    text: mit('Copyright (c) 2011-2021 The Bootstrap Authors\nCopyright (c) 2011-2021 Twitter, Inc.')
  },
  {
    name: 'RequireJS', version: '2.3.8', license: 'MIT', url: 'https://github.com/requirejs/requirejs',
    where: 'inside the Cito components',
    text: mit('Copyright jQuery Foundation and other contributors')
  }
]

const lock = readJson(join(root, 'package-lock.json'))
const packages = []
for (const [path, entry] of Object.entries(lock.packages)) {
  if (!path || entry.dev) continue
  const dir = join(root, path)
  if (!existsSync(join(dir, 'package.json'))) {
    if (entry.optional) continue
    throw new Error(`third-party-notices: ${path} is not installed; run \`npm install\` first.`)
  }
  const p = readJson(join(dir, 'package.json'))
  const files = readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice)/i.test(f)).sort()
  const author = typeof p.author === 'string' ? p.author : p.author?.name
  const license = typeof p.license === 'string' ? p.license : p.license?.type || 'not stated'
  packages.push({
    name: p.name,
    version: p.version,
    license,
    url: `https://www.npmjs.com/package/${p.name}/v/${p.version}`,
    text: files.length
      ? files.map((f) => readFileSync(join(dir, f), 'utf8').trim()).join('\n\n----\n\n')
      : `The package ships no licence file. Its package.json declares: ${license}${author ? `\nAuthor: ${author}` : ''}`
  })
}

const cito = packages.find((p) => p.name === CITO)
const all = [...packages, ...EMBEDDED].sort((a, b) => a.name.localeCompare(b.name))
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const link = (href, text) => `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`
const own = readFileSync(join(root, 'LICENSE'), 'utf8').trim()

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Third-party notices — apenutmize QTI 3 package previewer</title>
<style>
  body { max-width: 860px; margin: 0 auto; padding: 24px 16px 60px; font: 15px/1.5 system-ui, sans-serif; color: #111827; background: #fff; }
  a { color: #2563eb; }
  pre { white-space: pre-wrap; background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 12px; font-size: 12px; }
  summary { cursor: pointer; padding: 4px 0; }
</style>
</head>
<body>
<p><a href="/">← Back to the previewer</a></p>
<h1>Third-party notices</h1>
${cito ? `<h2>Licence of this build</h2>
<p>The previewer's own code is under the MIT licence. A built or hosted copy also
contains the Cito QTI components (<code>${CITO}</code> ${esc(cito.version)}), which are
licensed under <strong>GPL-3.0-only</strong>. The build as a whole is therefore
distributed under the terms of the GNU General Public License, version 3. Its
full text is under <code>${CITO}</code> below.</p>
<h2>Source code</h2>
<ul>
  <li>This previewer, with its build scripts and the exact dependency versions (<code>package-lock.json</code>): ${link(REPO, REPO)}</li>
  <li>Cito QTI components: ${link('https://github.com/Citolab/qti-components', 'https://github.com/Citolab/qti-components')} (version ${esc(cito.version)}, ${link(cito.url, 'as published on npm')})</li>
</ul>` : ''}
<h2>This previewer</h2>
<pre>${esc(own)}</pre>
<h2>Third-party components (${all.length})</h2>
${all.map((p) => `<details>
<summary><strong>${esc(p.name)}</strong> ${esc(p.version)} — ${esc(p.license)}${p.where ? ` (${esc(p.where)})` : ''}</summary>
<p>${link(p.url, p.url)}</p>
<pre>${esc(p.text)}</pre>
</details>`).join('\n')}
</body>
</html>
`

mkdirSync(join(root, 'public'), { recursive: true })
writeFileSync(join(root, 'public', 'third-party-notices.html'), html)
console.log(`third-party-notices: ${all.length} components written to public/third-party-notices.html`)
