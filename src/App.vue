<script>
import { markRaw } from 'vue'
import { loadPackage, servePackage, ensureServiceWorker } from './qtiPackage.js'
import { createTestEngine } from './testEngine.js'
import { renderStimuli } from './stimulus.js'
import XmlViewer from './XmlViewer.vue'

const DEFAULT_PNP = {
  textAppearance: { colorStyle: 'qti3-player-color-default' },
  glossaryOnScreen: true,
  keywordTranslationLanguage: '',
  extSbacGlossaryIllustration: false,
  layoutSingleColumn: false
}

const PLAYER_KEY = 'apenutmize-qti-package-previewer.player'

export default {
  name: 'App',
  components: { XmlViewer },
  data() {
    return {
      appVersion: __APP_VERSION__,
      components: __COMPONENTS__, // third-party components and their versions
      showXml: false,       // XML view; the player stays mounted, hidden, so responses are kept
      engine: localStorage.getItem(PLAYER_KEY) === 'cito' ? 'cito' : 'ampup', // which player renders
      citoHeight: 320,
      pkg: null,            // loaded package descriptor
      index: 0,            // current item index
      status: 'Drop a QTI item (.xml) or an item/test package (.zip) to begin.',
      error: '',
      busy: false,
      started: false,
      player: null,
      itemReady: false,
      lastResult: null,    // { response: [...], outcome: [...] } from endAttempt
      states: {},          // itemIdentifier -> saved item state (responses persist here)
      // --- test-level outcome aggregation (qti3-test-vue3, isolated app) ---
      testEngine: null,    // handle from createTestEngine (for teardown)
      testPlayer: null,
      testStructure: {},   // itemIdentifier -> { part, section }
      testOutcome: null,   // aggregated test outcome variables
      testBusy: false,
      log: []
    }
  },
  computed: {
    current() { return this.pkg && this.pkg.items[this.index] },
    count() { return this.pkg ? this.pkg.items.length : 0 }
  },
  mounted() {
    ensureServiceWorker().catch((e) => this.pushLog('SW: ' + e.message))
    window.__previewer = this // dev hook: window.__previewer.loadFromUrl('/samples/x.zip')
  },
  methods: {
    pushLog(m) { this.log.unshift(`${new Date().toLocaleTimeString()}  ${m}`); if (this.log.length > 100) this.log.pop() },
    async onFile(ev) {
      const file = ev.target.files && ev.target.files[0]
      if (!file) return
      await this.handleFile(file)
    },
    async loadFromUrl(url) {
      const res = await fetch(url)
      const blob = await res.blob()
      const name = url.split('/').pop() || 'package.zip'
      await this.handleFile(new File([blob], name))
    },
    async handleFile(file) {
      this.reset()
      this.busy = true
      this.status = `Reading ${file.name} …`
      try {
        const pkg = markRaw(await loadPackage(file))
        this.pkg = pkg
        this.status = `Loaded ${pkg.kind.toUpperCase()} — "${pkg.title}" — ${pkg.items.length} item(s). Press Start.`
        this.pushLog(`Parsed ${pkg.kind} package: ${pkg.items.length} item(s).`)
      } catch (e) {
        this.error = e.message || String(e)
        this.pushLog('Error: ' + this.error)
        this.status = 'Could not read that file.'
      } finally {
        this.busy = false
      }
    },
    async start() {
      if (!this.pkg) return
      this.busy = true
      this.error = ''
      try {
        await servePackage(this.pkg)
        this.pushLog(this.pkg.files.length ? `Served ${this.pkg.files.length} package files via /pkgfs.` : 'Self-contained item (no files to serve).')
        this.index = 0
        // The player mounts now (v-if="started"); its notifyQti3PlayerReady
        // handler performs the initial item load. Subsequent items load via
        // next()/prev(). This avoids a double-load race on the first item.
        this.started = true
        // For test packages, spin up the isolated test-outcome engine.
        // (it consumes Amp-up.io item state, so only with that player).
        if (this.pkg.kind === 'test' && this.engine === 'ampup') {
          this.testEngine = createTestEngine({
            onPlayerReady: (p) => this.onTestPlayerReady(p),
            onTestReady: (t) => this.onTestReady(t),
            onEnd: (d) => this.onTestEndAttempt(d)
          })
        }
      } catch (e) {
        this.error = e.message || String(e)
        this.pushLog('Start failed: ' + this.error)
      } finally {
        this.busy = false
      }
    },
    onPlayerReady(player) {
      this.player = player
      this.pushLog('Item player ready.')
      if (this.started && this.current) this.loadCurrent()
    },
    // ---- player choice ----
    async choosePlayer(name) {
      this.showXml = false
      if (name === this.engine) return
      const restart = this.started
      // Saved item state is player-specific, so a switch starts the attempt afresh.
      if (this.testEngine) { this.testEngine.destroy(); this.testEngine = null }
      this.started = false; this.player = null; this.itemReady = false; this.index = 0
      this.lastResult = null; this.states = {}; this.error = ''
      this.testPlayer = null; this.testStructure = {}; this.testOutcome = null
      this.engine = name
      localStorage.setItem(PLAYER_KEY, name)
      this.pushLog(`Player: ${name === 'cito' ? 'Cito' : 'Amp-up.io'}${restart ? ' (restarted, responses cleared)' : ''}.`)
      if (restart) { await this.$nextTick(); await this.start() }
    },
    onCitoFrame(ev) {
      const host = ev.target.contentWindow.citoHost
      if (!host) { this.error = 'The Cito frame did not start; see the browser console.'; return }
      host.setHandlers({
        ready: () => this.onItemReady(),
        log: (m) => this.pushLog(m),
        resize: (h) => { this.citoHeight = Math.max(320, Math.ceil(h) + 24) }
      })
      this.onPlayerReady(markRaw(host))
    },
    loadCurrent() {
      if (!this.player || !this.current) return
      if (this.engine === 'cito') return this.loadCurrentCito()
      this.itemReady = false
      this.lastResult = null
      const saved = this.states[this.current.identifier]
      const cfg = {
        guid: `${this.pkg.id}~~${this.current.identifier}`,
        pnp: DEFAULT_PNP,
        status: 'interacting',
        sessionControl: { max_attempts: 0, show_feedback: false, validate_responses: false }
      }
      if (saved) cfg.state = saved // restore the previously entered response
      try {
        this.player.loadItemFromXml(this.current.xml, cfg)
        this.pushLog(`Loading item ${this.index + 1}/${this.count}: ${this.current.identifier}${saved ? ' (restored)' : ''}`)
      } catch (e) {
        this.error = 'loadItemFromXml: ' + (e.message || e)
        this.pushLog(this.error)
      }
    },
    loadCurrentCito() {
      this.itemReady = false
      this.lastResult = null
      const saved = this.states[this.current.identifier]
      try {
        const itemUrl = this.pkg.files.length ? this.pkg.base + this.current.href : null
        const stimuli = (this.current.stimuli || []).map((s) => ({ identifier: s.identifier, url: s.url, error: s.error, note: s.note }))
        this.player.load(this.current.xml, { itemUrl, saved, stimuli })
        this.pushLog(`Loading item ${this.index + 1}/${this.count}: ${this.current.identifier}${saved ? ' (restored)' : ''}`)
      } catch (e) {
        this.error = 'Cito load: ' + (e.message || e)
        this.pushLog(this.error)
      }
    },
    onItemReady() {
      this.itemReady = true
      this.pushLog('Item rendered.')
      if (this.engine === 'cito') return // the Cito frame handles stimuli itself
      const item = this.current
      this.$nextTick(() => {
        const el = this.$refs.player && this.$refs.player.$el
        if (!el || item !== this.current) return
        for (const m of renderStimuli(el, item.stimuli)) this.pushLog(m)
      })
    },
    // Save the current item's state (its responses) before navigating away.
    captureCurrent() {
      if (this.engine === 'cito') {
        const state = this.itemReady && this.player && this.current ? this.player.getState() : null
        if (state) { this.states[this.current.identifier] = state; this.pushLog(`Saved state for ${this.current.identifier}.`) }
        return Promise.resolve(state)
      }
      return new Promise((resolve) => {
        if (!this.player || !this.itemReady || !this.current) return resolve(null)
        this._suspendResolve = resolve
        try { this.player.suspendAttempt('navigation') }
        catch (e) { this.pushLog('suspend: ' + e.message); this._suspendResolve = null; resolve(null) }
      })
    },
    onSuspend(data) {
      const state = (data && data.state) || data
      if (this.current && state) {
        this.states[this.current.identifier] = state
        this.pushLog(`Saved state for ${this.current.identifier}.`)
      }
      if (this._suspendResolve) { const r = this._suspendResolve; this._suspendResolve = null; r(state) }
    },
    onEndAttempt(data) {
      const state = (data && data.state) || {}
      const playerResp = state.responseVariables || data?.responseVariables || []
      const outcome = state.outcomeVariables || data?.outcomeVariables || (Array.isArray(data) ? data : null)
      // Merge with any persisted response: the player omits an untouched,
      // restored response from endAttempt, but the saved state still holds it.
      const saved = this.current && this.states[this.current.identifier]
      const savedResp = (saved && saved.responseVariables) || []
      const map = new Map()
      for (const r of savedResp) map.set(r.identifier, r)
      for (const r of playerResp) map.set(r.identifier, r) // live values win
      const response = [...map.values()]
      this.lastResult = { response, outcome }
      // Keep the scored state so the response persists if the user navigates.
      if (this.current && (state.responseVariables || state.outcomeVariables)) this.states[this.current.identifier] = state
      this.pushLog('End attempt — response + outcomes captured.')
    },
    onAlert(e) { this.pushLog('Alert: ' + (e && (e.text || e.message || JSON.stringify(e)))) },

    // ---- test-level outcome aggregation (qti3-test-vue3) ----
    onTestPlayerReady(player) {
      this.testPlayer = player
      try {
        player.loadTestFromXml(this.pkg.testXml, { guid: this.pkg.id, pnp: DEFAULT_PNP })
        this.pushLog('Test engine: loading assessmentTest…')
      } catch (e) { this.pushLog('loadTestFromXml: ' + e.message) }
    },
    onTestReady(test) {
      // Walk parts → sections → item refs to map each item to its (part, section).
      const map = {}
      try {
        for (const part of test.getTestParts() || []) {
          const partId = part.getIdentifier()
          for (const section of part.getSections() || []) {
            const sectionId = section.getIdentifier()
            const itemsMap = section.getSectionItemsMap ? section.getSectionItemsMap() : null
            if (itemsMap && itemsMap.forEach) itemsMap.forEach((ref, key) => {
              const itemId = (ref.getIdentifier && ref.getIdentifier()) || key
              map[itemId] = { part: partId, section: sectionId }
            })
          }
        }
        this.testStructure = map
        this.pushLog(`Test engine ready: ${Object.keys(map).length} item ref(s) mapped to sections.`)
      } catch (e) { this.pushLog('test structure walk: ' + e.message) }
    },
    async submitTest() {
      if (!this.testPlayer) { this.pushLog('Test engine not ready.'); return }
      this.testBusy = true
      try {
        await this.captureCurrent() // save the item currently on screen
        let fed = 0
        for (const [itemId, state] of Object.entries(this.states)) {
          const loc = this.testStructure[itemId]
          if (!loc) { this.pushLog(`No section mapping for item ${itemId} — skipped.`); continue }
          this.testPlayer.setTestStateItemState(loc.part, loc.section, itemId, state)
          fed++
        }
        this.pushLog(`Fed ${fed} item state(s) to the test engine; running outcome processing…`)
        this.testPlayer.endAttempt('submit')
      } catch (e) { this.pushLog('submitTest: ' + e.message) }
      finally { this.testBusy = false }
    },
    onTestEndAttempt(data) {
      this.testOutcome = (data && data.state && data.state.outcomeVariables) || data?.outcomeVariables || data
      this.pushLog('Test outcome processing complete.')
    },
    async score() {
      if (!this.player) return
      if (this.engine === 'cito') {
        try {
          this.lastResult = this.player.score()
          this.states[this.current.identifier] = this.player.getState()
          this.pushLog('Response processing run; variables captured.')
        } catch (e) { this.pushLog('score: ' + e.message) }
        return
      }
      try { this.player.endAttempt('score') } catch (e) { this.pushLog('endAttempt: ' + e.message) }
    },
    async next() { if (this.index < this.count - 1) { await this.captureCurrent(); this.index++; this.loadCurrent() } },
    async prev() { if (this.index > 0) { await this.captureCurrent(); this.index--; this.loadCurrent() } },
    reset() {
      if (this.testEngine) { this.testEngine.destroy(); this.testEngine = null }
      this.pkg = null; this.index = 0; this.started = false; this.player = null
      this.itemReady = false; this.lastResult = null; this.states = {}; this.error = ''
      this.testPlayer = null; this.testStructure = {}; this.testOutcome = null
    }
  }
}
</script>

