// Falsche Werte und Typen an fertigen Platinen: Fünf Platinen werden aus einem Wunsch gebaut und sind „bestellfertig". Je Fall wird ein Wert
// oder Typ geändert.
//   schlecht  darf nicht „bestellfertig" bleiben, und der Befund muss Bauteil, Istwert und Sollbereich nennen (nicht nur die Bestellnummer)
//   gut       bleibt „bestellfertig"; hat das Teil keine Nummer in der eingebauten Liste, darf nur die Bestellnummer offen sein
// Danach kleine Schaltungen von Hand, an denen die Regeln einzeln stehen: richtig beschaltet still, falsch beschaltet laut, ohne Angabe „nicht geprüft".
//   npx tsx tests/werte.ts [Teil eines Fallnamens]
import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadProject, saveProject } from '../src/core/edit/project'
import type { Board, Footprint, Pad } from '../src/core/model'
import { designReviewSplit, reviewWaivable, type ReviewFinding } from '../src/core/review/review'
import { addWaiver, makeWaiver } from '../src/core/review/waivers'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { Session } from '../src/mcp/session'
import { registerTools } from '../src/mcp/tools'

process.env.BOARDLAB_LIB ??= join(resolve(fileURLToPath(new URL('.', import.meta.url)), '..'), 'resources', 'grundbibliothek')
process.env.BOARDLAB_LIVE_FILE ??= 'aus'
interface Reply { isError?: boolean; content: { text?: string }[] }
function desk(text?: string) {
  const s = new Session(), t = new Map<string, (a: unknown) => Promise<Reply>>()
  registerTools({ registerTool: (n: string, _: unknown, run: (a: unknown) => Promise<Reply>) => { t.set(n, run); return {} }, server: { setRequestHandler() { /* nicht gebraucht */ }, _requestHandlers: new Map() } } as never, s)
  if (text) s.board = loadProject(text)
  const call = async (n: string, a: Record<string, unknown> = {}) => { const r = await t.get(n)!(a), out = r.content.map(c => c.text ?? '').join('\n'); if (r.isError) throw new Error(`${n}: ${out.slice(0, 300)}`); return out }
  return { s, call }
}
const WISH: Record<string, string> = {
  akku: 'ESP32-C3 mit Li-Ion-Akku, USB-C Laden, I2C-Sensorstecker und Status-LED, 2 Lagen',
  industrie: 'ESP32-S3 an 24 V mit CAN-Bus und RS-485, 2 Lastausgänge je 1 A für Relais, 4 Lagen',
  motor: 'ESP32-S3 mit 2 DC-Motoren 9 V je 1 A, Versorgung 9 V Netzteil, USB-C, 2 Lagen',
  opto: 'ATmega328 mit 12 V Versorgung, 8 Optokoppler-Eingänge, RS-485 und 2 Status-LEDs, 2 Lagen',
  usb: 'ESP32-S3 Sensorplatine mit USB-C, I2C, 3 Status-LEDs und 2 Tastern, 2 Lagen'
}
function build(text: string): Board {
  const d = desk(), answers: Record<string, string> = {}
  for (let k = 0; k < 6; k++) {
    const p = d.s.planDesign({ text, answers } as never) as { open_questions?: { field: string; options?: string[] }[] }; let more = false
    for (const q of p.open_questions ?? []) if (!(q.field in answers) && q.options?.length) { answers[q.field] = q.options[0]; more = true }
    if (!more) break
  }
  d.s.buildDesign({ text, answers, approval: 'confirmed' } as never); return d.s.board!
}

/** Bauteile nach Rolle: Kennbuchstabe, Netze (alle müssen am Bauteil hängen), Muster im Wert. Bezeichner wechseln mit der Zählung im Entwurf. */
type Find = [letter: string, nets: string[], value?: RegExp]
const refsOf = (b: Board, [l, nets, v]: Find): string[] => b.footprints.filter(f => new RegExp(`^${l}\\d`).test(f.ref) && nets.every(n => f.pads.some(p => b.nets[p.net] === n)) && (!v || v.test(f.value))).map(f => f.ref)
type Step = { at: Find; set?: Record<string, unknown>; remove?: boolean; /** nur das erste gefundene Bauteil */ one?: boolean }
type Case = [base: string, name: string, want: 'gut' | 'schlecht' | 'sperrt', says: RegExp[], steps: Step[]]
const set = (at: Find, value: string, lcsc?: string, one?: boolean): Step => ({ at, set: { value, ...(lcsc ? { lcsc } : {}) }, one })

