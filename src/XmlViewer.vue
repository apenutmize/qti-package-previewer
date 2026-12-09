<script>
// Read-only view of the XML files in a package, as authored (before the previewer
// rewrites any paths). Package content is only ever rendered as text.
const NODE = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(?:[^<>"']|"[^"]*"|'[^']*')*>|[^<]+|</g
const PART = /(^<\/?[^\s/>]+)|(\/?>$)|("[^"]*"|'[^']*')|([^\s=/>"']+)(?=\s*=)|(\s+|[\s\S])/g

function tokens(node) {
  if (node.startsWith('<!--')) return [['comment', node]]
  if (node.startsWith('<?') || node.startsWith('<!')) return [['meta', node]]
  if (node[0] !== '<' || node.length === 1) return [['text', node]]
  return [...node.matchAll(PART)].map((m) => [m[1] || m[2] ? 'tag' : m[3] ? 'value' : m[4] ? 'attr' : 'text', m[0]])
}

// Put elements on their own, indented lines. Display only: it changes the
// whitespace inside mixed content, so line numbers no longer match the file.
function indent(xml) {
  const nodes = (xml.match(NODE) || []).filter((n) => n.trim())
  const out = []
  let depth = 0
  const pad = () => '  '.repeat(depth)
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]
    const closing = n.startsWith('</')
    const opening = n[0] === '<' && !closing && !/^<[!?]/.test(n) && !n.endsWith('/>')
    if (closing) depth = Math.max(0, depth - 1)
    // keep <a>text</a> and <a></a> on one line
    if (opening && nodes[i + 1]?.startsWith('</')) { out.push(pad() + n + nodes[i + 1]); i += 1; continue }
    if (opening && nodes[i + 1]?.[0] !== '<' && nodes[i + 2]?.startsWith('</')) {
      out.push(pad() + n + nodes[i + 1].trim() + nodes[i + 2]); i += 2; continue
    }
    out.push(pad() + n.trim())
    if (opening) depth++
  }
  return out.join('\n')
}

export default {
  name: 'XmlViewer',
  props: {
    pkg: { type: Object, required: true },
    current: { type: Object, default: null } // item being delivered
  },
  data() { return { path: '', reformat: false, copied: false } },
  computed: {
    paths() {
      const found = this.pkg.files.map((f) => f.path).filter((p) => /\.xml$/i.test(p)).sort()
      return found.length ? found : [this.current.href] // bare .xml upload
    },
    source() {
      const file = this.pkg.files.find((f) => f.path === this.path)
      return file ? new TextDecoder().decode(file.buf) : (this.current?.xml || '')
    },
    lines() {
      const text = this.reformat ? indent(this.source) : this.source.replace(/\r\n?/g, '\n')
      const lines = [[]]
      for (const node of text.match(NODE) || []) {
        for (const [cls, value] of tokens(node)) {
          value.split('\n').forEach((piece, i) => {
            if (i) lines.push([])
            if (piece) lines[lines.length - 1].push({ cls, text: piece })
          })
        }
      }
      return lines
    }
  },
  watch: {
    // follow the item as it changes, and reset for a new package
    current: { immediate: true, handler() { this.showCurrent() } },
    pkg() { this.showCurrent() }
  },
  methods: {
    showCurrent() {
      const href = this.current?.href
      this.path = this.paths.includes(href) ? href : this.paths[0]
      this.copied = false
    },
    async copy() {
      try { await navigator.clipboard.writeText(this.source); this.copied = true }
      catch (e) { this.copied = false }
    }
  }
}
</script>

<template>
  <div class="xmlview">
    <div class="xmlbar">
      <label>File
        <select v-model="path" @change="copied = false">
          <option v-for="p in paths" :key="p" :value="p">{{ p }}</option>
        </select>
      </label>
      <label><input type="checkbox" v-model="reformat" /> Reformat (display only)</label>
      <button class="ghost" @click="copy">{{ copied ? 'Copied' : 'Copy file' }}</button>
      <span class="dim">{{ lines.length }} lines</span>
    </div>
    <div class="xmlcode"><div v-for="(line, i) in lines" :key="i" class="xmlline"><span class="no">{{ i + 1 }}</span><code><span v-for="(t, j) in line" :key="j" :class="'x-' + t.cls">{{ t.text }}</span></code></div></div>
  </div>
</template>

<style>
.xmlview { border: 1px solid #e5e7eb; border-radius: 12px; overflow: hidden; background: #fff; color: #111827; }
.xmlbar { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; padding: 8px 12px;
  border-bottom: 1px solid #e5e7eb; background: #f9fafb; font-size: .85rem; }
.xmlbar select { font: inherit; max-width: 420px; margin-left: 4px; }
.xmlbar button { padding: 3px 10px; }
.xmlcode { max-height: 70vh; overflow: auto; padding: 8px 0; font: 12.5px/1.55 ui-monospace, Consolas, monospace; }
.xmlline { display: flex; }
.xmlline .no { flex: 0 0 4em; padding-right: 10px; text-align: right; color: #9ca3af; user-select: none; }
.xmlline code { flex: 1; min-width: 0; padding-right: 12px; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit;
  /* the Amp-up.io stylesheet styles every <code>; undo that here */
  background: transparent; color: inherit; }
.x-tag { color: #1d4ed8; } .x-attr { color: #9a3412; } .x-value { color: #047857; }
.x-comment { color: #6b7280; font-style: italic; } .x-meta { color: #7c3aed; }
</style>
