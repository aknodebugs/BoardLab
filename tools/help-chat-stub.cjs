// Nur für das Hilfebild „Assistent": stellt dem Chatfenster den Zustand „mit dem Claude-Abo angemeldet" bereit,
// damit das Bild das bereite Fenster mit den Vorschlägen zeigt. Es wird kein Gespräch geführt und nichts gesendet.
const { contextBridge } = require('electron')
contextBridge.exposeInMainWorld('boardlab', {
  chat: {
    status: async () => ({ found: true, loggedIn: true, subscription: true, method: 'claude.ai' }),
    login: async () => true, send: async () => false, stop: async () => {}, onEvent: () => () => {}
  },
  live: { onRequest: () => () => {}, reply: () => {} }
})