<template>
  <div class="wrap">
    <header>
      <h1>apenutmize QTI 3 package previewer <small class="ver">v{{ appVersion }}</small></h1>
      <p class="sub">Amp-up.io or Cito item player · in-browser package serving · items &amp; tests</p>
    </header>

    <section class="bar">
      <label class="file">
        <input type="file" accept=".xml,.zip" @change="onFile" />
        <span>Choose item .xml / item .zip / test .zip</span>
      </label>
      <div class="viewtoggle" role="radiogroup" aria-label="View">
        <label><input type="radio" name="player" value="ampup" :checked="!showXml && engine === 'ampup'" :disabled="busy" @change="choosePlayer('ampup')" /><span>Amp-up.io</span></label>
        <label><input type="radio" name="player" value="cito" :checked="!showXml && engine === 'cito'" :disabled="busy" @change="choosePlayer('cito')" /><span>Cito</span></label>
        <label><input type="radio" name="player" value="xml" :checked="showXml" :disabled="busy" @change="showXml = true" /><span>XML</span></label>
      </div>
      <button :disabled="!pkg || busy || started" @click="start">▶ Start</button>
      <button v-if="started" class="ghost" @click="reset">Reset</button>
      <span v-if="busy" class="spin">working…</span>
    </section>

    <p class="status" :class="{ err: error }">{{ error || status }}</p>

    <section v-if="pkg" class="meta">
      <span class="chip" :class="pkg.kind">{{ pkg.kind }}</span>
      <strong>{{ pkg.title }}</strong>
      <span class="dim">· {{ count }} item(s) · {{ pkg.files.length }} files</span>
    </section>

    <p v-if="showXml && !pkg" class="dim">Load an item or package to see its XML.</p>
    <XmlViewer v-if="showXml && pkg && !started" :pkg="pkg" :current="current" />

    <section v-if="started" class="runner">
      <div class="nav" v-if="count > 1">
        <button class="ghost" :disabled="index === 0" @click="prev">‹ Prev</button>
        <span>
          Item {{ index + 1 }} / {{ count }} — {{ current && current.identifier }}
          <span v-if="current && states[current.identifier]" class="saved" title="A saved response will be restored for this item">● saved</span>
        </span>
        <button class="ghost" :disabled="index === count - 1" @click="next">Next ›</button>
      </div>

      <XmlViewer v-if="showXml" :pkg="pkg" :current="current" />
      <div class="playerbox" v-show="!showXml">
        <iframe
          v-if="engine === 'cito'"
          class="citoframe"
          src="/cito.html"
          title="Cito item player"
          :style="{ height: citoHeight + 'px' }"
          @load="onCitoFrame"
        />
        <Qti3Player
          v-else
          ref="player"
          :container-class="'qti3-player-container-fluid'"
          :container-padding-class="'qti3-player-container-padding-2'"
          :color-class="'qti3-player-color-default'"
          suppress-alert-messages
          @notifyQti3PlayerReady="onPlayerReady"
          @notifyQti3ItemReady="onItemReady"
          @notifyQti3EndAttemptCompleted="onEndAttempt"
          @notifyQti3SuspendAttemptCompleted="onSuspend"
          @notifyQti3ItemAlertEvent="onAlert"
        />
      </div>

      <div class="actions" v-show="!showXml">
        <button @click="score" :disabled="!itemReady">Score / End attempt</button>
        <button v-if="pkg.kind === 'test' && engine === 'ampup'" class="ghost" @click="submitTest" :disabled="testBusy || !testPlayer">
          Submit test → aggregate outcomes
        </button>
        <span v-if="pkg.kind === 'test' && engine === 'cito'" class="dim"> Test-level outcomes are only aggregated with the Amp-up.io player.</span>
      </div>

      <div v-if="lastResult" class="result">
        <h4>Item response variables</h4>
        <pre>{{ lastResult.response ? JSON.stringify(lastResult.response, null, 2) : '(none reported)' }}</pre>
        <h4>Item outcome variables</h4>
        <pre>{{ JSON.stringify(lastResult.outcome, null, 2) }}</pre>
      </div>

      <div v-if="testOutcome" class="result test">
        <h4>Test-level outcome variables (aggregated)</h4>
        <pre>{{ JSON.stringify(testOutcome, null, 2) }}</pre>
      </div>
    </section>

    <details class="logwrap" open>
      <summary>Activity log</summary>
      <pre class="log">{{ log.join('\n') }}</pre>
    </details>

    <footer class="foot">
      <p>apenutmize QTI 3 package previewer v{{ appVersion }} · MIT licence ·
        <a href="https://github.com/apenutmize/qti-package-previewer" target="_blank" rel="noopener noreferrer">Source on GitHub</a>.
        Built with open source components:</p>
      <ul>
        <li v-for="c in components" :key="c.name">
          <a :href="c.url" target="_blank" rel="noopener noreferrer">{{ c.title }}</a>
          <span class="dim">{{ ' — ' + c.name + ' ' + c.version + ' · ' + c.license }}</span>
        </li>
      </ul>
      <p class="dim">Not affiliated with Amp-up.io, Cito or the other projects. Their licences apply to their components.
        <a href="/third-party-notices.html" target="_blank">Third-party notices and licences</a></p>
    </footer>
  </div>
