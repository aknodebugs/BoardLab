// Elektrische Regelprüfung des Schaltplans nach Pin-Arten (wie die ERC-Matrix in KiCad, neu geschrieben):
// welche Pin-Arten sich an einem Netz nicht vertragen, und welche Netze niemand speist oder treibt.
// Anders als in KiCad braucht es keine PWR_FLAG-Symbole: Stecker, Batterien und alles, was über Sicherung, Drossel,
// Diode, Schalter oder Transistor an einer Quelle hängt, gilt von selbst als gespeist. Ein Prüfpunkt ist keine Quelle, und ein
// Signalausgang speist über einen Widerstand (Pull-up, Vorwiderstand) keine Versorgung.
import type { Vec2 } from '../model'
import { parseOhm } from '../circuit/values'
import { findSeed } from '../parts/db'
import { netRole } from '../netNames'
import { isGnd, isSupplyName } from './powerNames'

export interface ErcPin { ref: string; num: string; name: string; type: string; at: Vec2; nc?: boolean; /** Teil eines mehrteiligen Bauteils */ unit?: number; /** Wert des Bauteils („10k") */ value?: string }
export interface ErcNet { name: string; pins: ErcPin[] }
export interface ErcIssue { level: 'error' | 'warn'; text: string; at?: Vec2 }

type Level = 'error' | 'warn'
const TYPE_NAME: Record<string, string> = {
  input: 'Eingang', output: 'Ausgang', bidirectional: 'bidirektional', tri_state: 'Tri-State', passive: 'passiv', free: 'frei', unspecified: 'ohne Angabe',
  power_in: 'Versorgungseingang', power_out: 'Versorgungsausgang', open_collector: 'Open Collector', open_emitter: 'Open Emitter', no_connect: 'nicht verbunden'
}
/** Unverträgliche Paare. Alles, was hier fehlt, ist erlaubt. */
const CLASH: [string, string, Level, string][] = [
  ['output', 'output', 'error', 'zwei Ausgänge arbeiten gegeneinander'],
  ['output', 'power_out', 'error', 'ein Ausgang arbeitet gegen eine Versorgung'],
  ['power_out', 'power_out', 'error', 'zwei Versorgungsausgänge speisen dasselbe Netz'],
  ['output', 'open_collector', 'error', 'ein Gegentakt-Ausgang hängt an einer Open-Collector-Leitung'],
  ['output', 'open_emitter', 'error', 'ein Gegentakt-Ausgang hängt an einer Open-Emitter-Leitung'],
  ['power_out', 'open_collector', 'error', 'ein Open-Collector-Ausgang zieht eine Versorgung auf Masse'],
  ['power_out', 'open_emitter', 'error', 'ein Open-Emitter-Ausgang hängt an einer Versorgung'],
  ['power_out', 'tri_state', 'error', 'ein Tri-State-Ausgang hängt an einer Versorgung'],
  ['power_out', 'bidirectional', 'warn', 'ein bidirektionaler Pin hängt an einem Versorgungsausgang'],
  ['output', 'tri_state', 'warn', 'ein Ausgang und ein Tri-State-Ausgang teilen sich das Netz'],
  ['output', 'bidirectional', 'warn', 'ein Ausgang und ein bidirektionaler Pin teilen sich das Netz – beide dürfen nicht gleichzeitig treiben'],
  ['tri_state', 'open_collector', 'warn', 'Tri-State- und Open-Collector-Ausgang teilen sich das Netz'],
  ['tri_state', 'open_emitter', 'warn', 'Tri-State- und Open-Emitter-Ausgang teilen sich das Netz'],
  ['bidirectional', 'open_emitter', 'warn', 'bidirektionaler Pin und Open-Emitter-Ausgang teilen sich das Netz']
]
const clashOf = (a: string, b: string) => CLASH.find(c => (c[0] === a && c[1] === b) || (c[0] === b && c[1] === a))
const pinText = (p: ErcPin) => `${p.ref} Pin ${p.num}${p.name && p.name !== '~' && p.name !== p.num ? ' (' + p.name + ')' : ''}`
const typed = (p: ErcPin) => `${pinText(p)} [${TYPE_NAME[p.type] ?? p.type}]`
/** Unverträglichkeit zweier Pins. Mehrere gleichnamige Pins desselben Teils (z. B. zwei VOUT-Beine eines Reglers) gehören zusammen. */
/** Reglerausgang, den der Hersteller bei 3,3 V Versorgung an die Versorgung legen lässt: V3 des CH340 (WCH CH340, Datenblatt 1, Pin V3) */
const tiedOut = (p: ErcPin) => p.name === 'V3' && /CH340/i.test(p.value ?? '')
/** Komparatoren mit offenem Kollektor oder Drain, deren Symbol oft nur „Ausgang“ sagt: Mehrere an einer Leitung sind Absicht. Typen nach TI-Datenblättern (allgemeine Kenntnis, nicht nachgelesen) */
const OPEN_OUT = /(?<![A-Z0-9])(LM[123](11|39|93)|LM290[13]|LMV(331|339|393|7235)|TLV170[124])(?!\d)/i
const openOut = (p: ErcPin) => p.type === 'output' && OPEN_OUT.test(p.value ?? '')
const pairClash = (a: ErcPin, b: ErcPin) =>
  tiedOut(a) || tiedOut(b) ? undefined : a.ref === b.ref && a.type === b.type && a.name === b.name && a.name && a.name !== '~' && a.unit === b.unit ? undefined : clashOf(a.type, b.type)
