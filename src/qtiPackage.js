import JSZip from 'jszip'
import { findStimulusRefs } from './stimulus.js'

// ---- content-type by extension (so the SW serves JS/images/CSS correctly) ----
const MIME = {
  js: 'text/javascript', mjs: 'text/javascript', cjs: 'text/javascript',
  json: 'application/json', xml: 'application/xml', html: 'text/html',
  css: 'text/css', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg',
  jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  ico: 'image/x-icon', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav',
  mp4: 'video/mp4', webm: 'video/webm', woff: 'font/woff', woff2: 'font/woff2',
  ttf: 'font/ttf', otf: 'font/otf', eot: 'application/vnd.ms-fontobject',
  txt: 'text/plain', pdf: 'application/pdf'
}
const mimeFor = (path) => MIME[(path.split('.').pop() || '').toLowerCase()] || 'application/octet-stream'

// ---- path helpers (POSIX-style, zip entries use forward slashes) ----
function dirname(p) { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i) }
// Normalize an element's localName so QTI 2.x (assessmentItemRef) and
// QTI 3.0 (qti-assessment-item-ref) compare equal.
const norm = (name) => (name || '').toLowerCase().replace(/^qti-/, '').replace(/-/g, '')
function joinResolve(baseDir, rel) {
  // resolve `rel` against `baseDir`, collapsing ./ and ../
  if (/^([a-z]+:)?\/\//i.test(rel) || rel.startsWith('data:') || rel.startsWith('/')) return rel // absolute/remote
  const stack = baseDir ? baseDir.split('/') : []
  for (const seg of rel.split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') stack.pop()
    else stack.push(seg)
  }
  return stack.join('/')
}

// Attributes that reference package files, by element (lowercased localName).
const REWRITE = [
  ['qti-interaction-module', 'primary-path'],
  ['qti-interaction-module', 'fallback-path'],
  ['qti-stylesheet', 'href'],
  ['img', 'src'],
  ['object', 'data'],
  ['source', 'src'],
  ['audio', 'src'],
  ['video', 'src'],
  ['track', 'src'],
  ['link', 'href'],
  ['script', 'src']
]

export async function loadPackage(file) {
  const name = (file.name || '').toLowerCase()
  const id = 'pkg_' + Date.now().toString(36)
  const base = `/pkgfs/${id}/`

  // ---- raw single item XML ----
  if (name.endsWith('.xml')) {
    const xml = await file.text()
    const root = new DOMParser().parseFromString(xml, 'application/xml').documentElement
    const isTest = root && norm(root.localName) === 'assessmenttest'
    if (isTest) throw new Error('A bare assessmentTest XML has no item files to deliver. Upload the test as a .zip package instead.')
    return {
      id, base, kind: 'item', title: (root && (root.getAttribute('title') || root.getAttribute('identifier'))) || file.name,
      files: [], // nothing to serve; a self-contained item
      items: [{
        identifier: root?.getAttribute('identifier') || 'item', href: file.name, xml,
        // a bare XML upload has no package to read stimulus files from
        stimuli: findStimulusRefs(root.ownerDocument).map((r) => ({ ...r, error: 'upload a .zip package that contains the stimulus file' }))
      }]
    }
  }

  // ---- zip package ----
  const zip = await JSZip.loadAsync(file)
  const entries = Object.values(zip.files).filter((e) => !e.dir)

  // locate manifest (usually at root; tolerate a nested root folder)
  const manifestEntry = entries.find((e) => e.name.toLowerCase().endsWith('imsmanifest.xml'))
  if (!manifestEntry) throw new Error('No imsmanifest.xml found in the zip.')
  const pkgRoot = dirname(manifestEntry.name) // '' when manifest is at zip root

  // Read every file into memory, keyed by package-root-relative path.
  const files = [] // { path, buf: ArrayBuffer, type }
  const byPath = new Map() // path -> ArrayBuffer
  for (const e of entries) {
    if (pkgRoot && !e.name.startsWith(pkgRoot + '/')) continue
    const rel = pkgRoot ? e.name.slice(pkgRoot.length + 1) : e.name
    const buf = await e.async('arraybuffer')
    files.push({ path: rel, buf, type: mimeFor(rel) })
    byPath.set(rel, buf)
  }

  const manifestRel = pkgRoot ? manifestEntry.name.slice(pkgRoot.length + 1) : manifestEntry.name
  const manifestXml = new TextDecoder().decode(byPath.get(manifestRel))
  const mdoc = new DOMParser().parseFromString(manifestXml, 'application/xml')

  // Index resources by identifier + classify by type / root element.
  const resources = [...mdoc.getElementsByTagName('resource')].map((r) => {
    const href = r.getAttribute('href') || ''
    const type = r.getAttribute('type') || ''
    const deps = [...r.getElementsByTagName('dependency')].map((d) => d.getAttribute('identifierref') || '')
    return { identifier: r.getAttribute('identifier') || '', type, href, deps }
  })

  const isTestType = (t) => /imsqti_test_xml/i.test(t)
  const isItemType = (t) => /imsqti_item_xml/i.test(t)

  const decodeAt = (rel) => byPath.has(rel) ? new TextDecoder().decode(byPath.get(rel)) : null
  const rootElNameAt = (rel) => {
    const txt = decodeAt(rel); if (!txt) return null
    const el = new DOMParser().parseFromString(txt, 'application/xml').documentElement
    return el ? el.localName : null
  }

  // Find the test resource (by type, else by assessmentTest root element).
  let testRes = resources.find((r) => isTestType(r.type) && r.href)
  if (!testRes) testRes = resources.find((r) => r.href && norm(rootElNameAt(r.href)) === 'assessmenttest')

  // Rewrite one item's XML so its file references point at the SW-served base.
  const rewriteItem = (itemRel) => {
    const raw = decodeAt(itemRel)
    if (raw == null) throw new Error('Item file missing from package: ' + itemRel)
    const doc = new DOMParser().parseFromString(raw, 'application/xml')
    const itemDir = dirname(itemRel)
    for (const [tag, attr] of REWRITE) {
      for (const el of [...doc.getElementsByTagName('*')]) {
        if (el.localName.toLowerCase() !== tag) continue
        const val = el.getAttribute(attr)
        if (!val) continue
        if (/^([a-z]+:)?\/\//i.test(val) || val.startsWith('data:') || val.startsWith('/')) continue
        const abs = joinResolve(itemDir, val)
        el.setAttribute(attr, base + abs)
      }
    }
    return new XMLSerializer().serializeToString(doc)
  }

  // The shared stimuli of an item are provided as dependencies of the item's
  // resource in the manifest. A qti-assessment-stimulus-ref is matched to the
  // dependency whose stimulus has the same identifier; nothing else is tried,
  // so a stimulus the manifest does not declare is reported, not found.
  const stimuliFor = (itemRel) => {
    const doc = new DOMParser().parseFromString(decodeAt(itemRel), 'application/xml')
    const refs = findStimulusRefs(doc)
    if (!refs.length) return []
    const itemRes = resources.find((r) => r.href === itemRel)
    const deps = itemRes
      ? itemRes.deps.map((id) => resources.find((r) => r.identifier === id)).filter((r) => r && r.href)
      : []
    const declared = deps.map((res) => {
      const xml = decodeAt(res.href)
      const root = xml == null ? null : new DOMParser().parseFromString(xml, 'application/xml').documentElement
      const isStimulus = root && norm(root.localName) === 'assessmentstimulus'
      return { res, xml, id: isStimulus ? root.getAttribute('identifier') : null }
    })
    return refs.map((ref) => {
      if (!itemRes) return { ...ref, error: `the manifest has no resource for ${itemRel}, so it declares no stimulus dependency` }
      const hit = declared.find((d) => d.id === ref.identifier)
      if (!hit) {
        const have = declared.filter((d) => d.id).map((d) => d.id)
        return { ...ref, error: `no dependency of resource "${itemRes.identifier}" in the manifest is a stimulus "${ref.identifier}"` + (have.length ? ` (declared: ${have.join(', ')})` : ' (it declares none)') }
      }
      const rel = hit.res.href
      const resolve = (v) => base + joinResolve(dirname(rel), v)
      const note = joinResolve(dirname(itemRel), ref.href) === rel ? '' : `the reference's href (${ref.href}) points elsewhere than the manifest dependency (${rel}); the dependency is used`
      return { ...ref, xml: hit.xml, href: rel, url: base + rel, resolve, note }
    })
  }

  if (testRes) {
    // Resolve the ordered list of item refs from the assessmentTest XML.
    const testRel = testRes.href
    const tdoc = new DOMParser().parseFromString(decodeAt(testRel), 'application/xml')
    const testDir = dirname(testRel)
    const title = tdoc.documentElement.getAttribute('title') || tdoc.documentElement.getAttribute('identifier') || 'Assessment test'
    const refs = [...tdoc.getElementsByTagName('*')].filter((e) => norm(e.localName) === 'assessmentitemref')
    const items = refs.map((ref) => {
      const href = ref.getAttribute('href') || ''
      const itemRel = joinResolve(testDir, href)
      return { identifier: ref.getAttribute('identifier') || itemRel, href: itemRel, xml: rewriteItem(itemRel), stimuli: stimuliFor(itemRel) }
    })
    if (!items.length) throw new Error('The assessmentTest references no assessmentItemRef items.')
    return { id, base, kind: 'test', title, files, items, testXml: decodeAt(testRel) }
  }

  // Otherwise: an item package (one or more items). Deliver all item resources.
  const itemResources = resources.filter((r) => (isItemType(r.type) || norm(rootElNameAt(r.href)) === 'assessmentitem') && r.href)
  if (!itemResources.length) throw new Error('No QTI item or test resources found in the manifest.')
  const items = itemResources.map((r) => ({
    identifier: r.identifier || r.href,
    href: r.href,
    xml: rewriteItem(r.href),
    stimuli: stimuliFor(r.href)
  }))
  const title = items.length === 1 ? items[0].identifier : `${items.length} items`
  return { id, base, kind: 'item', title, files, items }
}

// ---- service worker plumbing ----
let swReadyPromise = null
export function ensureServiceWorker() {
  if (swReadyPromise) return swReadyPromise
  swReadyPromise = (async () => {
    if (!('serviceWorker' in navigator)) throw new Error('Service workers are unavailable in this browser context.')
    const reg = await navigator.serviceWorker.register('/pkgsw.js', { scope: '/' })
    await navigator.serviceWorker.ready
    // Make sure this page is actually controlled before we serve from /pkgfs/.
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => {
        navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true })
        // Nudge an update in case a worker is waiting.
        reg.update().catch(() => {})
        setTimeout(resolve, 1500)
      })
    }
    return reg
  })()
  return swReadyPromise
}

function swPost(msg, transfer) {
  return new Promise((resolve, reject) => {
    const ctrl = navigator.serviceWorker.controller
    if (!ctrl) return reject(new Error('No active service worker controller.'))
    const ch = new MessageChannel()
    ch.port1.onmessage = (e) => resolve(e.data)
    ctrl.postMessage(msg, [ch.port2, ...(transfer || [])])
  })
}

export async function servePackage(pkg) {
  if (!pkg.files || !pkg.files.length) return // self-contained item, nothing to serve
  await ensureServiceWorker()
  // Send in chunks so we can transfer the ArrayBuffers without copying.
  const CHUNK = 40
  for (let i = 0; i < pkg.files.length; i += CHUNK) {
    // plain (non-reactive) objects so the message is structured-cloneable
    // Copies, because transferring detaches a buffer and a player switch serves again.
    const slice = pkg.files.slice(i, i + CHUNK).map((f) => ({ path: f.path, buf: f.buf.slice(0), type: f.type }))
    await swPost({ cmd: 'put', base: pkg.base, files: slice }, slice.map((f) => f.buf))
  }
}