const CASES: Case[] = [
  // ---------- Kanalart ----------
  ['akku', 'P-Kanal-Verpolschutz der Zelle durch N-Kanal ersetzt', 'sperrt', [/AO3400A/, /N-Kanal/, /P-Kanal/], [set(['Q', ['BAT_GATE']], 'AO3400A', 'C20917')]],
  ['akku', 'Zellenschutz: N-Kanal durch P-Kanal ersetzt', 'sperrt', [/AO3401A/, /P-Kanal/, /DW01A/], [set(['Q', ['BP_OD']], 'AO3401A', 'C15127')]],
  ['industrie', 'Schalter nach Masse: N-Kanal durch P-Kanal ersetzt', 'sperrt', [/AO3401A/, /P-Kanal/, /N-Kanal/], [set(['Q', ['LOAD1_N']], 'AO3401A', 'C15127')]],
  ['motor', 'Verpolschutz am Eingang durch N-Kanal ersetzt', 'sperrt', [/AO3400A/, /N-Kanal/], [set(['Q', ['VIN_RAW']], 'AO3400A', 'C20917')]],
  ['akku', 'anderer P-Kanal in SOT-23', 'gut', [], [set(['Q', ['BAT_GATE']], 'AO3407A')]],
  ['akku', 'andere N-Kanal-Typen im Zellenschutz', 'gut', [], [set(['Q', ['BP_D']], 'IRLML6344')]],
  ['industrie', 'Verpolschutz mit vollem Typnamen', 'gut', [], [set(['Q', ['VIN_RAW']], 'SQD50P08-25L_GE3', 'C5334380')]],
  // ---------- Bauform ----------
  ['industrie', 'SOT-23-Transistor auf dem Platz für TO-252', 'schlecht', [/AO3400A/, /SOT-23/, /TO-252/], [set(['Q', ['LOAD1_N']], 'AO3400A', 'C20917')]],
  ['motor', 'TO-252 mit SOT-23-P-Kanal', 'schlecht', [/AO3401A/, /SOT-23/, /TO-252/], [set(['Q', ['VIN_RAW']], 'AO3401A', 'C15127')]],
  ['opto', 'Controller im DIP-Gehäuse auf dem Platz für TQFP', 'schlecht', [/ATmega328P-PU/, /DIP-28/, /TQFP/], [set(['U', ['AVR_RESET']], 'ATmega328P-PU')]],
  ['industrie', 'voller Typname des Transistors', 'gut', [], [set(['Q', ['LOAD1_N']], 'IRLR3636TRPBF', 'C67279')]],
  // ---------- Ladebaustein ----------
  ['akku', 'ISET 100 Ω', 'sperrt', [/100 Ω/, /8,9 A|8900 mA/, /1500 mA|1,5 A/, /590 Ω/], [set(['R', ['ISET']], '100', 'C22775')]],
  ['akku', 'ISET 180 Ω', 'sperrt', [/180 Ω/, /1500 mA|1,5 A/], [set(['R', ['ISET']], '180', 'C22828')]],
  ['akku', 'ISET 20 kΩ', 'schlecht', [/20 kΩ/, /8,9 kΩ/], [set(['R', ['ISET']], '20k', 'C4184')]],
  ['akku', 'TS 1 kΩ', 'schlecht', [/1 kΩ/, /0,075 V|75 mV/, /0,3/, /2,1/], [set(['R', ['TS']], '1k', 'C21190')]],
  ['akku', 'ISET 1,8 kΩ für 500 mA, andere Schreibweise', 'gut', [], [set(['R', ['ISET']], '1,8 kΩ')]],
  ['akku', 'ISET 1,2 kΩ für 740 mA', 'gut', [], [set(['R', ['ISET']], '1k2', 'C22765')]],
  ['akku', 'ISET 3 kΩ für 300 mA', 'gut', [], [set(['R', ['ISET']], '3k', 'C4211')]],
  ['akku', 'TS 8,2 kΩ im erlaubten Fenster', 'gut', [], [set(['R', ['TS']], '8k2', 'C25981')]],
  // ---------- Freilaufdiode des Reglers ----------
  ['industrie', 'Freilaufdiode des Reglers 1N4148W', 'schlecht', [/1N4148W/, /150 mA|0,15 A/, /Schottky/], [set(['D', ['SW']], '1N4148W', 'C81598')]],
  ['industrie', 'Freilaufdiode des Reglers BAT54', 'schlecht', [/BAT54/, /200 mA|0,2 A/, /A/], [set(['D', ['SW']], 'BAT54')]],
  ['industrie', 'Freilaufdiode des Reglers mit Gurtkürzel', 'gut', [], [set(['D', ['SW']], 'SBR8U60P5-7', 'C460954')]],
  // ---------- Schaltfrequenz, Kompensation, Drossel ----------
  ['industrie', 'RT 1 kΩ', 'schlecht', [/1 kΩ/, /100 kHz/, /2500 kHz|2,5 MHz/], [set(['R', ['RT']], '1k', 'C21190')]],
  ['industrie', 'RT 10 MΩ', 'schlecht', [/10 MΩ/, /100 kHz/], [set(['R', ['RT']], '10M')]],
  ['industrie', 'RT 200 kΩ für 500 kHz', 'gut', [], [set(['R', ['RT']], '200k')]],
  ['industrie', 'Kompensation 1 MΩ', 'schlecht', [/1 MΩ/, /kHz|MHz/], [set(['R', ['COMP']], '1M', 'C22935')]],
  ['industrie', 'Kompensation 12 kΩ', 'gut', [], [set(['R', ['COMP']], '12k', 'C22790')]],
  ['opto', 'Drossel 6,8 mH', 'schlecht', [/6,8 ?mH/, /%/], [set(['L', ['SW']], '6,8mH')]],
  ['motor', 'Drossel 4,7 µH', 'gut', [], [set(['L', ['SW']], '4,7µH', 'C354606')]],
  // ---------- Bootstrap, Abblockung, Ausgangskondensatoren ----------
  ['usb', 'Bootstrap 18 pF', 'schlecht', [/18 pF/, /100 nF/], [set(['C', ['BST']], '18p', 'C1647')]],
  ['industrie', 'Bootstrap 18 pF am zweiten Reglertyp', 'schlecht', [/18 pF/, /100 nF/], [set(['C', ['BST']], '18p', 'C1647')]],
  // Diodes DS41326: 100 nF genügen; ab einem Fünftel davon (20 nF) sinkt die Gate-Spannung nur um Zehntelvolt
  ['usb', 'Bootstrap 47 nF', 'gut', [], [set(['C', ['BST']], '47n')]],
  ['motor', 'Bootstrap 220 nF', 'gut', [], [set(['C', ['BST']], '220n')]],
  ['usb', 'Abblockkondensatoren des Moduls 18 pF', 'schlecht', [/U\d/, /18 pF/, /10 nF|100 nF/], [set(['C', ['+3V3', 'GND'], /^(10µF|100n)/], '18p', 'C1647')]],
  ['usb', 'Abblockkondensatoren des Moduls entfernt', 'schlecht', [/U\d/, /mm/, /100 nF/], [{ at: ['C', ['+3V3', 'GND'], /^(10µF|100n)/], remove: true }]],
  ['usb', 'Abblockkondensatoren des Moduls größer', 'gut', [], [set(['C', ['+3V3', 'GND'], /^10µF/], '22µF/25V', 'C45783'), set(['C', ['+3V3', 'GND'], /^100n/], '1µF/50V', 'C15849')]],
  ['akku', 'Ausgangskondensatoren 10 pF', 'schlecht', [/pF/, /µF/], [set(['C', ['+3V3', 'GND'], /^10µF/], '10p')]],
  ['usb', 'Ausgangskondensatoren 18 pF', 'schlecht', [/18 pF|10,1 µF|pF/, /22 µF/], [set(['C', ['+3V3', 'GND'], /^22µF/], '18p', 'C1647'), set(['C', ['+3V3', 'GND'], /^10µF/], '100n', 'C14663')]],
  // ---------- Regler mit falscher Ausführung ----------
  ['akku', 'einstellbarer Regler ohne Teiler', 'schlecht', [/TPS63000/, /0,5 V/], [set(['U', ['VINA']], 'TPS63000DRCR')]],
  ['akku', 'VINA-Filter 100 kΩ', 'schlecht', [/100 kΩ/, /100 Ω/, /V/], [set(['R', ['VINA']], '100k', 'C25803')]],
  ['akku', 'VINA-Filter 47 Ω', 'gut', [], [set(['R', ['VINA']], '47', 'C23182')]],
  // ---------- Optokoppler ----------
  ['opto', 'Vorwiderstand 100 Ω an 12 V', 'schlecht', [/100 Ω/, /mA/, /50 mA/], [set(['R', ['DI1_IN']], '100', 'C22775')]],
  ['opto', 'Vorwiderstand 20 Ω an 12 V', 'schlecht', [/20 Ω/, /mA/, /50 mA/], [set(['R', ['DI1_IN']], '20')]],
  ['opto', 'Vorwiderstand 100 kΩ: schaltet nie', 'schlecht', [/100 kΩ/, /108 µA/], [set(['R', ['DI1_IN']], '100k')]],
  ['opto', 'Pull-up am Ausgang 100 Ω', 'schlecht', [/100 Ω/, /mA/], [set(['R', ['DI1', '+3V3']], '100', 'C22775')]],
  ['opto', 'Vorwiderstand 2,2 kΩ', 'gut', [], [set(['R', ['DI1_IN']], '2k2', 'C17948')]],
  ['opto', 'Vorwiderstand 4,7 kΩ', 'gut', [], [set(['R', ['DI1_IN']], '4k7', 'C17936')]],
  ['opto', 'Pull-up am Ausgang 4,7 kΩ', 'gut', [], [set(['R', ['DI1', '+3V3']], '4k7', 'C23162')]],
  // ---------- Versorgung zu niedrig, Z-Diode ----------
  ['industrie', 'CAN-Treiber für 5 V an 3,3 V', 'schlecht', [/TJA1050/, /3,3 V/, /4,75 V/], [set(['U', ['CANH']], 'TJA1050')]],
  ['industrie', 'Z-Diode 3,3 V am Gate-Treiber', 'schlecht', [/3,3 V/, /4,5 V/], [set(['D', ['LS_VDD']], 'BZT52C3V3')]],
  ['industrie', 'Vorwiderstand der Z-Diode 22 Ω', 'schlecht', [/22 Ω/, /W/], [set(['R', ['LS_VDD']], '22')]],
  ['industrie', 'CAN-Treiber mit vollem Typnamen', 'gut', [], [set(['U', ['CANH']], 'SN65HVD230DR', 'C12084')]],
  // ---------- Busabschluss, Strombegrenzung ----------
  ['industrie', 'CAN-Abschluss 120 kΩ', 'schlecht', [/120 kΩ/, /120 Ω/], [set(['R', ['CANH', 'CAN_TERM']], '120k', 'C25808')]],
  ['industrie', 'CAN-Abschluss 10 Ω', 'schlecht', [/10 Ω/, /120 Ω/], [set(['R', ['CANH', 'CAN_TERM']], '10', 'C22859')]],
  ['motor', 'ILIM 300 kΩ bei 1-A-Motoren', 'schlecht', [/300 kΩ/, /213 mA|0,21 A/, /1 A/], [set(['R', ['ILIM']], '300k', 'C23024')]],
  ['motor', 'ILIM 1 kΩ', 'schlecht', [/1 kΩ/, /15 kΩ/], [set(['R', ['ILIM']], '1k', 'C21190')]],
  ['motor', 'ILIM 47 kΩ für 1,4 A', 'gut', [], [set(['R', ['ILIM']], '47k', 'C25819')]],
  ['motor', 'ILIM 27 kΩ für 2,4 A', 'gut', [], [set(['R', ['ILIM']], '27k', 'C22967')]]
]