/** Weitere Pins, die am selben Netz ebenfalls einen Fehler verursachen: Wer nur das genannte Paar trennt, hätte sonst noch einen Kurzschluss. */
function alsoText(n: ErcNet, a: ErcPin, b: ErcPin, level: Level): string {
  if (level !== 'error') return ''
  const more = n.pins.filter(p => p !== a && p !== b && n.pins.some(q => q !== p && pairClash(p, q)?.[2] === 'error'))
  return more.length ? `; ebenso ${more.slice(0, 8).map(typed).join(', ')}${more.length > 8 ? ` … (${more.length} weitere)` : ''}` : ''
}
const prefix = (ref: string) => (/^[A-Za-z]+/.exec(ref)?.[0] ?? '').toUpperCase()

/** Bauteile, die von außen speisen: Stecker, Klemmen, Batterien, Solarzellen, Netzteile. Prüfpunkte nicht – dort wird gemessen. */
const SOURCE = new Set(['J', 'P', 'X', 'CN', 'CON', 'CONN', 'TB', 'KL', 'ST', 'BU', 'BUS', 'USB', 'BT', 'BAT', 'SC', 'PS', 'G'])
/** Bauteile, die einen Reglerausgang haben können */
const OWN_OUT = new Set(['U', 'IC', 'VR', 'REG', 'PS'])
const RES = new Set(['R', 'RN', 'RV', 'NTC', 'TH']), COIL = new Set(['L', 'T', 'TR'])
/** Bauteile, die eine Versorgung weiterreichen: Sicherung, Drossel, Ferrit, Diode, Widerstand, Schalter, Brücke, Transistor, Relais. */
const PASS = new Set([...RES, ...COIL, 'F', 'FB', 'PTC', 'D', 'SW', 'S', 'JP', 'Q', 'K'])
const SIGNAL = new Set(['input', 'output', 'tri_state', 'bidirectional', 'open_collector', 'open_emitter'])
const GATE = /^(G|GATE|B|BASE|BASIS)\d*$/i, RELAY_COIL = /^(A[12]|COIL.*|SPULE.*)$/i, ANODE = /^(A|ANODE|\+)\d*$/i, CATHODE = /^(K|C|CATHODE|KATHODE|-)\d*$/i

/**
 * Wie ist jedes Netz gespeist? 0 = gar nicht, 1 = nur ein Signalausgang hängt daran, 2 = Versorgung (Reglerausgang, Stecker,
 * Batterie), jeweils auch über Durchlass-Bauteile. Der Unterschied zählt beim Weiterreichen: Ein Ausgang mit Pull-up nach VCC
 * oder mit einer LED nach VCC speist VCC nicht, ein Regler hinter Drossel und Sicherung schon.
 */
