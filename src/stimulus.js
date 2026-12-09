// Shared stimulus support (QTI 3 qti-assessment-stimulus-ref). The item player
// leaves an empty element per reference; fetching the stimulus and putting it on
// screen is the delivery host's job, which is what this does.

const MATHML = 'http://www.w3.org/1998/Math/MathML'
const SVG = 'http://www.w3.org/2000/svg'
// Never copied from package content into the host page.
const BLOCKED = new Set(['script', 'iframe', 'object', 'embed', 'base', 'meta', 'form'])

const norm = (name) => (name || '').toLowerCase().replace(/^qti-/, '').replace(/-/g, '')
const isExternal = (v) => /^([a-z]+:)?\/\//i.test(v) || v.startsWith('data:') || v.startsWith('/') || v.startsWith('#')

export function findStimulusRefs(itemDoc) {
  return [...itemDoc.getElementsByTagName('*')]
    .filter((e) => norm(e.localName) === 'assessmentstimulusref')
    .map((e) => ({ identifier: e.getAttribute('identifier') || '', href: e.getAttribute('href') || '' }))
}

// Parse one stimulus file. `resolve(rel)` turns a path relative to the stimulus
// file into a URL the browser can load.
export function parseStimulus(xml, resolve) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error('not well-formed XML')
  const all = [...doc.getElementsByTagName('*')]
  const body = all.find((e) => norm(e.localName) === 'stimulusbody')
  if (!body) throw new Error('no qti-stimulus-body element')
  for (const el of all) {
    for (const attr of ['src', 'href', 'data', 'poster']) {
      const v = el.getAttribute(attr)
      if (v && !isExternal(v) && !/^[a-z]+:/i.test(v)) el.setAttribute(attr, resolve(v))
    }
  }
  const stylesheets = all.filter((e) => norm(e.localName) === 'stylesheet')
    .map((e) => e.getAttribute('href')).filter(Boolean)
  return { body, stylesheets }
}

function toDom(node) {
  if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
    return document.createTextNode(node.nodeValue)
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return null
  const name = node.localName
  if (BLOCKED.has(name.toLowerCase())) return null
  const ns = node.namespaceURI
  const el = ns === MATHML || ns === SVG ? document.createElementNS(ns, name) : document.createElement(name)
  for (const a of node.attributes) {
    if (/^on/i.test(a.localName) || /^\s*javascript:/i.test(a.value) || a.name.startsWith('xmlns')) continue
    el.setAttribute(a.name === 'xml:lang' ? 'lang' : a.name, a.value)
  }
  for (const child of node.childNodes) {
    const c = toDom(child)
    if (c) el.appendChild(c)
  }
  return el
}

// Fill the player's placeholders. Placeholders appear in the same order as the
// refs in the item. Returns a list of messages for the activity log.
export function renderStimuli(playerEl, stimuli) {
  const messages = []
  if (!stimuli || !stimuli.length) return messages
  // The Vue 3 player leaves the raw <qti-assessment-stimulus-ref> element in the
  // DOM; the Vue 2 player turns it into a div with that class. Accept both.
  const holders = playerEl.querySelectorAll('qti-assessment-stimulus-ref, .qti-assessment-stimulus-ref')
  stimuli.forEach((s, i) => {
    const holder = holders[i]
    if (!holder) { messages.push(`Stimulus ${s.identifier}: the player created no placeholder.`); return }
    holder.replaceChildren()
    holder.parentElement.classList.add('qv-has-stimulus')
    try {
      if (s.error) throw new Error(s.error)
      if (s.note) messages.push(`Stimulus ${s.identifier}: ${s.note}.`)
      const { body, stylesheets } = parseStimulus(s.xml, s.resolve)
      for (const href of stylesheets) {
        const link = document.createElement('link')
        link.rel = 'stylesheet'
        link.href = href
        holder.appendChild(link)
      }
      for (const child of body.childNodes) {
        const c = toDom(child)
        if (c) holder.appendChild(c)
      }
      messages.push(`Stimulus ${s.identifier} rendered from ${s.href}.`)
    } catch (e) {
      holder.textContent = `Stimulus ${s.identifier} could not be shown: ${e.message}`
      messages.push(`Stimulus ${s.identifier}: ${e.message}`)
    }
  })
  return messages
}
