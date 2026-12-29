// Schaltungsbausteine prüfen (braucht die Bibliothek):  npx tsx tests/blocks.ts [Bibliotheksordner]
import { IO_BLOCKS } from '../src/core/design/io'
import { MODULE_BLOCKS } from '../src/core/design/modules'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { KICAD_FP_DIR, KICAD_SYM_DIR, fpPath, mergeExtends, parseKicadFootprint, parseKicadSymbols, type LibSymbol } from '../src/core/library/kicadLib'
import { BLOCKS, blockPorts, blockSymbols, insertBlock, type BlockPart, type CircuitBlock } from '../src/core/schematic/blocks'
import { buildNetlist, emptySchematic, isPowerDef } from '../src/core/schematic/schematic'
import { emptyBoard, syncToBoard } from '../src/core/schematic/toBoard'
import { footprintBox } from '../src/core/edit/edit'
import { bomLines, lcscOf } from '../src/core/export/jlc'
import { assemblyKind } from '../src/core/export/order'
import { JLC_PART_PRICES } from '../src/core/design/prices.gen'
import { buckHvBlock, revpolBlock, revpolDesign } from '../src/core/design/entry'
import { highSideDesign, highsideBlock, LOAD_CAPS, loadCapBlock, lowsideBlock } from '../src/core/design/loads'
import { escPlugBlock, escPullBlock } from '../src/core/design/esc'
import { busProtectBlock, buttonBlock, inputBlock, inputFeedBlock, preampBlock, protectBlock, pwrledBlock, signalBlock, smaBlock, tvsBlock, vsenseBlock } from '../src/core/design/extras'
import { planDesign } from '../src/core/design/plan'
import { parseRequirements } from '../src/core/design/requirements'
import { availableControllers } from '../src/core/design/controllers'
import { buildFromPlan, planFootprints, planSymbols } from '../src/core/design/build'
import { parseEasyeda, parseLcscPart } from '../src/core/library/online'
import type { Footprint } from '../src/core/model'

/** Rechteck um die Pads (ohne Sperrflächen und Beschriftung) */
const padBox = (f: Footprint) => { const p = f.pads; return [Math.min(...p.map(q => q.at.x - Math.max(q.size.x, q.size.y) / 2)), Math.min(...p.map(q => q.at.y - Math.max(q.size.x, q.size.y) / 2)), Math.max(...p.map(q => q.at.x + Math.max(q.size.x, q.size.y) / 2)), Math.max(...p.map(q => q.at.y + Math.max(q.size.x, q.size.y) / 2))] }
let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const lib = process.argv[2] ?? process.env.BOARDLAB_LIB ?? '../BoardLab-Bibliothek'
if (!existsSync(join(lib, KICAD_SYM_DIR))) { console.log('Bibliothek nicht gefunden – Test übersprungen: ' + lib); process.exit(0) }

const symCache = new Map<string, LibSymbol>()
function loadSym(id: string): LibSymbol {
  if (symCache.has(id)) return symCache.get(id)!
  const [l, name] = id.split(':')
  const dirFile = join(lib, KICAD_SYM_DIR, l + '.kicad_symdir', name + '.kicad_sym'), one = join(lib, KICAD_SYM_DIR, l + '.kicad_sym')
  let s = parseKicadSymbols(readFileSync(existsSync(dirFile) ? dirFile : one, 'utf8')).find(x => x.name === name)
  if (!s) throw new Error('Symbol fehlt: ' + id)
  if (s.extends) s = mergeExtends(s, loadSym(l + ':' + s.extends))
  symCache.set(id, s); return s
}
const loadFp = (id: string): Footprint | null => { const [l, n] = id.split(':'), f = join(lib, fpPath(l, n)); return existsSync(f) ? parseKicadFootprint(readFileSync(f, 'utf8'), l).footprint : null }

// Lastschalter aus loads.ts (Arbeitspaket C) in allen Varianten: Low-Side ohne Diode und mit SS34, High-Side mit Gate-Treiber
// (PWM), mit NPN-Pegelwandler, mit Z-Diode über 16 V – jeweils ohne und mit Freilaufdiode (SS34, SS54)
const LOAD_BLOCKS: CircuitBlock[] = [
  // Verpolschutz je Spannung und Strom, Schaltregler 60 V, Low-Side in allen drei Größen, TVS allein, Pufferkondensatoren
  ...[[5, 0.5], [9, 3], [12, 20], [15, 3], [24, 1], [24, 12]].map(([v, a]) => revpolBlock(revpolDesign(v * 0.9, v * 1.1, a))), buckHvBlock(5), buckHvBlock(3.3),
  lowsideBlock(5, 'inductive', 13.2), lowsideBlock(5, 'inductive', 26.4), lowsideBlock(0.5, 'inductive', 26.4), tvsBlock(13.2), ...LOAD_CAPS.map(c => loadCapBlock(c)),
  lowsideBlock(2, 'resistive'), lowsideBlock(2, 'inductive'), lowsideBlock(3, 'inductive', 4.2, false, 3),
  highsideBlock(highSideDesign(10.8, 13.2, 6, true), 6, 'resistive'), highsideBlock(highSideDesign(10.8, 13.2, 2, true), 2, 'inductive'),
  highsideBlock(highSideDesign(10.8, 13.2, 4, false), 4, 'inductive'), highsideBlock(highSideDesign(21.6, 26.4, 4, false), 4, 'resistive'), highsideBlock(highSideDesign(28, 32, 2, false), 2, 'inductive')
]

