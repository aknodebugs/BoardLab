// Nur für die Hilfebilder (tools/help-shots.cjs): stellt der Oberfläche den Hauptprozess mit einem festen Beispielstand bereit.
// Es wird kein Gespräch geführt, nichts geladen, installiert oder gesendet. Der Entwurf ist ein aufgezeichneter echter Lauf
// (tools/help-shots-data.ts); die Wissensbasis zeigt Beispieldaten.
const { contextBridge } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const arg = k => (process.argv.find(a => a.startsWith(`--${k}=`)) ?? '').slice(k.length + 3)
const bild = arg('bild'), daten = arg('daten')
const lies = n => JSON.parse(fs.readFileSync(path.join(daten, n), 'utf8'))
const B = lies('beispiel.json'), off = () => () => {}, is = (...n) => n.includes(bild)
const now = Date.now()

// ---------- Assistent ----------
const wissen = () => {
  const w = B.wissen
  return { stats: { grund: { docs: w.docs, chunks: w.chunks }, hilfe: { docs: w.hilfe, chunks: w.hilfe * 3 }, eigen: { docs: 1, chunks: 1 }, korrektur: { docs: 0, chunks: 0 }, chunks: w.chunks + w.hilfe * 3 + 1 },
    own: [{ id: 'e1', title: 'Hausregeln Layout', source: 'eigen', at: new Date(now - 864e5).toISOString(), chunks: 1 }] }
}

// ---------- Entwurf: aufgezeichneter Lauf ----------
const entwurf = () => {
  if (!bild.startsWith('assistant-entwurf') && !bild.startsWith('assistant-mitdenken')) return null
  const e = lies('entwurf.json')
  if (is('assistant-entwurf')) return { running: false, last: e.last, ask: null, revisable: true }
  const hit = is('assistant-mitdenken', 'assistant-mitdenken-sum') ? e.asks.find(a => a.ask.choose) : is('assistant-entwurf-ask') ? e.asks.find(a => /^So bauen/.test(a.ask.question)) : null
  return hit ? { running: true, last: hit.progress, ask: hit.ask } : null
}

const chat = {
  status: async () => ({ found: true, loggedIn: true, subscription: true, method: 'claude.ai' }),
  send: async () => false, stop: async () => {}, answer: async () => {}, onEvent: off,
  wissenState: async () => wissen(), wissenSearch: async () => [],
  entwurfStart: async () => ({ ok: false }), entwurfAnswer: async () => {}, entwurfStop: async () => {}, entwurfNote: async () => true, entwurfRevise: async () => ({ ok: false }), entwurfOpen: async () => '',
  entwurfState: async () => entwurf(), onEntwurfProgress: off, onEntwurfAsk: off
}

// ---------- Update: die beiden neuesten Versionen aus CHANGELOG.md ----------
const update = () => {
  if (!bild.startsWith('update')) return undefined
  const [neu, alt] = B.versions, MB = 1e6, t = s => now - s * 1000
  const offer = { current: alt.version, version: neu.version, date: '', file: `BoardLab-Setup-${neu.version}.exe`, size: 142 * MB, notes: [neu], url: '' }
  const st = is('update-offer') ? { current: alt.version, phase: 'available', offer, log: [], canInstall: true, auth: 'none' }
    : is('update-done') ? { current: neu.version, phase: 'none', log: [], canInstall: true, auth: 'none', lastCheck: now, justUpdated: { from: alt.version, to: neu.version, notes: [neu], saved: true } }
      : { current: alt.version, phase: 'working', offer, canInstall: true, installAt: 'now', auth: 'none', progress: { received: 62 * MB, total: 142 * MB, speed: 6.4 * MB, eta: 13 },
        steps: [{ id: 'download', state: 'run' }, { id: 'verify', state: 'wait' }, { id: 'save', state: 'wait' }, { id: 'install', state: 'wait' }],
        log: [{ time: t(11), text: `Neue Version ${neu.version} gefunden (142 MB).`, level: 'ok' }, { time: t(10), text: `Lade BoardLab ${neu.version} von GitHub …` }] }
  const s = async () => st
  return { status: s, check: s, start: s, cancel: s, skip: s, unskip: s, install: s, seen: s, runInstaller: async () => '', settings: async () => ({ auto: true, prerelease: false, hasToken: false }), setSettings: async () => ({ settings: { auto: true, prerelease: false, hasToken: false } }), onChange: off, onFlush: off }
}

