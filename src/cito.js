// Cito player (@citolab/qti-components), running in its own frame (cito.html).
// It registers global custom elements (qti-*) and its own styles, so it is kept
// away from the page that hosts the Amp-up.io player. The parent page drives it
// through window.citoHost.
import '@citolab/qti-components'
import { qtiTransformItem } from '@citolab/qti-components/qti-transformers'

const root = document.getElementById('root')
const style = document.createElement('style')
style.textContent = `
  body { margin: 0; padding: 12px; background: #fff; color: #111;
    font: 15px/1.5 system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
  /* Cito's item.css expects the host theme to define this; without it
     qti-bordered and table borders are invisible. */
  :root { --table-border-color: #6b7280; }
`
document.head.appendChild(style)

// Layout for a stimulus the item gives no position for. Added to the item
// container's shadow root, where the item lives.
const stimulusCss = new CSSStyleSheet()
stimulusCss.replaceSync(`
  .qv-has-stimulus { display: grid !important;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0 24px; align-items: start; }
  .qv-has-stimulus > * { grid-column: 1 / -1; }
  .qv-has-stimulus > .qv-stimulus { grid-column: 1; }
  .qv-has-stimulus > qti-item-body { grid-column: 2; }
  @media (max-width: 700px) { .qv-has-stimulus { display: block !important; } }
`)

let assessmentItem = null
let handlers = {}
let pendingState = null
let stimulusInfo = new Map()

const log = (m) => handlers.log && handlers.log(m)

root.addEventListener('qti-assessment-item-connected', (e) => {
  const item = e.detail
  assessmentItem = item
  // Let the interactions register before restoring and reporting ready.
  item.updateComplete.then(() => setTimeout(() => {
    if (item !== assessmentItem) return
    if (pendingState) {
      try {
        item.variables = pendingState.variables
        if (pendingState.state) item.state = pendingState.state
      } catch (err) { log('Restore failed: ' + err.message) }
    }
    handlers.ready && handlers.ready()
  }, 50))
})

// Cito fills a [data-stimulus-idref] element itself. Without one, placing the
// stimulus is left to the host, so make a column for it.
root.addEventListener('qti-assessment-stimulus-ref-connected', (e) => {
  const { element: ref, item } = e
  if (!item) return
  const id = ref.identifier
  const authored = item.querySelector(`[data-stimulus-idref="${CSS.escape(id)}"]`)
  const info = stimulusInfo.get(id)
  if (info && info.error) {
    // not declared in the manifest: report it, do not load anything
    e.preventDefault()
    const box = authored || document.createElement('div')
    box.textContent = `Stimulus ${id} could not be shown: ${info.error}`
    if (!authored) (item.querySelector('qti-item-body') || item).before(box)
    log(`Stimulus ${id}: ${info.error}`)
    return
  }
  if (info && info.note) log(`Stimulus ${id}: ${info.note}.`)
  if (authored) {
    log(`Stimulus ${id}: Cito loads it into the item's data-stimulus-idref element.`)
    return
  }
  e.preventDefault()
  const holder = document.createElement('div')
  holder.className = 'qv-stimulus'
  const body = item.querySelector('qti-item-body')
  if (body) body.before(holder)
  else item.appendChild(holder)
  item.classList.add('qv-has-stimulus')
  const shadow = item.getRootNode()
  if (shadow.adoptedStyleSheets && !shadow.adoptedStyleSheets.includes(stimulusCss)) {
    shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets, stimulusCss]
  }
  const fail = (why) => {
    holder.textContent = `Stimulus ${id} could not be shown: ${why}`
    log(`Stimulus ${id}: ${why}`)
  }
  ref.updateStimulusRef(holder)
    .then(() => {
      if (holder.querySelector('qti-assessment-stimulus')) log(`Stimulus ${id}: no data-stimulus-idref element in the item, so the host placed it in a left column.`)
      else fail('no qti-assessment-stimulus found at ' + ref.getAttribute('href'))
    })
    .catch((err) => fail(err.message || String(err)))
})

new ResizeObserver(() => handlers.resize && handlers.resize(document.body.scrollHeight)).observe(document.body)

const clone = (v) => (v === undefined || v === null ? v : JSON.parse(JSON.stringify(v)))

window.citoHost = {
  setHandlers(h) { handlers = h },

  // xml: item XML with package resources already rewritten; itemUrl: where the
  // item file is served; stimuli: what the manifest declares for this item,
  // [{ identifier, url, error, note }].
  load(xml, { itemUrl, saved, stimuli = [] }) {
    assessmentItem = null
    pendingState = saved || null
    stimulusInfo = new Map(stimuli.map((s) => [s.identifier, s]))
    const fragment = qtiTransformItem()
      .parse(xml)
      .fn((doc) => {
        // htmlDoc() prefixes "/" to every path that has no scheme, which turns an
        // already rewritten "/pkgfs/…" into "//pkgfs/…". Full URLs are left alone.
        const itemBase = new URL(itemUrl || '/', location.origin)
        for (const ref of doc.querySelectorAll('qti-assessment-stimulus-ref')) {
          const s = stimulusInfo.get(ref.getAttribute('identifier'))
          if (s && s.url) ref.setAttribute('href', new URL(s.url, location.origin).href) // the manifest dependency
        }
        for (const el of doc.querySelectorAll('*')) {
          for (const attr of ['src', 'href', 'srcset', 'poster']) {
            const v = el.getAttribute(attr)?.trim()
            if (v && !v.startsWith('#') && !/^[a-z][a-z0-9+.-]*:/i.test(v)) el.setAttribute(attr, new URL(v, itemBase).href)
          }
        }
      })
      .htmlDoc()
    const qtiItem = document.createElement('qti-item')
    const container = document.createElement('item-container')
    qtiItem.appendChild(container)
    root.replaceChildren(qtiItem)
    container.itemDoc = fragment
  },

  // Snapshot of responses and outcomes, for restoring after navigation.
  getState() {
    if (!assessmentItem) return null
    return { variables: clone(assessmentItem.variables), state: clone(assessmentItem.state) }
  },

  score() {
    if (!assessmentItem) return null
    // Second argument: no validation messages on scoring, as with Amp-up.io here.
    assessmentItem.processResponse(true, false)
    const variables = clone(assessmentItem.variables) || []
    return {
      response: variables.filter((v) => v.type === 'response'),
      outcome: variables.filter((v) => v.type === 'outcome')
    }
  }
}