// Bausteine aus extras.ts und der Pufferkondensator: dieselbe Prüfung (Schaltplan, Footprints, Anordnung ohne Überlappung) –
// der Optokoppler-Eingang lag früher mit R2, D und R3 auf den Pads des Optokopplers (Kurzschluss +3V3 ↔ GND)
const EXTRA_BLOCKS: CircuitBlock[] = [inputBlock(24), inputBlock(12), inputBlock(5, true), inputBlock(24, true), inputFeedBlock(24), escPlugBlock(1), escPullBlock(4), protectBlock(24, 1), vsenseBlock(5), pwrledBlock(), buttonBlock(), signalBlock(), preampBlock(), smaBlock(), busProtectBlock(), loadCapBlock(LOAD_CAPS[0])]

for (const block of [...BLOCKS, ...LOAD_BLOCKS, ...EXTRA_BLOCKS, ...MODULE_BLOCKS(), ...IO_BLOCKS()]) {
  console.log(`${block.title}`)
  const defs = new Map(blockSymbols(block).map(id => [id, loadSym(id)]))
  const r = insertBlock(emptySchematic(), block, defs)
  const nl = buildNetlist(r.sch)
  ok(nl.parts.length === block.parts.length && nl.issues.filter(i => i.level === 'error').length === 0, `${nl.parts.length} Bauteile, keine Fehler im Schaltplan` + nl.issues.filter(i => i.level === 'error').map(i => ' · ' + i.text).join(''))
  // erwartbar: freie Anschlüsse nach außen (ein Pin am Netz), unbenutzte GPIOs des Moduls – und ein Baustein allein hat noch keine Quelle und keinen Treiber für seine Steuereingänge
  // (Controller-Bausteine: die frei vergebbaren und die bewusst offenen Pins laut Katalog – der Entwurf markiert sie als offen)
  const mcuSpec = availableControllers().find(c => c.block === block.id)?.spec
  const spare = new Set([...(mcuSpec?.free.map(p => p.pin) ?? []), ...(mcuSpec?.open ?? [])])
  const sparePin = (t: string) => { const m = /^[UA]1 Pin \S+ \((.+)\) ist nicht angeschlossen/.exec(t); return !!m && spare.has(m[1]) }
  const warn = nl.issues.filter(i => i.level === 'warn').map(i => i.text).filter(t => !/hat nur einen Anschluss/.test(t) && !/ohne Quelle|keine Quelle|nur Eingänge/.test(t) && !sparePin(t))
  ok(warn.length === 0, 'keine unerwarteten Warnungen (offene Pins, fehlende Footprints)' + (warn.length ? ': ' + warn.slice(0, 4).join(' · ') : ''))
  ok(block.nets.every(n => nl.nets.some(x => x.name === r.nets[n.name])), 'alle Netze vorhanden: ' + block.nets.map(n => `${n.name}(${nl.nets.find(x => x.name === r.nets[n.name])?.pins.length ?? 0})`).join(' '))
  // Footprints: vorhanden, und jeder angeschlossene Pin hat ein Pad
  const fps = new Map<string, Footprint>()
  for (const p of block.parts) { const f = loadFp(p.footprint); if (f) fps.set(p.footprint, f) }
  ok(fps.size === new Set(block.parts.map(p => p.footprint)).size, 'alle Footprints in der Bibliothek')
  const sync = syncToBoard(emptyBoard('t'), nl, fps)
  const noPad = sync.noPad.filter(k => nl.pinNet.get(k))
  ok(sync.placed.length === block.parts.length && sync.missing.length === 0 && noPad.length === 0, `auf die Platine: ${sync.placed.length} gesetzt` + (noPad.length ? ', angeschlossene Pins ohne Pad: ' + noPad.join(', ') : ''))
  const b = sync.board
  let overlap = ''
  for (let i = 0; i < b.footprints.length; i++) for (let k = i + 1; k < b.footprints.length; k++) {
    const A = padBox(b.footprints[i]), B = padBox(b.footprints[k])
    if (A[0] < B[2] - 0.05 && A[2] > B[0] + 0.05 && A[1] < B[3] - 0.05 && A[3] > B[1] + 0.05) overlap += ` ${b.footprints[i].ref}/${b.footprints[k].ref}`
  }
  const bx = b.footprints.map(footprintBox), gw = Math.max(...bx.map(x => x[2])) - Math.min(...bx.map(x => x[0])), gh = Math.max(...bx.map(x => x[3])) - Math.min(...bx.map(x => x[1]))
  ok(!overlap, `Anordnung ohne Überlappung (${gw.toFixed(1)} × ${gh.toFixed(1)} mm)` + overlap)
  ok(b.footprints.every(f => Math.min(...footprintBox(f)) >= b.bbox.maxX || footprintBox(f)[0] >= b.bbox.maxX), 'Gruppe liegt neben der Platine')
  const withNum = block.parts.filter(p => p.lcsc).length
  ok(b.footprints.filter(f => /^C\d+$/.test(f.props.LCSC ?? '')).length === withNum && bomLines(b).every(l => !!l.lcsc === true || withNum < block.parts.length), `LCSC-Nummern gehen mit auf die Platine (${withNum}/${block.parts.length})`)
  ok(b.footprints.every(f => f.pads.filter(p => p.type !== 'np_thru' && p.net > 0).length > 0), 'jedes Bauteil hat Netze an den Pads')
  // zweimal einsetzen: interne Netze getrennt, Anschlüsse gemeinsam
  const two = insertBlock(r.sch, block, defs)
  const nl2 = buildNetlist(two.sch)
  const locals = block.nets.filter(n => n.kind === 'local')
  // zwei gleiche Bausteine an denselben Anschlüssen arbeiten zu Recht gegeneinander (zwei Regler auf +3V3) – das meldet die Pin-Prüfung, hier geht es um Bezeichner und Netze
  ok(nl2.issues.filter(i => i.level === 'error' && !/^Netz .*: (zwei|ein) /.test(i.text)).length === 0 && locals.every(n => two.nets[n.name] !== r.nets[n.name]) && blockPorts(block).every(n => two.nets[n.name] === r.nets[n.name]), 'zweiter Baustein: eigene Bezeichner, interne Netze getrennt' + (locals.length ? ` (${locals.map(n => two.nets[n.name]).join(', ')})` : ''))
  // Bausteine stehen in Reihen (rechts daneben, solange die Breite reicht), sonst darunter – nie übereinander
  ok(two.box[1] > r.box[3] || two.box[0] > r.box[2], 'zweiter Baustein steht neben oder unter dem ersten, ohne Überschneidung')
  ok(two.sch.symbols.filter(y => !isPowerDef(two.sch.defs[y.def])).length === 2 * block.parts.length, 'Bauteilzahl verdoppelt')
}