// ---------- Projekt, das an einem anderen Rechner offen ist (erfundener Rechner und Name) ----------
const project = { attach: async () => ({ host: 'WERKSTATT-PC', user: 'Werkstatt', pid: 1, since: now, opened: now - 42 * 60000 }), save: async () => true, saveAs: async () => null }
const datei = () => { const name = 'Demo Motortreiber.boardlab'; return { name, path: 'D:\\Platinen\\' + name, bytes: new Uint8Array(fs.readFileSync(path.join(daten, name))) } }

// ---------- Sicherung vom letzten Mal ----------
const backup = { read: async slot => slot === 'parked' ? null : { name: 'Demo Motortreiber', time: now - 25 * 60000, text: fs.readFileSync(path.join(daten, 'Demo Motortreiber.boardlab'), 'utf8') }, write: async () => {}, clear: async () => {} }

// ---------- Gemeinsam arbeiten: Claude verlegt im offenen Fenster gerade die Platine des aufgezeichneten Entwurfs ----------
const view = () => {
  const m = { id: 1, who: 'claude-ai', doc: 1, name: 'ESP32-Steuerung', parts: 60, at: now, tool: 'build_design', running: true, step: 'Durchgang 1 von 3, Netz 24V', saved: '', hold: '', stage: 7, away: 0, waiting: 0, joint: 'ja', ...(is('easy-ki') ? { joint: '', tool: 'easyeda_board', step: 'EasyEDA verlegt, 62 %', stage: 0, round: { n: 3, fixed: 4, fresh: 1, open: 7 } } : {}) }
  // EasyEDA: BoardLab sieht zu, ohne Zwischenstände
  if (is('easy-ki')) { let show = () => {}; return { list: async () => [m], onList: off, onBoard: cb => { show = cb; return () => {} }, done: () => {}, send: async () => true, follow: async () => { setTimeout(() => show({ id: 1, doc: 1, text: fs.readFileSync(path.join(daten, 'Entwurf.boardlab'), 'utf8') }), 300) } } }
  return { list: async () => [m], onList: off, onBoard: off, done: () => {}, send: async () => true, follow: async () => {},
    onPeek: cb => { setTimeout(() => cb({ id: 1, base: -1, text: fs.readFileSync(path.join(daten, 'Entwurf.boardlab'), 'utf8') }), 800); return () => {} }, peeked: () => {} }
}

// ---------- EasyEDA: zwei erfundene Projekte; die Platine ist die Beispielplatine in zwei Ständen ----------
const P = 'C:\\Users\\Werkstatt\\Documents\\EasyEDA-Pro\\projects\\', eprj = n => ({ name: n, path: `${P}${n}\\${n}.eprj3` })
let runde = 1
const stand = p => ({ name: 'Motorsteuerung.kicad_pcb', path: p, bytes: new Uint8Array(fs.readFileSync(path.join(daten, `Wechsel ${runde}.kicad_pcb`))) })
const merk = {}
const easy = { status: async () => ({ installed: true, open: [eprj('Motorsteuerung'), eprj('Temperatursensor')], recent: [eprj('Netzteil-24V')] }), open: async p => stand(p), pick: async () => null, front: async () => true, show: async () => null }
const source = { stamp: async () => 's' + runde, read: async p => { runde = 2; return { file: stand(p), stamp: 's2' } }, rounds: async (p, v) => { if (v !== undefined) merk[p] = v; return merk[p] ?? null } }

const u = update()
contextBridge.exposeInMainWorld('boardlab', {
  ...(is('open-lock') ? { initialBoard: async () => datei(), project } : {}),
  ...(is('backup') ? { backup } : {}),
  ...(u ? { update: u } : {}),
  ...(is('claude-live', 'easy-ki') ? { view: view() } : {}),
  ...(is('easy-start', 'easy-finding', 'easy-round') ? { easy, source } : {}),
  // Mehrere Platinen: die drei Beispielplatinen liegen im Datenordner
  ...(is('system', 'system-bench') ? { readBoard: async p => { const name = path.basename(p); return { name, path: p, bytes: new Uint8Array(fs.readFileSync(path.join(daten, name))) } }, system: { times: async l => l.map(() => 1), allow: async () => true, open: async () => null, save: async () => null } } : {}),
  chat, live: { onRequest: off, reply: () => {} }
})
