// Nur für die Hilfebilder (tools/help-shots.cjs): stellt der Oberfläche den Hauptprozess mit einem festen Beispielstand bereit.
// Es wird kein Gespräch geführt, nichts geladen, installiert oder gesendet. Der Entwurf ist ein aufgezeichneter echter Lauf
// (tools/help-shots-data.ts); Rechner, lokale Modelle und Lernstand sind Beispieldaten.
const { contextBridge } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const arg = k => (process.argv.find(a => a.startsWith(`--${k}=`)) ?? '').slice(k.length + 3)
const bild = arg('bild'), daten = arg('daten')
const lies = n => JSON.parse(fs.readFileSync(path.join(daten, n), 'utf8'))
const B = lies('beispiel.json'), off = () => () => {}, is = (...n) => n.includes(bild)
const lokal = is('assistant-local', 'assistant-local-chat', 'assistant-tune', 'assistant-wissen', 'assistant-wissen-chat')
const MODEL = 'qwen3:8b', KEY = 'ollama:' + MODEL, now = Date.now()

// ---------- Assistent ----------
let onEvent = () => {}
const ANTWORT = {
  'assistant-local-chat': { tools: [['set_net_color', { net: 'GND', color: '#3b82f6' }], ['list_nets', { filter: 'GND' }]], text: `Erledigt: GND ist jetzt blau. Das Netz GND hat ${B.gnd} Pads.` },
  'assistant-wissen-chat': { tools: [['search_knowledge', { query: 'LDO oder Schaltregler 12 V auf 3,3 V' }]], text: [
    '**Empfehlung:** Schaltregler (Buck).',
    '**Warum:**\n- Ein LDO setzt (12 V − 3,3 V) · 0,3 A = 2,6 W in Wärme um. Das ist für ein kleines Gehäuse zu viel.\n- Ein Schaltregler mit 85 bis 90 % Wirkungsgrad verliert dabei nur etwa 0,1 bis 0,2 W.',
    '**Wann doch ein LDO:**\n- Bei wenigen Milliampere.\n- Wenn die Eingangsspannung nur knapp über 3,3 V liegt.\n- Als Filter hinter dem Schaltregler für empfindliche Messungen.',
    '**Vor dem Bestellen prüfen:**\n- Eingangsspannung im Datenblatt mit Reserve für Spitzen auf den 12 V.\n- Drossel und Kondensatoren nach Datenblatt, der Schaltkreis so kurz wie möglich.'
  ].join('\n\n') }
}
const send = async () => {
  const a = ANTWORT[bild]; if (!a) return false
  setTimeout(() => {
    onEvent({ type: 'start', session: 'bild', model: MODEL })
    a.tools.forEach(([name, input], i) => { onEvent({ type: 'tool', id: 't' + i, name, input }); onEvent({ type: 'tool_result', id: 't' + i, ok: true, text: 'ok' }) })
    onEvent({ type: 'text', text: a.text }); onEvent({ type: 'done', ok: true, text: '', session: 'bild' })
  }, 50)
  return true
}
const server = { id: 'ollama', name: 'Ollama', base: 'http://127.0.0.1:11434', models: [{ server: 'ollama', name: MODEL, label: MODEL, size: 5.2e9, params: '8B', tools: true }] }

// ---------- Einlernen und Anlernen ----------
const T = B.aufgaben, N = T.length
const tasks = (n, bad, sec) => T.slice(0, n).map(({ id, title }, i) => ({ id, title, ok: !bad.includes(id), ...(bad.includes(id) ? { why: 'falsches Werkzeug gewählt' } : {}), seconds: sec + (i % 4) * 0.3, calls: [] }))
const tune = () => {
  const S = { think: false, temperature: 0.2, profile: 'voll', examples: false }
  const a = tasks(N, ['klasse', 'rechnen', 'ausrichten'], 2.4), b = tasks(7, ['klasse'], 2.1)
  return { key: KEY, model: MODEL, state: 'läuft', variant: 2, variants: 5, variantLabel: 'Weniger Werkzeuge', task: 8, tasks: N, taskTitle: T[7].title, done: N + 7, total: 5 * N, elapsed: 3 * (N + 7), eta: 3 * (4 * N - 7),
    best: { label: 'Grundeinstellung', ok: N - 3, total: N, seconds: 2.8 },
    results: [{ label: 'Grundeinstellung', settings: S, ok: N - 3, total: N, seconds: 2.8, tasks: a }, { label: 'Weniger Werkzeuge', settings: { ...S, profile: 'kompakt' }, ok: 6, total: N, seconds: 2.5, tasks: b }] }
}
const lernen = () => {
  const f = B.wissen.fragen
  return { key: KEY, model: MODEL, mode: 'kurz', state: 'läuft', phase: 'Frage: ' + f[6].q, round: 1, done: 6, total: 48, elapsed: 20, eta: 140, first: { ok: 4, total: 6 }, ok: 5, learnedNow: 1, anchors: 1,
    recent: f.slice(0, 6).map((x, i) => ({ ...x, ok: i !== 4, ...(i === 2 ? { learned: true } : {}), ...(i === 4 ? { why: 'eine Angabe fehlte' } : {}), seconds: 2.1 + i * 0.4 })) }
}
const wissen = () => {
  const w = B.wissen, chunks = w.chunks + w.hilfe * 3 + 1
  return { stats: { grund: { docs: w.docs, chunks: w.chunks }, hilfe: { docs: w.hilfe, chunks: w.hilfe * 3 }, eigen: { docs: 1, chunks: 1 }, korrektur: { docs: 0, chunks: 0 }, chunks, vectors: chunks, anchors: 1, embedModel: 'nomic-embed-text' },
    embedAvailable: true, embedModel: 'nomic-embed-text', own: [{ id: 'e1', title: 'Hausregeln Layout', source: 'eigen', at: new Date(now - 864e5).toISOString(), chunks: 1 }],
    pack: { version: '1', docs: w.docs, quiz: w.quiz }, learned: {}, running: is('assistant-wissen') ? lernen() : null, last: null }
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
  status: async () => ({ found: true, loggedIn: true, subscription: true, method: 'claude.ai', local: lokal ? [server] : [] }),
  login: async () => true, send, stop: async () => {}, answer: async () => {}, onEvent: cb => { onEvent = cb; return () => {} },
  localInfo: async () => B.lokal, localSetup: async () => ({ ok: false }), localCancel: async () => {}, onLocalProgress: off,
  tune: async () => ({ ok: false }), tuneStop: async () => {}, tuneForget: async () => {}, onTuneProgress: off,
  tuneState: async () => ({ running: is('assistant-tune') ? tune() : null, last: null, saved: {} }),
  wissenState: async () => wissen(), wissenSearch: async () => [], onWissenProgress: off, onWissenPull: off,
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