</template>

<style>
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body { margin: 0; }
.wrap { max-width: 1000px; margin: 0 auto; padding: 20px 16px 60px;
  font: 15px/1.5 system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
header h1 { margin: 0 0 2px; font-size: 1.4rem; }
.sub { margin: 0 0 16px; color: #6b7280; font-size: .85rem; }
.bar { display: flex; gap: 12px; align-items: center; flex-wrap: wrap;
  padding: 14px; border: 1px solid #e5e7eb; border-radius: 12px; background: #fafafa; }
.file { position: relative; display: inline-flex; align-items: center; gap: 8px;
  padding: 8px 12px; border: 1px dashed #9ca3af; border-radius: 8px; cursor: pointer; background: #fff; }
.file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
button { padding: 8px 14px; border: 1px solid #2563eb; background: #2563eb; color: #fff;
  border-radius: 8px; cursor: pointer; font: inherit; }
button:disabled { opacity: .45; cursor: not-allowed; }
button.ghost { background: #fff; color: #2563eb; }
.spin { color: #6b7280; font-size: .85rem; }
.status { margin: 14px 2px; color: #374151; }
.status.err { color: #b91c1c; font-weight: 600; white-space: pre-wrap; }
.meta { display: flex; gap: 10px; align-items: center; margin: 8px 2px 16px; }
.chip { text-transform: uppercase; font-size: .7rem; letter-spacing: .06em; font-weight: 700;
  padding: 3px 8px; border-radius: 999px; color: #fff; }
.chip.item { background: #0ea5e9; } .chip.test { background: #7c3aed; }
.dim { color: #6b7280; }
.runner { margin-top: 10px; }
/* The Amp-up.io stylesheet adds label margins, which would break the row. */
.bar > *, .viewtoggle label { margin: 0; }
/* …and makes every radiogroup a full-width block. */
.bar .viewtoggle { width: auto; }
.viewtoggle { display: inline-flex;border: 1px solid #2563eb; border-radius: 8px; overflow: hidden; background: #fff; }
.viewtoggle label { position: relative; display: flex; cursor: pointer; }
.viewtoggle label + label { border-left: 1px solid #2563eb; }
.viewtoggle input { position: absolute; opacity: 0; pointer-events: none; }
.viewtoggle span { padding: 8px 14px; color: #2563eb; }
.viewtoggle input:checked + span { background: #2563eb; color: #fff; }
.viewtoggle input:focus-visible + span { outline: 2px solid #f59e0b; outline-offset: -3px; }
.viewtoggle input:disabled + span { opacity: .45; cursor: not-allowed; }
.citoframe { display: block; width: 100%; border: 0; background: #fff; }
.nav { display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 8px 12px; background: #f3f4f6; border-radius: 8px; margin-bottom: 10px; font-size: .9rem; }
.playerbox { border: 1px solid #e5e7eb; border-radius: 12px; padding: 4px; min-height: 240px; background: #fff; }
.actions { margin: 12px 0; }
.result { background: #0b1020; color: #d1fae5; padding: 12px 14px; border-radius: 8px; overflow: auto; font-size: .8rem; }
.result.test { background: #0b1a14; }
.result.test h4 { color: #6ee7b7; }
.hidden-engine { position: absolute; width: 0; height: 0; overflow: hidden; visibility: hidden; }
.result h4 { margin: 6px 0 2px; color: #93c5fd; font-size: .78rem; text-transform: uppercase; letter-spacing: .05em; }
.result pre { margin: 0 0 8px; white-space: pre-wrap; word-break: break-word; }
/* Shared stimulus beside the item body; stacked on narrow screens. */
.qv-has-stimulus { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 0 24px; align-items: start; }
.qv-has-stimulus > * { grid-column: 1 / -1; }
.qv-has-stimulus > qti-assessment-stimulus-ref,
.qv-has-stimulus > .qti-assessment-stimulus-ref { display: block; grid-column: 1; }
.qv-has-stimulus > .qti-item-body { grid-column: 2; }
@media (max-width: 700px) {
  .qv-has-stimulus { display: block; }
}
.ver { font-size: .55em; font-weight: 500; color: #6b7280; margin-left: 4px; }
.foot { margin-top: 28px; padding-top: 14px; border-top: 1px solid #e5e7eb; font-size: .82rem; color: #374151; }
.foot p { margin: 4px 0; }
.foot ul { margin: 6px 0; padding-left: 20px; columns: 2; column-gap: 28px; }
.foot li { break-inside: avoid; }
.foot a { color: #2563eb; }
.saved { color: #10b981; font-size: .72rem; font-weight: 700; margin-left: 6px; }
.logwrap { margin-top: 22px; }
.log { background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 10px;
  max-height: 200px; overflow: auto; font-size: .78rem; color: #374151; }
@media (prefers-color-scheme: dark) {
  .bar { background: #111827; border-color: #374151; }
  .file { background: #0b1220; border-color: #4b5563; }
  .nav { background: #111827; } .playerbox { background: #fff; }
  .log { background: #0b1220; border-color: #374151; color: #cbd5e1; }
  .status { color: #cbd5e1; } .sub, .dim { color: #9ca3af; }
}
</style>