const NUMBER = /LCSC|Bestellnummer/
interface Row { base: string; name: string; ok: boolean; text: string }
async function run(base: string, only?: string): Promise<Row[]> {
  const out: Row[] = [], b0 = build(WISH[base]), text = saveProject(b0), put = (name: string, ok: boolean, t: string) => out.push({ base, name, ok, text: t })
  const judge = async (d: ReturnType<typeof desk>) => JSON.parse(await d.call('release_check')) as { verdict: string; blockers: string[]; open_points: string[] }
  if (!only) { const r = await judge(desk(text)); put('unverändert', r.verdict === 'bestellfertig', `${r.verdict} ${[...r.blockers, ...r.open_points].join(' | ')}`) }
  for (const [on, name, want, says, steps] of CASES) {
    if (on !== base || only && !name.toLowerCase().includes(only)) continue
    try {
      const d = desk(text)
      for (const s of steps) {
        const all = refsOf(b0, s.at), refs = s.one ? all.slice(0, 1) : all; if (!refs.length) throw new Error(`kein Bauteil für ${s.at.join(' ')}`)
        await d.call(s.remove ? 'schematic_apply' : 'set_part_fields', s.remove ? { remove: refs } : { refs, ...s.set })
      }
      if (steps.some(s => s.remove)) await d.call('route_all', {})
      const r = await judge(d), said = [...r.blockers, ...r.open_points], real = said.filter(x => !NUMBER.test(x)), sp = designReviewSplit(d.s.board!), refs = steps.flatMap(s => refsOf(b0, s.at))
      const full = (f: ReviewFinding) => `${f.title} ${f.detail}`, hit = sp.open.find(f => (f.severity === 'error' || f.severity === 'warn') && says.every(re => re.test(full(f))))
      if (want === 'gut') { put(name, r.verdict === 'bestellfertig' || !real.length, `${r.verdict}${said.length ? ' – ' + said.join(' | ').slice(0, 300) : ''}`); continue }
      const verdict = want === 'sperrt' ? r.verdict === 'nicht fertig' : r.verdict !== 'bestellfertig'
      // Jeder Befund braucht einen Ausweg: Eine Warnung lässt sich mit Begründung freigeben, danach steht sie nicht mehr offen da
      let way = true
      if (hit?.severity === 'warn') { const w = { ...d.s.board!, waivers: addWaiver(d.s.board!.waivers, makeWaiver(reviewWaivable(hit), 'so gewollt, am Muster gemessen')) }; way = !designReviewSplit(w).open.some(f => f.rule === hit.rule && f.title === hit.title) }
      const names = !!hit && (hit.refs ?? []).some(x => refs.includes(x) || steps.some(s => s.remove)) && real.some(x => (hit.refs ?? []).some(q => x.includes(q)))
      put(name, verdict && names && way && (want !== 'sperrt' || hit!.severity === 'error'), `${r.verdict} – ${hit ? `${hit.severity} ${hit.rule}: ${hit.title}` : `Befund mit ${says.join(' ')} fehlt; gemeldet: ${said.join(' | ').slice(0, 260)}`}${hit && !names ? ' (Bauteil fehlt im Urteil)' : ''}${way ? '' : ' (lässt sich nicht freigeben)'}`)
    } catch (e) { put(name, false, (e as Error).message.slice(0, 300)) }
  }
  return out
}