function feeds(nets: ErcNet[]): number[] {
  // Ausgang eines Reglers, den sein Symbol nur als „passiv" oder „Versorgungseingang" führt (Symbole aus EasyEDA, selbst angelegte Teile):
  // Es zählen Pinname und Bauteilliste, bei unbekanntem Typ ein Eingangspin VIN am selben Baustein
  const names = new Map<string, string[]>()
  for (const n of nets) for (const p of n.pins) if (OWN_OUT.has(prefix(p.ref))) { const l = names.get(p.ref); if (l) l.push(p.name); else names.set(p.ref, [p.name]) }
  const regOut = (p: ErcPin): boolean => {
    if (!OWN_OUT.has(prefix(p.ref)) || p.type !== 'passive' && p.type !== 'unspecified' && p.type !== 'power_in' && p.type !== 'free') return false
    const cls = findSeed(p.value ?? '', '', '')?.cls, reg = cls === 'ldo' || cls === 'switcher' || cls === 'psu', nm = p.name.replace(/[ _]/g, '')
    // Führt das Symbol einen Pin OUT als Versorgungspin, ist es ein Ausgang für die Versorgung (Laderegler, Lastschalter): Ein Eingang hieße anders
    if (/^(V?OUT\d?|VO\d?|\+VO(UT)?|V?SYS)$/i.test(nm)) return p.type === 'power_in' || reg || cls === undefined && (names.get(p.ref) ?? []).some(x => /^P?(V?IN|VI|VBAT)\d?$/i.test(x.replace(/[ _]/g, '')))
    return cls === 'switcher' && /^(SW|LX|PH|PHASE)\d?$/i.test(nm)
  }
  const grade = nets.map((n): number => n.pins.some(p => p.type === 'power_out' || SOURCE.has(prefix(p.ref)) || regOut(p)) ? 2
    // Ausgang, der Versorgungseingänge direkt speist oder dessen Netz wie eine Schiene heißt: ältere Reglersymbole führen VOUT als „Ausgang"
    // (an Masse speist ein Ausgang nichts: dort liegt höchstens ein stillgelegter)
    : n.pins.some(p => p.type === 'output') && !isGnd(n.name) ? n.pins.some(p => p.type === 'power_in') || isSupplyName(n.name) ? 2 : 1 : 0)
  // Netz, an dem nur Signalpins hängen: von hier kommt über einen Pull-up keine Versorgung
  const signal = nets.map(n => n.pins.some(p => SIGNAL.has(p.type)) && !n.pins.some(p => p.type === 'power_in' || p.type === 'power_out') && !isSupplyName(n.name))
  const coil = nets.map(n => n.pins.some(p => COIL.has(prefix(p.ref))))
  const parts = new Map<string, { i: number; p: ErcPin }[]>()
  nets.forEach((n, i) => { for (const p of n.pins) if (PASS.has(prefix(p.ref))) { const a = parts.get(p.ref); if (a) a.push({ i, p }); else parts.set(p.ref, [{ i, p }]) } })
  /** Was reicht das Bauteil vom Netz i (Pin a) an seinen Pin b weiter? */
  const through = (i: number, a: ErcPin, b: ErcPin): number => {
    const k = prefix(a.ref), g = grade[i]
    if (RES.has(k)) {
      const ohm = a.value ? parseOhm(a.value) : undefined
      if (ohm !== undefined && ohm <= 10) return g // Brücke, Messwiderstand, Filter
      return g < 2 || (signal[i] && ohm !== undefined && ohm >= 1000) ? 0 : g
    }
    if (GATE.test(a.name) || GATE.test(b.name)) return k === 'Q' || k === 'T' || k === 'TR' ? 0 : g // Gate und Basis steuern nur
    if (k === 'K' && [a, b].some(p => RELAY_COIL.test(p.name) || RELAY_COIL.test(p.num))) return 0 // Spule und Kontakte sind getrennt
    if (g === 1) {
      if (k === 'Q' || k === 'K' || k === 'SW' || k === 'S') return 0
      // Diode am Signalausgang: speist nur am Schaltknoten eines Wandlers (mit Drossel) oder in Flussrichtung, nicht als LED nach VCC
      if (k === 'D' && !coil[i] && !ANODE.test(a.name) && CATHODE.test(a.name)) return 0
    }
    return g
  }
  for (let grown = true; grown;) {
    grown = false
    for (const ps of parts.values()) for (const a of ps) if (grade[a.i]) for (const b of ps) if (grade[b.i] < grade[a.i]) {
      const g = through(a.i, a.p, b.p)
      if (g > grade[b.i]) { grade[b.i] = g; grown = true }
    }
  }
  return grade
}

