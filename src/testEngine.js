import { createApp } from 'vue'
import Qti3Test from 'qti3-test-vue3'

/**
 * The qti3-test-vue3 plugin registers its outcome-declaration / outcome-processing
 * components ONLY when `qti-assessment-item` is NOT already registered on the app
 * (it assumes the item player provided the shared components otherwise). Since our
 * main app installs qti3-item-player-vue3, we must mount the test engine in its OWN
 * Vue app — with only qti3-test-vue3 — so it registers the full component set and
 * binds outcome declarations to the test store. This runs headless (no item UI).
 *
 * handlers: { onPlayerReady(player), onTestReady(test), onEnd(data) }
 * returns:  { destroy() }
 */
export function createTestEngine(handlers) {
  const host = document.createElement('div')
  host.setAttribute('data-qti-test-engine', '')
  host.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;visibility:hidden'
  document.body.appendChild(host)

  const Root = {
    methods: {
      hReady(p) { handlers.onPlayerReady && handlers.onPlayerReady(p) },
      hTestReady(t) { handlers.onTestReady && handlers.onTestReady(t) },
      hEnd(d) { handlers.onEnd && handlers.onEnd(d) }
    },
    template: `<Qti3Test
      @notifyQti3TestPlayerReady="hReady"
      @notifyQti3TestReady="hTestReady"
      @notifyQti3TestEndAttemptCompleted="hEnd" />`
  }

  const app = createApp(Root)
  app.use(Qti3Test)
  app.mount(host)

  return {
    destroy() {
      try { app.unmount() } catch (e) { /* ignore */ }
      host.remove()
    }
  }
}