const teil = process.argv.indexOf('--teil'), only = teil < 0 ? process.argv[2]?.toLowerCase() : process.argv[teil + 2]
if (teil >= 0) { for (const r of await run(process.argv[teil + 1], only)) process.stdout.write('@@' + JSON.stringify(r) + '\n'); process.exit(0) }
let failed = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) failed++ }

const bases = Object.keys(WISH).filter(b => !only || CASES.some(c => c[0] === b && c[1].toLowerCase().includes(only)))
await Promise.all(bases.map(base => new Promise<void>(done => {
  const p = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url), '--teil', base, ...(only ? [only] : [])], { stdio: ['ignore', 'pipe', 'pipe'] }); let s = ''
  for (const o of [p.stdout, p.stderr]) o.setEncoding('utf8').on('data', (x: string) => { s += x })
  p.on('close', code => { const l = s.split('\n'); console.log(`\nPlatine ${base}`); if (code) ok(false, `Prüflauf abgebrochen (${code}): ${s.slice(-500)}`); for (const x of l.filter(q => q.startsWith('@@'))) { const r = JSON.parse(x.slice(2)) as Row; ok(r.ok, `${r.name}: ${r.text}`) } done() })
})))
const goods = CASES.filter(c => c[2] === 'gut').length
console.log(`\n${CASES.length} Änderungen, davon ${goods} gute`)