/** Prüft die Netze eines Schaltplans. Netze mit einem einzigen Pin meldet der Aufrufer schon als „nicht angeschlossen". */
export function ercCheck(all: ErcNet[]): ErcIssue[] {
  const nets = all.some(n => n.pins.some(openOut)) ? all.map(n => n.pins.some(openOut) ? { ...n, pins: n.pins.map(p => openOut(p) ? { ...p, type: 'open_collector' } : p) } : n) : all
  const out: ErcIssue[] = []
  // 1) Pin-Arten, die sich nicht vertragen – je Netz die schwerste Paarung einmal
  for (const n of nets) {
    if (n.pins.length < 2) continue
    let worst: { a: ErcPin; b: ErcPin; level: Level; why: string } | null = null
    for (let i = 0; i < n.pins.length; i++) for (let j = i + 1; j < n.pins.length; j++) {
      const a = n.pins[i], b = n.pins[j]
      const c = pairClash(a, b)
      if (c && (!worst || (c[2] === 'error' && worst.level === 'warn'))) worst = { a, b, level: c[2], why: c[3] }
    }
    if (worst) out.push({ level: worst.level, text: `Netz ${n.name}: ${worst.why} – ${typed(worst.a)} und ${typed(worst.b)}` + alsoText(n, worst.a, worst.b, worst.level), at: worst.b.at })
    for (const p of n.pins) if (p.type === 'no_connect' && !p.nc) out.push({ level: 'error', text: `${pinText(p)} darf laut Symbol nicht beschaltet werden, hängt aber an ${n.name}`, at: p.at })
  }
  // Gegentakt-Ausgang, der fest an Masse oder an der eigenen Versorgung liegt: arbeitet er, ist das ein Kurzschluss. Nur ein Hinweis,
  // denn ein stillgelegter Ausgang liegt manchmal mit Absicht so. Reglerausgänge (3V3OUT an VCCIO) speisen das Netz und zählen nicht.
  for (const n of nets) for (const p of n.pins) {
    if (p.type !== 'output' || p.nc || n.pins.length < 2 || tiedOut(p) || /OUT/i.test(p.name) && /V/i.test(p.name) || netRole(p.name).role === 'rail') continue
    if (isGnd(n.name)) { if (!isGnd(p.name)) out.push({ level: 'warn', text: `${pinText(p)} ist ein Ausgang und liegt fest an ${n.name} – treibt er High, ist das ein Kurzschluss`, at: p.at }) }
    else if (n.pins.some(q => q.ref === p.ref && q.type === 'power_in')) out.push({ level: 'warn', text: `${pinText(p)} ist ein Ausgang und liegt fest an ${n.name} – treibt er Low, ist das ein Kurzschluss`, at: p.at })
  }
  // 2) Versorgungseingänge ohne Quelle. Quelle = Versorgungs-/Signalausgang oder ein speisendes Bauteil; weitergereicht über Durchlass-Bauteile.
  const fed = feeds(nets)
  const hungry: { net: ErcNet; need: ErcPin[] }[] = []
  nets.forEach((n, i) => {
    if (fed[i] || n.pins.length < 2) return
    const need = n.pins.filter(p => p.type === 'power_in')
    if (!need.length) return
    // ein einzelner Versorgungspin nur an Kondensatoren: Stützpin eines eingebauten Reglers (VCAP, UCAP, VINT, VREG) – der speist sich selbst
    if (need.length === 1 && n.pins.every(p => p === need[0] || prefix(p.ref) === 'C') && (n.name.startsWith('Net-(') || /VINT|CAP|VREG|VCORE|BYP|REF|LDO/i.test(n.name + ' ' + need[0].name))) return
    hungry.push({ net: n, need })
  })
  if (hungry.length === 1) {
    const { net: n, need } = hungry[0], more = need.length > 1 ? ` und ${need.length - 1} weitere` : ''
    const tp = [...new Set(n.pins.map(p => p.ref).filter(r => prefix(r) === 'TP'))]
    out.push({ level: 'warn', text: `Netz ${n.name} hat keine Quelle: ${pinText(need[0])}${more} ${need.length > 1 ? 'erwarten' : 'erwartet'} eine Versorgung, aber es hängt weder ein Regler noch ein Stecker oder eine Batterie daran${tp.length ? ` (${tp.length > 1 ? 'Prüfpunkte' : 'Prüfpunkt'} ${tp.slice(0, 3).join(', ')} ${tp.length > 1 ? 'zählen' : 'zählt'} nicht als Quelle)` : ''}`, at: need[0].at })
  } else if (hungry.length) {
    // mehrere: eine Zeile statt einer je Netz (ein Baustein ohne Stecker hätte sonst immer zwei)
    const list = hungry.slice(0, 6).map(h => `${h.net.name} (${h.need[0].ref} Pin ${h.need[0].num})`).join(', ')
    out.push({ level: 'warn', text: `Versorgungsnetze ohne Quelle: ${list}${hungry.length > 6 ? ' …' : ''} – an keinem hängt ein Stecker, eine Batterie oder ein Reglerausgang`, at: hungry[0].need[0].at })
  }
  // 3) Eingänge, deren Pegel niemand festlegt
  out.push(...floating(nets))
  return out
}