console.log('Umbenennen und Zusammenspiel')
{
  const need = new Set(['usbc', 'ldo3v3', 'esp32s3'].flatMap(id => blockSymbols(BLOCKS.find(b => b.id === id)!)))
  const defs = new Map([...need].map(id => [id, loadSym(id)]))
  let s = insertBlock(emptySchematic(), BLOCKS.find(b => b.id === 'usbc')!, defs).sch
  s = insertBlock(s, BLOCKS.find(b => b.id === 'ldo3v3')!, defs, { '+5V': 'VBUS' }).sch
  s = insertBlock(s, BLOCKS.find(b => b.id === 'esp32s3')!, defs).sch
  const nl = buildNetlist(s)
  const net = (n: string) => nl.nets.find(x => x.name === n)?.pins.map(p => p.ref) ?? []
  ok(net('VBUS').includes('J1') && net('VBUS').includes('U2') && !nl.nets.some(x => x.name === '+5V'), 'Regler-Eingang auf VBUS umbenannt: hängt an der Buchse')
  ok(net('+3V3').includes('U2') && net('+3V3').includes('U3'), '3,3 V vom Regler zum Modul')
  ok(net('USB_DP').includes('J1') && net('USB_DP').includes('U3') && net('USB_DM').includes('J1') && net('USB_DM').includes('U3'), 'USB-Datenleitungen von der Buchse zum Modul')
  ok(nl.issues.filter(i => i.level === 'error').length === 0, 'zusammen ohne Fehler')
  let threw = false
  try { insertBlock(emptySchematic(), BLOCKS.find(b => b.id === 'ldo3v3')!, defs, { '+5V': '+3V3' }) } catch { threw = true }
  ok(threw, 'zwei Anschlüsse auf denselben Namen: abgelehnt')
}

