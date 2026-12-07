// Elektrische Regelprüfung des Schaltplans nach Pin-Arten (wie die ERC-Matrix in KiCad, neu geschrieben):
// welche Pin-Arten sich an einem Netz nicht vertragen, und welche Netze niemand speist oder treibt.
// Anders als in KiCad braucht es keine PWR_FLAG-Symbole: Stecker, Batterien, Prüfpunkte und alles, was über
// Sicherung, Drossel, Diode, Schalter oder Transistor an einer Quelle hängt, gilt von selbst als gespeist.
import type { Vec2 } from '../model'

export interface ErcPin { ref: string; num: string; name: string; type: string; at: Vec2; nc?: boolean; /** Teil eines mehrteiligen Bauteils */ unit?: number }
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
const prefix = (ref: string) => (/^[A-Za-z]+/.exec(ref)?.[0] ?? '').toUpperCase()

/** Bauteile, die von außen speisen: Stecker, Klemmen, Batterien, Prüfpunkte, Solarzellen. */
const SOURCE = new Set(['J', 'P', 'X', 'CN', 'CON', 'USB', 'BT', 'BAT', 'TP', 'SC', 'PS', 'G'])
/** Bauteile, die eine Versorgung weiterreichen: Sicherung, Drossel, Ferrit, Diode, Widerstand, Schalter, Brücke, Transistor, Relais. */
const PASS = new Set(['F', 'L', 'FB', 'D', 'R', 'RN', 'SW', 'S', 'JP', 'Q', 'K', 'T', 'TR', 'RV', 'NTC', 'PTC', 'TH'])
const DRIVES = new Set(['output', 'power_out', 'tri_state', 'bidirectional', 'open_collector', 'open_emitter'])

/** Prüft die Netze eines Schaltplans. Netze mit einem einzigen Pin meldet der Aufrufer schon als „nicht angeschlossen". */
export function ercCheck(nets: ErcNet[]): ErcIssue[] {
  const out: ErcIssue[] = []
  // 1) Pin-Arten, die sich nicht vertragen – je Netz die schwerste Paarung einmal
  for (const n of nets) {
    if (n.pins.length < 2) continue
    let worst: { a: ErcPin; b: ErcPin; level: Level; why: string } | null = null
    for (let i = 0; i < n.pins.length; i++) for (let j = i + 1; j < n.pins.length; j++) {
      const a = n.pins[i], b = n.pins[j]
      if (a.ref === b.ref && a.type === b.type && a.name === b.name && a.name && a.name !== '~' && a.unit === b.unit) continue // mehrere gleichnamige Pins desselben Teils (z. B. zwei VOUT-Beine eines Reglers)
      const c = clashOf(a.type, b.type)
      if (c && (!worst || (c[2] === 'error' && worst.level === 'warn'))) worst = { a, b, level: c[2], why: c[3] }
    }
    if (worst) out.push({ level: worst.level, text: `Netz ${n.name}: ${worst.why} – ${pinText(worst.a)} [${TYPE_NAME[worst.a.type] ?? worst.a.type}] und ${pinText(worst.b)} [${TYPE_NAME[worst.b.type] ?? worst.b.type}]`, at: worst.b.at })
    for (const p of n.pins) if (p.type === 'no_connect' && !p.nc) out.push({ level: 'error', text: `${pinText(p)} darf laut Symbol nicht beschaltet werden, hängt aber an ${n.name}`, at: p.at })
  }
  // 2) Versorgungseingänge ohne Quelle. Quelle = Versorgungs-/Signalausgang oder ein speisendes Bauteil; weitergereicht über Durchlass-Bauteile.
  const fed = new Set<number>()
  nets.forEach((n, i) => { if (n.pins.some(p => p.type === 'power_out' || p.type === 'output' || SOURCE.has(prefix(p.ref)))) fed.add(i) })
  const netsOfPart = new Map<string, Set<number>>()
  nets.forEach((n, i) => { for (const p of n.pins) if (PASS.has(prefix(p.ref))) { let s = netsOfPart.get(p.ref); if (!s) netsOfPart.set(p.ref, s = new Set()); s.add(i) } })
  for (let grown = true; grown;) {
    grown = false
    for (const s of netsOfPart.values()) if ([...s].some(i => fed.has(i))) for (const i of s) if (!fed.has(i)) { fed.add(i); grown = true }
  }
  const hungry: { net: ErcNet; need: ErcPin[] }[] = []
  nets.forEach((n, i) => {
    if (fed.has(i) || n.pins.length < 2) return
    const need = n.pins.filter(p => p.type === 'power_in')
    if (!need.length) return
    // ein einzelner Versorgungspin nur an Kondensatoren: Stützpin eines eingebauten Reglers (VCAP, VINT, VREG) – der speist sich selbst
    if (need.length === 1 && n.pins.every(p => p === need[0] || prefix(p.ref) === 'C') && (n.name.startsWith('Net-(') || /VINT|VCAP|VREG|VCORE|BYP|REF|LDO/i.test(n.name + ' ' + need[0].name))) return
    hungry.push({ net: n, need })
  })
  if (hungry.length === 1) {
    const { net: n, need } = hungry[0], more = need.length > 1 ? ` und ${need.length - 1} weitere` : ''
    out.push({ level: 'warn', text: `Netz ${n.name} hat keine Quelle: ${pinText(need[0])}${more} ${need.length > 1 ? 'erwarten' : 'erwartet'} eine Versorgung, aber es hängt weder ein Regler noch ein Stecker oder eine Batterie daran`, at: need[0].at })
  } else if (hungry.length) {
    // mehrere: eine Zeile statt einer je Netz (ein Baustein ohne Stecker hätte sonst immer zwei)
    const list = hungry.slice(0, 6).map(h => `${h.net.name} (${h.need[0].ref} Pin ${h.need[0].num})`).join(', ')
    out.push({ level: 'warn', text: `Versorgungsnetze ohne Quelle: ${list}${hungry.length > 6 ? ' …' : ''} – an keinem hängt ein Stecker, eine Batterie oder ein Reglerausgang`, at: hungry[0].need[0].at })
  }
  // 3) Signalnetze, die nur aus Eingängen bestehen
  for (const n of nets) {
    if (n.pins.length < 2 || !n.pins.every(p => p.type === 'input')) continue
    if (n.pins.some(p => DRIVES.has(p.type))) continue
    out.push({ level: 'warn', text: `Netz ${n.name}: nur Eingänge (${n.pins.slice(0, 4).map(pinText).join(', ')}${n.pins.length > 4 ? ' …' : ''}) – niemand legt den Pegel fest`, at: n.pins[0].at })
  }
  return out
}
