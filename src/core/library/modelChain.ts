// Bausteine der automatischen 3D-Modellsuche (UI-frei): Modell einer passenden Bibliotheks-Bauform auf ein Bauteil
// übertragen und unter mehreren passenden KiCad-Bauformen die plausibelste wählen.
import type { Footprint, ModelRef } from '../model'
import { rotate } from '../geom'
import type { PadFit } from './padFit'

/**
 * Modell der Bibliotheks-Bauform auf das Bauteil übertragen. Versatz wie in KiCad/EasyEDA: mm, y nach oben, bezogen auf
 * den Ursprung der Bauform; die Drehung um z wirkt wie die Drehung der Pads (siehe modelPlacement: rz innen, rot außen).
 */
export function transferModel(m: ModelRef, fit: PadFit): ModelRef {
  const c = rotate({ x: m.offset[0], y: -m.offset[1] }, fit.rot)
  return { ...m, offset: [c.x + fit.shift.x, -(c.y + fit.shift.y), m.offset[2]], rotate: [m.rotate[0], m.rotate[1], m.rotate[2] - fit.rot] }
}

/** KiCad-Bibliotheken, die zu einem Bezeichner passen (R → Widerstände …). Leer = keine Vorliebe. */
const CATEGORY: [RegExp, RegExp][] = [
  [/^(R|RN|RV|VR)$/, /^(Resistor|Potentiometer|Varistor)/],
  [/^C$/, /^Capacitor/],
  [/^(L|FB|FL)$/, /^(Inductor|Ferrite)/],
  [/^LED$/, /^LED/],
  [/^(D|ZD|TVS)$/, /^(Diode|LED|Package_TO_SOT)/], // Dioden im SOT-23 liegen bei KiCad unter den Transistorgehäusen
  [/^(Q|T)$/, /^Package_(TO_SOT|DirectFET|SO|DFN_QFN)/],
  [/^(U|IC)$/, /^Package_/],
  [/^(J|CN|P|X|CON|H)$/, /^(Connector|TerminalBlock)/],
  [/^(Y|XTAL|OSC)$/, /^(Crystal|Oscillator)/],
  [/^(SW|S|BTN|KEY)$/, /^Button_Switch/],
  [/^F$/, /^(Fuse|Resistor_SMD)/], // SMD-Sicherung: Körper wie ein Chipwiderstand gleicher Größe
  [/^TP$/, /^TestPoint/],
  [/^K$/, /^Relay/],
  [/^BZ$/, /^Buzzer/],
  [/^BT$/, /^Battery/]
]
export const refCategory = (ref: string): RegExp | null => {
  const p = ref.replace(/[\d_.-].*$/, '').toUpperCase()
  return CATEGORY.find(([re]) => re.test(p))?.[1] ?? null
}

/** Zahlen und Wortteile eines Bauform-Namens („CAP-TH_BD12.5-P5.00" → 12.5, 5, CAP, TH …) für den Namensvergleich. */
export function nameTokens(name: string): { nums: Set<string>; words: Set<string> } {
  const n = (name.split(':').pop() ?? name).toUpperCase()
  const nums = new Set((n.match(/\d+(?:\.\d+)?/g) ?? []).map(v => /^0\d{3}$/.test(v) ? v : String(+v)))
  const words = new Set(n.split(/[^A-Z0-9.]+/).flatMap(t => t.split(/(?<=[A-Z])(?=\d)|(?<=\d)(?=[A-Z])/)).filter(t => /^[A-Z]{2,}$/.test(t)))
  return { nums, words }
}

/** Wie gut passt der Name einer Kandidaten-Bauform zum eingelesenen Namen? (gemeinsame Maße zählen doppelt) */
export function nameScore(own: string, cand: string): number {
  const a = nameTokens(own), b = nameTokens(cand)
  let s = 0
  for (const v of a.nums) if (b.nums.has(v)) s += 2
  // Gehäusefamilie (LFPAK, WSON, SMC …) wiegt mehr als Kürzel wie EP oder TL
  for (const w of a.words) if (b.words.has(w)) s += w.length >= 4 ? 3 : 1
  return s
}

