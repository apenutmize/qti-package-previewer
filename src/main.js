import { createApp } from 'vue'
import Qti3Player from 'qti3-item-player-vue3'
import 'qti3-item-player-vue3/dist/qti3Player.css'
import App from './App.vue'

// Note: qti3-test-vue3 is intentionally NOT installed here. It is mounted in its
// own isolated Vue app (see src/testEngine.js) because its component registration
// conflicts with the item player when both share one app.
createApp(App).use(Qti3Player).mount('#app')