/** Bauteile, über die ein Pegel von einem Netz ins nächste kommt */
const LINKS = new Set([...RES, 'F', 'FB', 'PTC', 'L', 'SW', 'S', 'JP'])
/**
 * Netze nur aus Eingängen – auch solche, an denen dazu nur Prüfpunkte hängen oder Widerstände, die wieder bloß zu Eingängen führen.
 * Alles andere kann einen Pegel bringen und bleibt still: ein Kondensator (Reset mit Pull-up im Baustein, Sanftanlauf, Koppelkondensator),
 * ein Stecker, eine Versorgung oder Masse – und ein offenes Ende, das schon als „nicht angeschlossen" gemeldet ist.
 */
function floating(nets: ErcNet[]): ErcIssue[] {
  const out: ErcIssue[] = [], up = nets.map((_, i) => i)
  const find = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]]; return i }
  // Schaltknoten eines Wandlers („L1", „LX", „SW"): in manchen Symbolen als Eingang gezeichnet, dort schaltet aber der Baustein selbst
  const coil = (n: ErcNet) => n.pins.some(p => prefix(p.ref) === 'L') && n.pins.some(p => p.type === 'input' && /^(?:L\d?|LX\d?|SW\d?)$/i.test(p.name ?? ''))
  const link = (p: ErcPin) => LINKS.has(prefix(p.ref)) && (p.type === 'passive' || p.type === 'unspecified' || p.type === 'free')
  const at = new Map<string, number[]>()
  nets.forEach((n, i) => { for (const p of n.pins) if (link(p)) { const a = at.get(p.ref); if (a) a.push(i); else at.set(p.ref, [i]) } })
  for (const a of at.values()) for (const i of a) up[find(i)] = find(a[0])
  const level = new Set<number>() // Gruppen, in denen etwas den Pegel festlegen kann
  nets.forEach((n, i) => {
    if (n.pins.length < 2 || coil(n) || isGnd(n.name) || isSupplyName(n.name) || n.pins.some(p => p.type !== 'input' && prefix(p.ref) !== 'TP' && !(link(p) && at.get(p.ref)!.length > 1))) level.add(find(i))
  })
  const groups = new Map<number, ErcNet[]>()
  nets.forEach((n, i) => { const r = find(i); if (level.has(r)) return; const g = groups.get(r); if (g) g.push(n); else groups.set(r, [n]) })
  for (const g of groups.values()) {
    const pins = g.flatMap(n => n.pins), ins = pins.filter(p => p.type === 'input'), first = g.find(n => n.pins.some(p => p.type === 'input'))
    if (!first) continue
    const others = [...new Set(pins.filter(p => p.type !== 'input').map(p => p.ref))]
    out.push({ level: 'warn', text: `Netz ${first.name}: ${ins.length > 1 ? 'nur Eingänge' : 'nur ein Eingang'} (${ins.slice(0, 4).map(pinText).join(', ')}${ins.length > 4 ? ' …' : ''}) – niemand legt den Pegel fest${others.length ? `, auch ${others.slice(0, 4).join(', ')} nicht` : ''}`, at: ins[0].at })
  }
  return out
}