/** Gehäusemaße aus dem Namen (mm, sortiert): EasyEDA „…_L3.0-W3.0…", KiCad „…_3x4mm…". null = nicht angegeben. */
export function bodyDims(name: string): [number, number] | null {
  const n = name.split(':').pop() ?? name
  const ee = /(?:^|[_-])L(\d+(?:\.\d+)?)-W(\d+(?:\.\d+)?)(?:[_-]|$)/i.exec(n)
  const kc = /_(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)(?:x\d+(?:\.\d+)?)?mm(?:_|$)/i.exec(n)
  const metric = /(?:^|_)(\d{2})(\d{2})Metric(?:_|$)/i.exec(n) // KiCad „C_0603_1608Metric" = 1,6 × 0,8 mm
  const m = ee ?? kc
  const d = m ? [+m[1], +m[2]] : metric ? [+metric[1] / 10, +metric[2] / 10] : null
  if (!d) return null
  d.sort((x, y) => x - y)
  return [d[0], d[1]]
}
/** Körperdurchmesser aus dem Namen: EasyEDA „BD5.9" (nicht „D0.6" = Drahtdurchmesser), KiCad „_D5.0mm". */
export function bodyDiameter(name: string): number | null {
  const n = name.split(':').pop() ?? name
  const m = /(?:^|[_-])BD(\d+(?:\.\d+)?)(?:[_-]|$)/i.exec(n) ?? /_D(\d+(?:\.\d+)?)mm(?:_|$)/i.exec(n)
  return m ? +m[1] : null
}
/** Einbaulage aus dem Namen: EasyEDA „…-V-…"/„…-H-…", KiCad „Vertical"/„Horizontal". */
export function mountDir(name: string): 'v' | 'h' | null {
  const n = (name.split(':').pop() ?? name).toUpperCase()
  if (/VERTICAL|(?:^|[_-])V(?:[_-]|$)/.test(n)) return 'v'
  if (/HORIZONTAL|(?:^|[_-])H(?:[_-]|$)/.test(n)) return 'h'
  return null
}
/** Widersprechen sich die Gehäusemaße beider Namen (mehr als 0,3 mm)? Fehlt eine Angabe, widerspricht nichts. */
export function dimsConflict(own: string, cand: string): boolean {
  const a = bodyDims(own), b = bodyDims(cand)
  if (a && b && (Math.abs(a[0] - b[0]) > 0.3 || Math.abs(a[1] - b[1]) > 0.3)) return true
  // Durchmesser: EasyEDA misst den Kragen (LED 5 mm → BD5.9), KiCad die Linse – darum 1 mm Spiel
  const da = bodyDiameter(own), db = bodyDiameter(cand)
  if (da && db && Math.abs(da - db) > 1) return true
  // stehend gegen liegend (gleiche Pads, ganz anderer Körper)
  const va = mountDir(own), vb = mountDir(cand)
  return !!va && !!vb && va !== vb
}
/** Nennen beide Namen Gehäusemaße, die übereinstimmen? (Bonus bei der Wahl zwischen gleich gut passenden Bauformen) */
export function dimsAgree(own: string, cand: string): boolean {
  const a = bodyDims(own), b = bodyDims(cand)
  return !!a && !!b && Math.abs(a[0] - b[0]) <= 0.1 && Math.abs(a[1] - b[1]) <= 0.1
}

/** Abweichung der Padgrößen (mm, Summe über alle Pads gleicher Nummer) – trennt z. B. R_0603 von LED_0603. */
export function padSizeDiff(own: Footprint['pads'], lib: Footprint['pads'], rot: number): number {
  let s = 0
  for (const p of own) {
    const q = lib.find(x => x.num === p.num); if (!q) continue
    const sw = rot % 180 ? [q.size.y, q.size.x] : [q.size.x, q.size.y]
    s += Math.abs(sw[0] - p.size.x) + Math.abs(sw[1] - p.size.y)
  }
  return s
}