console.log('LCSC-Nummern der Bausteine')
{
  // Alles, was ein Entwurf einsetzen kann: der Baukasten, die Ergänzungen (wie tools/preise.ts) und die Bausteine, die nur
  // plan.ts baut (über planDesign). Die Texte stammen aus dem Review: „LCSC-Nummern fehlen bei U3" (LDO im Akkubetrieb),
  // „… bei U4" (Schmitt-Trigger) und ein 5-V-Regler, dessen Spule unter dem eigenen Hinweis lag.
  const CASES: [string, string][] = [
    ['Akku-Sensorknoten', 'Battery powered ESP32 sensor node with I2C and 3 status LEDs, LiPo'],
    ['Signaleingang', 'Signaleingang mit Schmitt-Trigger, SMA-Buchse, ESP32, USB-C'],
    ['CAN-Knoten 24 V mit 5 V', 'CAN-Knoten mit ESP32, 24 V Netzteil, 5 V Ausgang']
  ]
  const plans = CASES.map(([title, text]) => ({ title, plan: planDesign(parseRequirements(text).req) }))
  const all: CircuitBlock[] = [...BLOCKS, ...LOAD_BLOCKS, protectBlock(24, 1), vsenseBlock(5), pwrledBlock(), buttonBlock(), signalBlock(), preampBlock(), smaBlock(), inputBlock(24), inputBlock(12), busProtectBlock(), ...MODULE_BLOCKS(), ...plans.flatMap(c => c.plan.blocks.map(x => x.block))]
  // je Baustein, Bauteil, Wert und Nummer einmal – dieselbe Ergänzung kommt in mehreren Plänen vor
  const uses = new Map<string, { b: CircuitBlock; p: BlockPart }>()
  for (const b of all) for (const p of b.parts) uses.set(`${b.id}.${p.key}|${p.value}|${p.lcsc ?? ''}`, { b, p })
  // Bewusst ohne Nummer, mit Grund
  const NO_LCSC: Record<string, string> = {
    'can.JP': 'Lötbrücke: Kupferfläche, kein Bauteil', 'rs485.JP': 'Lötbrücke: Kupferfläche, kein Bauteil',
  }
  const isSmd = (f: Footprint | null) => !!f && !f.tht && f.pads.some(p => p.type === 'smd')
  const missing = [...uses.values()].filter(({ b, p }) => !p.lcsc && !NO_LCSC[`${b.id}.${p.key}`] && isSmd(loadFp(p.footprint))).map(({ b, p }) => `${b.id}.${p.key} (${p.value})`)
  ok(missing.length === 0, `jedes SMD-Bauteil der Bausteine und Ergänzungen hat eine LCSC-Nummer (${uses.size} Bauteile, Ausnahmen begründet)` + (missing.length ? ': fehlt bei ' + missing.join(', ') : ''))
  // wie die Bewertung (score.ts, „LCSC-Nummern fehlen bei …"): SMD-Teile ohne Nummer auf der Platine der Review-Fälle
  for (const { title, plan } of plans) {
    const res = buildFromPlan(emptySchematic(), plan, new Map(planSymbols(plan).map(id => [id, loadSym(id)])))
    const fps = new Map<string, Footprint>()
    for (const id of planFootprints(plan)) { const f = loadFp(id); if (f) fps.set(id, f) }
    const board = syncToBoard(emptyBoard('t', plan.board.w, plan.board.h), buildNetlist(res.sch), fps).board
    const except = new Set(Object.keys(NO_LCSC).map(k => { const [id, key] = k.split('.'); return res.refs[id]?.[key] }))
    const smd = board.footprints.filter(f => f.ref && assemblyKind(f) === 'smd'), no = smd.filter(f => !lcscOf(f.props) && !except.has(f.ref)).map(f => f.ref)
    ok(smd.length > 0 && no.length === 0, `${title}: alle ${smd.length} SMD-Teile auf der Platine mit LCSC-Nummer` + (no.length ? ' – fehlt bei ' + no.join(', ') : ''))
  }
  const partIn = (title: string, id: string, key: string) => plans.find(c => c.title === title)?.plan.blocks.find(x => x.block.id === id)?.block.parts.find(p => p.key === key)
  ok(!!partIn('Akku-Sensorknoten', 'buckboost3v3', 'U')?.lcsc, 'Akku-Sensorknoten: TPS63001 mit Bestellnummer (statt AP2112K, der zu heiß würde)')
  ok(partIn('Signaleingang', 'signal', 'U')?.lcsc === 'C7835', 'Signaleingang: 74LVC1G14 mit C7835 (SN74LVC1G14DBVR im SOT-23-5)')
  const l5 = partIn('CAN-Knoten 24 V mit 5 V', 'buck5v', 'L'), l3 = partIn('CAN-Knoten 24 V mit 5 V', 'buck3v3', 'L')
  // 24 V: beide Regler sind der 60-V-Typ (Klemmspannung der TVS 45,4 V)
  ok(l5?.value === '8,2µH' && l5.lcsc === 'C167222' && (!l3 || l3.lcsc === l5.lcsc), 'CAN-Knoten 24 V mit 5 V: Spule am TPS54360B 8,2 µH (C167222)' + (l3 ? ', dieselbe an beiden Reglern (eine Rüstgebühr)' : ''))

  const file = join(lib, 'online', 'jlc-sortiment.json'), cacheDir = join(lib, 'online', 'parts')
  if (!existsSync(file)) console.log('  JLC-Sortiment nicht gefunden – Abgleich der Nummern übersprungen')
  else {
    type Row = { componentCode: string; componentModelEn: string; componentSpecificationEn: string; describe: string; stockCount: number }
    const rows = new Map((JSON.parse(readFileSync(file, 'utf8')).data.componentPageInfo.list as Row[]).map(r => [r.componentCode, r]))
    const hasCache = existsSync(cacheDir)
    if (!hasCache) console.log('  online/parts fehlt – Nummern außerhalb des JLC-Sortiments nicht geprüft')
    type Pt = { num: string; at: { x: number; y: number } }
    /** Was über eine Nummer bekannt ist: Zeile des JLC-Sortiments und/oder LCSC-Daten, wie die App sie über /ext/part in online/parts ablegt */
    interface Known { inSortiment: boolean; mpn: string; descr: string; pkg: string; stock: number; params: Record<string, string>; pins?: { num: string; name: string }[]; pads?: Pt[] }
    /** null: weder im Sortiment noch zwischengespeichert; undefined: nicht prüfbar (online/parts fehlt) */
    const known = (code: string): Known | null | undefined => {
      const r = rows.get(code), f = join(cacheDir, code + '.json')
      const d = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) as { lcsc: unknown; easyeda: unknown } : undefined
      const l = d ? parseLcscPart(d.lcsc) : null, e = d?.easyeda ? parseEasyeda(d.easyeda) : null
      if (!r && !l) return hasCache ? null : undefined
      // ESP-12F: LCSC zählt die Pads um den Umriss weiter (rechts 9–16, unten 17–22), KiCad unten 9–14 und rechts 15–22 – dieselben Pads
      // AON7423: LCSC zählt die vier Drain-Pads 5–8 und die Fahne 9 einzeln, KiCad nennt die zusammenhängende Drain-Fläche 5
      const re = (n: string) => code === 'C99711' ? (+n > 5 ? '5' : n) : code !== 'C82891' || +n < 9 ? n : String(+n <= 16 ? +n + 6 : +n - 8)
      return {
        inSortiment: !!r, mpn: r?.componentModelEn ?? l!.mpn, descr: r?.describe ?? l!.descr, pkg: r?.componentSpecificationEn ?? l!.pkg, stock: r?.stockCount ?? l!.stock,
        params: Object.fromEntries((l?.params ?? []).map(q => [q.name, q.value])), pins: e?.pins?.map(q => ({ ...q, num: re(q.num) })), pads: e?.lf?.footprint.pads.map(q => ({ ...q, num: re(q.num) }))
      }
    }
    const SI: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, m: 1e-3, '': 1, k: 1e3, K: 1e3, M: 1e6 }
    /** Wert der Bausteinangabe: „5k1", „120", „100n", „2,2µF", „10µF/50V", „4,7µH" */
    const ownValue = (v: string) => { const m = /^(\d+)(?:[.,](\d+))?([pnuµmkKM]?)(\d*)(?:F|Ω|H)?(?:\/.*)?$/.exec(v.trim()); return m && !(m[2] && m[4]) ? parseFloat(`${m[1]}.${m[2] || m[4] || 0}`) * SI[m[3]] : undefined }
    /** Wert aus einer JLC-/LCSC-Beschreibung: „120Ω", „5.1kΩ", „2.2uF", „100nF", „4.7uH" */
    const jlcValue = (d: string, unit: string) => { const m = new RegExp(`(?:^|\\s)(\\d+(?:\\.\\d+)?)([pnuµmkM]?)${unit}(?=\\s|$)`).exec(d); return m ? parseFloat(m[1]) * SI[m[2]] : undefined }
    const de = (s: string) => parseFloat(s.replace(',', '.'))
    const param = (k: Known, re: RegExp) => Object.entries(k.params).find(([n]) => re.test(n))?.[1]
    /** Typ passt: die Teile der Wertangabe stehen der Reihe nach in der Hersteller-Teilenummer („MCP73831-2-OT" in „MCP73831T-2ACI/OT", „74LVC1G14" in „SN74LVC1G14DBVR") */
    const typeFits = (value: string, mpn: string) => {
      const m = mpn.toUpperCase().replace(/[^A-Z0-9]/g, '')
      let at = 0
      for (const t of value.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean)) { const i = m.indexOf(t, at); if (i < 0) return false; at = i + t.length }
      return true
    }
    const pinKey = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')
    const GROUND = /^(GND\w*|VSS\w*|AGND|DGND|PGND|EP|EPAD|PAD)$/, SUPPLY = /^(VCC|VDD|VS|3V3)$/
    /** Gleiche Aufgabe des Pins trotz anderer Schreibweise: beide Masse, beide Versorgung (VCC/VDD) oder ein Name ist Anfang oder Ende des anderen (VO/VOUT, IN/VIN) */
    const sameRole = (a: string, b: string) => {
      // RP2040, Pin 44: im Datenblatt VREG_VIN, beim Teilelieferanten VREG_IN
      const [x, y] = [a, b].map(s => pinKey(s).replace(/^VREGVIN$/, 'VREGIN'))
      if (GROUND.test(x) || GROUND.test(y)) return GROUND.test(x) && GROUND.test(y)
      return (SUPPLY.test(x) && SUPPLY.test(y)) || (Math.min(x.length, y.length) >= 2 && (x.startsWith(y) || y.startsWith(x) || x.endsWith(y) || y.endsWith(x)))
    }
    const counts = (pads: Pt[]) => { const m = new Map<string, number>(); for (const q of pads) if (/^\d+$/.test(q.num)) m.set(q.num, (m.get(q.num) ?? 0) + 1); return m }
    /** Lage der Pads mit den Nummern nums, auf die Mitte gerückt */
    const padMap = (pads: Pt[], nums: string[]) => {
      const m = new Map(pads.filter(q => nums.includes(q.num)).map(q => [q.num, q.at])), xs = [...m.values()].map(v => v.x), ys = [...m.values()].map(v => v.y)
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2
      return new Map([...m].map(([k, v]) => [k, { x: v.x - cx, y: v.y - cy }]))
    }
    const pitch = (m: Map<string, { x: number; y: number }>) => { const v = [...m.values()]; let d = Infinity; for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) d = Math.min(d, Math.hypot(v[i].x - v[j].x, v[i].y - v[j].y)); return d }
    /**
     * Passt das Gehäuse des LCSC-Teils (EasyEDA-Footprint) auf den KiCad-Footprint? Jede KiCad-Padnummer kommt vor; die Pads,
     * die es in beiden genau einmal gibt, haben dasselbe Raster und liegen nach einer Drehung um 0/90/180/270° höchstens
     * 0,5 mm daneben. Mehrfach vergebene Nummern (Kühlfahne als „TabPin2", Wärmepad mit Vias) zählen nur über ihr Dasein. '' = passt
     */
    const padsFit = (kicad: Pt[], ee: Pt[], srd = false) => {
      const ck = counts(kicad), ce = counts(ee), lack = [...ck.keys()].filter(n => !ce.has(n))
      if (lack.length) return `Pad ${lack.join(', ')} fehlt (LCSC-Gehäuse: ${[...ce.keys()].join(',')})`
      // Leistungsrelais SRD: Das Datenblatt nummeriert die Stifte nicht, jede Bibliothek zählt anders – verglichen wird die Lage aller fünf
      if (srd) { const c = (l: Pt[]) => { const b = [Math.min, Math.max].map(m => ({ x: m(...l.map(q => q.at.x)), y: m(...l.map(q => q.at.y)) })); return l.map(q => ({ x: q.at.x - (b[0].x + b[1].x) / 2, y: q.at.y - (b[0].y + b[1].y) / 2 })) }, A = c(kicad), E = c(ee); const off = Math.min(...[1, -1].map(s => Math.max(...A.map(p => Math.min(...E.map(q => Math.hypot(s * q.x - p.x, s * q.y - p.y))))))); return A.length === E.length && off <= 0.2 ? '' : `Stifte bis ${off.toFixed(2)} mm daneben` }
      const nums = [...ck.keys()].filter(n => ck.get(n) === 1 && ce.get(n) === 1)
      if (nums.length < 2) return ''
      const a = padMap(kicad, nums), e = padMap(ee, nums)
      if (a.size >= 3 && Math.abs(pitch(a) - pitch(e)) > 0.05) return `Raster ${pitch(e).toFixed(2)} statt ${pitch(a).toFixed(2)} mm`
      const turn = [(x: number, y: number) => [x, y], (x: number, y: number) => [-y, x], (x: number, y: number) => [-x, -y], (x: number, y: number) => [y, -x]]
      const off = Math.min(...turn.map(t => Math.max(...[...a].map(([n, q]) => { const [x, y] = t(e.get(n)!.x, e.get(n)!.y); return Math.hypot(x - q.x, y - q.y) }))))
      return off > 0.5 ? `Pads bis ${off.toFixed(2)} mm neben dem KiCad-Footprint` : ''
    }
    /** Befunde zu einer Nummer im Baustein b (leer = passt). soldOut sammelt Teile, die LCSC gerade nicht auf Lager hat. */
    const problems = (b: CircuitBlock, p: BlockPart, k: Known | null | undefined, soldOut: string[] = []): string[] => {
      const id = `${b.id}.${p.key} ${p.lcsc}`
      if (k === null) return [`${id}: weder im JLC-Sortiment noch in online/parts – in BoardLab einmal abrufen (die Stückliste fragt beim Öffnen automatisch online ab)`]
      if (!k) return []
      const out: string[] = [], generic = /^(Device|Connector|Switch):/.test(p.symbol)
      // Chipgröße: 0603 = 1608 metrisch usw.
      const size = /_(0201|0402|0603|0805|1206|1210|1812|2010|2512)_\d{4}Metric/.exec(p.footprint)?.[1]
      if (size && k.pkg !== size) out.push(`${id}: Gehäuse ${k.pkg} statt ${size}`)
      const unit = p.symbol === 'Device:R' ? 'Ω' : p.symbol === 'Device:C' ? 'F' : p.symbol === 'Device:L' ? 'H' : ''
      if (unit) {
        const want = ownValue(p.value), got = jlcValue(k.descr, unit) ?? jlcValue(Object.values(k.params).join(' '), unit)
        if (want === undefined || got === undefined || Math.abs(got - want) > want * 1e-6) out.push(`${id}: Wert ${p.value} ↔ ${k.descr}`)
      }
      // Widerstände der Bausteine durchweg ±1 %
      if (unit === 'Ω' && !/±1%/.test(k.descr)) out.push(`${id}: Toleranz nicht ±1 % (${k.descr})`)
      const vWant = /\/(\d+(?:[.,]\d+)?)V$/.exec(p.value), vGot = /(?:^|\s)(\d+(?:\.\d+)?)V(?=\s|$)/.exec(k.descr)
      if (vWant && !(vGot && +vGot[1] >= de(vWant[1]))) out.push(`${id}: Spannung unter ${vWant[1]} V (${k.descr})`)
      if (!generic && !typeFits(p.value, k.mpn)) out.push(`${id}: Typ ${k.mpn} statt ${p.value}`)
      // Spule: Wert, Nenn- und Sättigungsstrom so, wie der Hinweis des Bausteins sie verlangt
      if (p.symbol === 'Device:L') {
        const note = b.notes.find(n => /Spule/.test(n)) ?? '', uh = /(\d+(?:,\d+)?) µH/.exec(note)
        if (uh && Math.abs(de(uh[1]) * 1e-6 - (ownValue(p.value) ?? NaN)) > 1e-9) out.push(`${id}: Hinweis nennt ${uh[1]} µH, das Bauteil hat ${p.value}`)
        for (const [word, re] of [['Sättigungsstrom', /Saturation|Isat/i], ['Nennstrom', /^Current Rating/i]] as const) {
          const m = new RegExp(`${word} mindestens (\\d+(?:,\\d+)?) A|mindestens (\\d+(?:,\\d+)?) A ${word}`).exec(note)
          if (!m) continue
          const need = de(m[1] ?? m[2]), have = parseFloat(param(k, re) ?? '')
          if (!(have >= need)) out.push(`${id}: ${word} ${Number.isFinite(have) ? have + ' A' : 'unbekannt'} (${k.mpn}), der Hinweis verlangt mindestens ${m[1] ?? m[2]} A`)
        }
      }
      // Quarz: Frequenz, und die Lastkondensatoren des Bausteins passen zur Lastkapazität: C = 2 × (CL − Cstreu)
      if (/^Device:Crystal/.test(p.symbol)) {
        const hz = (s: string) => { const m = /(\d+(?:[.,]\d+)?)\s*([kM]?)Hz/.exec(s); return m ? de(m[1]) * (m[2] === 'M' ? 1e6 : m[2] === 'k' ? 1e3 : 1) : NaN }
        const fWant = hz(p.value), fGot = hz(param(k, /^Frequency$/i) ?? k.descr)
        if (!(Math.abs(fGot - fWant) <= fWant * 1e-6)) out.push(`${id}: Frequenz ${p.value} ↔ ${k.descr}`)
        const cl = parseFloat(param(k, /Load Capacitance/i) ?? /(\d+(?:\.\d+)?)pF/.exec(k.descr)?.[1] ?? '')
        const note = b.notes.join(' '), stray = de(/Cstreu ≈ (\d+(?:,\d+)?) pF/.exec(note)?.[1] ?? '3'), said = /CL = (\d+(?:,\d+)?) pF/.exec(note)
        if (!Number.isFinite(cl)) out.push(`${id}: Lastkapazität CL unbekannt (${k.descr})`)
        else {
          // Lastkondensatoren = Kondensatoren an den Anschlüssen des Quarzes (nicht die Stützkondensatoren desselben Bausteins)
          for (const q of b.parts.filter(q => q.symbol === 'Device:C' && b.nets.some(n => n.kind !== 'power' && n.pins.some(x => x.startsWith(p.key + '.')) && n.pins.some(x => x.startsWith(q.key + '.'))))) {
            const c = (ownValue(q.value) ?? 0) * 1e12
            if (Math.abs(c - 2 * (cl - stray)) > 2) out.push(`${b.id}.${q.key} ${q.value}: passt nicht zu CL = ${cl} pF des Quarzes (2 × (${cl} − ${stray}) pF = ${2 * (cl - stray)} pF)`)
          }
          if (said && de(said[1]) !== cl) out.push(`${id}: Hinweis nennt CL = ${said[1]} pF, der Quarz hat ${cl} pF`)
        }
      }
      // Gehäuse und Pinbelegung gegen die LCSC-Daten (EasyEDA) – nur bei durchnummerierten Pads und Pins
      const fp = loadFp(p.footprint)
      if (k.pads?.length && fp && fp.pads.every(q => !q.num || /^\d+$/.test(q.num))) { const why = padsFit(fp.pads, k.pads, /SANYOU_SRD/.test(p.footprint)); if (why) out.push(`${id}: Gehäuse ${k.pkg} passt nicht auf ${p.footprint.split(':')[1]} – ${why}`) }
      const sym = generic ? undefined : loadSym(p.symbol)
      if (k.pins?.length && sym && sym.pins.every(q => /^\d+$/.test(q.num))) {
        const ee = new Map(k.pins.map(q => [q.num, q.name]))
        const bad = sym.pins.filter(q => (/^power_(in|out)$/.test(q.type) || GROUND.test(pinKey(q.name))) && !/^\d*$/.test(ee.get(q.num) ?? 'x') && !sameRole(q.name, ee.get(q.num) ?? ''))
        if (bad.length) out.push(`${id}: Pinbelegung weicht ab – ${bad.map(q => `Pin ${q.num} ${q.name} ↔ ${ee.get(q.num) ?? 'fehlt'}`).join(', ')}`)
      }
      if (!(k.stock > 0)) { if (k.inSortiment) out.push(`${id}: nicht auf Lager`); else soldOut.push(`${id} (${k.mpn})`) }
      return out
    }
    const bad: string[] = [], unpriced: string[] = [], soldOut: string[] = [], codes = new Set<string>()
    let checked = 0
    for (const { b, p } of uses.values()) {
      if (!p.lcsc) continue
      const k = known(p.lcsc)
      if (k !== undefined) { checked++; codes.add(p.lcsc) }
      bad.push(...problems(b, p, k, soldOut))
      if (rows.has(p.lcsc) && !JLC_PART_PRICES[p.lcsc]) unpriced.push(`${b.id}.${p.key} ${p.lcsc}`)
    }
    ok(bad.length === 0, `jede LCSC-Nummer im JLC-Sortiment oder in online/parts, passend zu Typ, Wert, Toleranz, Spannung, Gehäuse und Pinbelegung (${checked} Verwendungen, ${codes.size} Nummern)` + (bad.length ? ': ' + [...new Set(bad)].join(' · ') : ''))
    ok(unpriced.length === 0, 'Preistabelle kennt jede Bausteinnummer aus dem Sortiment (tools/preise.ts ist gelaufen)' + (unpriced.length ? ': fehlt ' + unpriced.join(', ') : ''))
    if (soldOut.length) console.log(`  Hinweis – laut online/parts bei LCSC derzeit nicht auf Lager: ${[...new Set(soldOut)].join(', ')}`)

    // Gegenproben: Diese Abweichungen muss die Prüfung melden
    if (hasCache) {
      const blk = (id: string) => all.find(b => b.id === id)
      const change = (id: string, key: string, ch: Partial<BlockPart>, notes?: (n: string) => string) => {
        const b0 = blk(id)!, parts = b0.parts.map(q => q.key === key ? { ...q, ...ch } : q)
        return { b: { ...b0, parts, notes: notes ? b0.notes.map(notes) : b0.notes }, p: parts.find(q => q.key === key)! }
      }
      const caught = (title: string, x: { b: CircuitBlock; p: BlockPart }, k = known(x.p.lcsc!)) => { const pr = problems(x.b, x.p, k); ok(pr.length > 0, `Gegenprobe ${title}: ${pr[0] ?? 'NICHT erkannt'}`) }
      caught('Nummer weder im Sortiment noch zwischengespeichert (motor.C4 = C57113)', change('motor', 'C4', { lcsc: 'C57113' }))
      caught('Nummer weder im Sortiment noch zwischengespeichert (buck5v.U = C2071057)', change('buck5v', 'U', { lcsc: 'C2071057' }))
      caught('falscher Regler (buck5v.U = C780769)', change('buck5v', 'U', { lcsc: 'C780769' }))
      caught('Spule mit anderem Wert (buck5v.L 6,8µH mit C354606)', change('buck5v', 'L', { value: '6,8µH' }))
      caught('Spule unter dem Sättigungsstrom des Hinweises (4 A verlangt)', change('buck5v', 'L', {}, n => n.replace('Sättigungsstrom mindestens 3 A', 'Sättigungsstrom mindestens 4 A')))
      const xtal = blk('crystal')!, old = { ...xtal, parts: xtal.parts.map(q => q.symbol === 'Device:C' ? { ...q, value: '22p', lcsc: 'C1653' } : q) }
      caught('Quarz mit CL = 12 pF an 22-pF-Lastkondensatoren', { b: old, p: old.parts.find(q => q.key === 'Y')! })
      const sig = known('C7835'), sc70: Pt[] = [[1, -0.65, 1], [2, 0, 1], [3, 0.65, 1], [4, 0.65, -1], [5, -0.65, -1]].map(([n, x, y]) => ({ num: String(n), at: { x, y } }))
      if (sig) caught('74LVC1G14 im SC-70-5 (0,65 mm Raster) auf dem SOT-23-5-Footprint', change('signal', 'U', {}), { ...sig, pkg: 'SC-70-5', pads: sc70 })
      const ldo = known('C51118')
      if (ldo?.pins && blk('ldo3v3_lp')) caught('LDO mit vertauschtem Ein- und Ausgang', change('ldo3v3_lp', 'U', {}), { ...ldo, pins: ldo.pins.map(q => q.num === '1' ? { ...q, name: 'VOUT' } : q.num === '5' ? { ...q, name: 'VIN' } : q) })
    }
  }
}
console.log(failed ? `\n${failed} FEHLER` : '\nSchaltungsbausteine: alles in Ordnung')
process.exit(failed ? 1 : 0)