// ---------------------------------------------------------------- Regeln einzeln, ohne Schaltplan und ohne Wunsch
if (!only) {
  type P = [ref: string, value: string, lib: string, pads: Record<string, string>, pins?: string]
  /** pins: Pinnamen in der Reihenfolge der Pads; lib: Footprintname; alles im Raster von 3 mm */
  const small = (parts: P[]): Board => {
    const b = emptyBoard('klein', 80, 60); b.nets = ['', ...new Set(parts.flatMap(p => Object.values(p[3])).filter(Boolean))]
    parts.forEach(([ref, value, lib, pads, pins], k) => {
      const names = pins?.split(' ') ?? [], at = { x: 6 + 3 * (k % 8), y: 6 + 3 * Math.floor(k / 8) }
      const ps = Object.entries(pads).map(([num, net], i): Pad => ({ num, type: 'smd', shape: 'rect', at: { x: at.x + i * 0.3, y: at.y }, local: { x: i * 0.3, y: 0 }, ...(names[i] ? { pin: names[i] } : {}), size: { x: 0.2, y: 0.5 }, rot: 0, layers: ['F.Cu'], net: Math.max(0, b.nets.indexOf(net)) } as unknown as Pad))
      b.footprints.push({ ref, value, lib, at, rot: 0, side: 'top', pads: ps, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false } as unknown as Footprint)
    })
    return b
  }
  const found = (b: Board, rule: string) => designReviewSplit(b).open.filter(f => f.rule === rule && (f.severity === 'warn' || f.severity === 'error'))
  const open = (b: Board, re: RegExp) => designReviewSplit(b).open.some(f => f.rule === 'review-offen' && re.test(f.detail))
  const R = 'Resistor_SMD:R_0603_1608Metric', C = 'Capacitor_SMD:C_0603_1608Metric', T = 'Package_TO_SOT_SMD:SOT-23', D = 'Diode_SMD:D_SMA', GSD = 'G S D'
  console.log('\nKanalart')
  const low = (q: string): P[] => [['Q1', q, T, { 1: 'G', 2: 'GND', 3: 'OUT' }, GSD], ['R1', '10k', R, { 1: 'G', 2: 'GND' }], ['J1', 'Last', 'TerminalBlock:TerminalBlock_1x02', { 1: '+12V', 2: 'OUT' }], ['U1', 'ESP32-C3', 'x:QFN', { 1: '+3V3', 2: 'GND', 3: 'G' }, 'VDD GND IO4']]
  ok(!found(small(low('AO3400A')), 'fet-channel').length && found(small(low('AO3401A')), 'fet-channel').length === 1, 'Schalter nach Masse: N-Kanal still, P-Kanal gemeldet')
  const high = (q: string): P[] => [['Q1', q, T, { 1: 'G', 2: '+12V', 3: 'OUT' }, GSD], ['R1', '10k', R, { 1: 'G', 2: '+12V' }], ['Q2', '2N7002', T, { 1: 'EN', 2: 'GND', 3: 'G' }, GSD], ['R2', '10k', R, { 1: 'EN', 2: 'GND' }], ['J1', 'Last', 'TerminalBlock:TerminalBlock_1x02', { 1: 'OUT', 2: 'GND' }]]
  ok(!found(small(high('AO3407A')), 'fet-channel').length && found(small(high('AO3400A')), 'fet-channel').length === 1, 'Schalter an Plus: P-Kanal still, N-Kanal gemeldet')
  // Pegelwandler mit N-Kanal: Gate fest an 3,3 V, Source an der Leitung mit der kleineren Spannung
  ok(!found(small([['Q1', 'BSS138', T, { 1: '+3V3', 2: 'SDA', 3: 'SDA_5V' }, GSD], ['R1', '4k7', R, { 1: 'SDA', 2: '+3V3' }], ['R2', '4k7', R, { 1: 'SDA_5V', 2: '+5V' }], ['J1', 'I2C', 'x:PinHeader_1x04', { 1: '+5V', 2: 'GND', 3: 'SDA_5V' }]]), 'fet-channel').length, 'Pegelwandler mit N-Kanal: still')
  ok(!found(small([['Q1', 'AO3401A', T, { 1: 'G', 2: 'GND', 3: '-12V' }, GSD], ['R1', '10k', R, { 1: 'G', 2: 'GND' }], ['J1', 'Last', 'TerminalBlock:TerminalBlock_1x02', { 1: '-12V', 2: 'GND' }]]), 'fet-channel').length, 'P-Kanal vor einer negativen Spannung: still')
  // Verpolschutz in der Masseleitung: N-Kanal, Gate über einen Widerstand an Plus
  ok(!found(small([['Q1', 'AO3400A', T, { 1: 'G', 2: 'GND', 3: 'MINUS' }, GSD], ['R1', '10k', R, { 1: 'G', 2: '+12V' }], ['J1', 'Netz', 'TerminalBlock:TerminalBlock_1x02', { 1: '+12V', 2: 'MINUS' }]]), 'fet-channel').length, 'N-Kanal als Verpolschutz in der Masseleitung: still')
  console.log('Bauform')
  ok(!found(small([['Q1', 'BSS138', 'Package_TO_SOT_SMD:SOT-323_SC-70', { 1: 'G', 2: 'GND', 3: 'OUT' }, GSD]]), 'part-body').length && !found(small([['Q1', 'IRF540NS', 'Package_TO_SOT_SMD:TO-263-2', { 1: 'G', 2: 'OUT', 3: 'GND' }, 'G D S']]), 'part-body').length, 'gleicher Typ in verwandter Bauform: still')
  ok(!found(small([['Q1', 'XYZ1234', 'Package_TO_SOT_SMD:TO-252-2', { 1: 'G', 2: 'OUT', 3: 'GND' }, 'G D S']]), 'part-body').length, 'unbekannter Typ: keine Behauptung')
  console.log('Optokoppler')
  const opto = (rs: string, inNet: string, up = '10k'): P[] => [['U1', 'PC817', 'Package_DIP:SMDIP-4', { 1: 'A', 2: 'GND', 3: 'GND', 4: 'OUT' }, 'A K E C'], ['R1', rs, R, { 1: inNet, 2: 'A' }], ['R2', up, R, { 1: '+3V3', 2: 'OUT' }], ['J1', 'Eingang', 'TerminalBlock:TerminalBlock_1x02', { 1: inNet, 2: 'GND' }]]
  ok(found(small(opto('100', '+24V')), 'opto-current').length === 1 && !found(small(opto('4k7', '+24V')), 'opto-current').length, '24 V: 100 Ω gemeldet, 4,7 kΩ still')
  ok(!found(small(opto('100', 'SIGNAL')), 'opto-current').length && open(small(opto('100', 'SIGNAL')), /Strom durch die LED des Optokopplers/), 'Signalspannung unbekannt: nicht geprüft, kein Alarm')
  console.log('Regler')
  const buck = (d: P | undefined, cb = '100n', load = '10µF'): P[] => [['U1', 'TPS54331', 'Package_SO:SOIC-8', { 1: 'BOOT', 2: '+12V', 3: '', 4: '', 5: 'FB', 6: '', 7: 'GND', 8: 'PH' }, 'BOOT VIN EN SS VSENSE COMP GND PH'], ['L1', '10µH', 'Inductor_SMD:L_6x6', { 1: 'PH', 2: '+3V3' }], ['C1', cb, C, { 1: 'BOOT', 2: 'PH' }], ['C2', '10µF', C, { 1: '+12V', 2: 'GND' }], ['C3', load, C, { 1: '+3V3', 2: 'GND' }], ['C4', '47µF', C, { 1: '+3V3', 2: 'GND' }], ['R1', '10k', R, { 1: '+3V3', 2: 'FB' }], ['R2', '3k24', R, { 1: 'FB', 2: 'GND' }], ...(d ? [d] : [])]
  const dio = (v: string): P => ['D1', v, D, { 1: 'PH', 2: 'GND' }, 'K A']
  ok(!found(small(buck(dio('SS34'))), 'catch-diode').length && !found(small(buck(dio('B340A'))), 'catch-diode').length, 'Schottky-Dioden für 3 A: still')
  ok(found(small(buck(dio('1N4007'))), 'catch-diode').length === 1 && found(small(buck(dio('1N4148W'))), 'catch-diode').length === 1 && found(small(buck(undefined)), 'catch-diode').length === 1, 'zu langsam, zu klein und gar keine: gemeldet')
  ok(!found(small(buck(dio('SS34'), '47n')), 'boot-cap').length && found(small(buck(dio('SS34'), '100p')), 'boot-cap').length === 1, 'Bootstrap 47 nF still, 100 pF gemeldet')
}
console.log(failed ? `\n${failed} Fehler` : '\nAlles in Ordnung')
process.exit(failed ? 1 : 0)
