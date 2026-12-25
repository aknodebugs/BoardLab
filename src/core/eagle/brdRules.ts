// EAGLE/Fusion: Entwurfsregeln (Abschnitt „designrules"), Netzklassen und Lagenaufbau. Die Regeln bestimmen in EAGLE auch
// die Form der Pads und Vias: Steht in der Bibliothek kein Durchmesser, ergibt er sich aus Bohrung und Restring.
//   rv… Restring als Anteil der Bohrung, rl… dessen Grenzen · ps… Form und Verlängerung der Pads · sr… Eckenrundung der SMDs
//   mv…/ml… Rand von Lötstopp und Paste (Anteil der kleineren Seite, Grenzen) · sl… Wärmefallen · md… Abstände ·
//   ms… kleinste Maße · mtCopper/mtIsolate Kupfer- und Isolierdicken je Lagennummer
import type { Board } from '../model'
import { defaultRules, fileRules, type DesignRules, type NetClass } from '../rules'
import { matchStackup, type Dielectric, type StackupRef } from '../stackup'
import { INNER_CU, OUTER_CU } from '../edit/layers'
import { clamp, cuRank, layerId, len, num, r4, yes } from './brdFile'
import { all, pick, type XmlNode } from './xml'

/** Vorgaben von EAGLE für Werte, die in der Datei fehlen */
const STD: Record<string, string> = {
  layerSetup: '(1*16)', mtCopper: '', mtIsolate: '', rvPadTop: '0.25', rvPadInner: '0.25', rvPadBottom: '0.25', rvViaOuter: '0.25', rvViaInner: '0.25', rvMicroViaOuter: '0.25', rvMicroViaInner: '0.25',
  rlMinPadTop: '10mil', rlMaxPadTop: '20mil', rlMinPadInner: '10mil', rlMaxPadInner: '20mil', rlMinPadBottom: '10mil', rlMaxPadBottom: '20mil', rlMinViaOuter: '8mil', rlMaxViaOuter: '20mil', rlMinViaInner: '8mil', rlMaxViaInner: '20mil',
  rlMinMicroViaOuter: '4mil', rlMaxMicroViaOuter: '20mil', rlMinMicroViaInner: '4mil', rlMaxMicroViaInner: '20mil', psTop: '-1', psBottom: '-1', psFirst: '-1', psElongationLong: '100', psElongationOffset: '100',
  mvStopFrame: '1', mvCreamFrame: '0', mlMinStopFrame: '4mil', mlMaxStopFrame: '4mil', mlMinCreamFrame: '0mil', mlMaxCreamFrame: '0mil', mlViaStopLimit: '0mil', srRoundness: '0', srMinRoundness: '0mil', srMaxRoundness: '0mil',
  slThermalIsolate: '10mil', slThermalsForVias: '0', useDiameter: '13', msMicroVia: '9.99mm'
}
/** Bits von useDiameter: Hier zählt auch der Durchmesser aus Bibliothek oder Via, wenn er größer ist als der Restring verlangt */
const USE = { padTop: 1, padInner: 2, padBottom: 4, viaOuter: 8, viaInner: 16, microOuter: 32, microInner: 64 }
export type Face = 'top' | 'inner' | 'bottom'
/** Pad-Formen in der Reihenfolge ihrer Nummern in den Regeln (−1 = wie in der Bibliothek) */
export const PAD_SHAPES = ['square', 'round', 'octagon'] as const

export interface CuLayer { id: string; name: string }
export interface BrdRules {
  /** Kupferlagen von oben nach unten */
  copper: CuLayer[]
  /** einseitige Platine: die Lage, auf der es Kupfer gibt */
  only?: string
  stack: { thickness: number; copperThickness: Record<string, number>; stackup?: StackupRef }
  /** Durchmesser eines Durchsteckpads auf einer Lage */
  padDia(drill: number, given: number, face: Face): number
  viaDia(drill: number, given: number, inner: boolean, micro: boolean): number
  /** Via mit sehr kleiner Bohrung zur Nachbarlage */
  isMicro(drill: number): boolean
  padShape(own: string, first: boolean, face: Face): string
  /** Länge zur Breite bei „long" und „offset" */
  elongation(offset: boolean): number
  /** Eckenradius eines SMD-Pads mit der kleineren Seite s */
  smdRadius(roundness: number, s: number): number
  /** Rand der Lötstopp-Öffnung um eine Form mit der kleineren Seite s; Paste entsprechend, positiv = kleiner als das Pad */
  stopFrame(s: number): number
  creamFrame(s: number): number
  /** Vias bis zu dieser Bohrung bleiben vom Lötstopp bedeckt */
  viaStopLimit: number
  thermalGap: number; thermalVias: boolean
  /** Kupfer zur Platinenkante und zu Löchern ohne Kupfer; 0 = in EAGLE nicht geprüft */
  edge: number
  /** Abstand einer Fläche zu anderen Netzen, wenn sie selbst keinen größeren verlangt */
  wireGap: number
  design(board: Board, netClass: string[]): DesignRules
  warnings: string[]
}

const de = (v: number, n = 3) => v.toLocaleString('de-DE', { maximumFractionDigits: n })

export function readRules(board: XmlNode, usedCopper: string[]): BrdRules {
  const warnings: string[] = [], dr = pick(board, 'designrules'), own = new Map(all(dr, 'param').map(p => [p.a.name ?? '', p.a.value ?? '']))
  const s = (k: string) => own.get(k) ?? STD[k] ?? '', L = (k: string) => len(s(k)), N = (k: string) => num(s(k))
  if (!own.size) warnings.push('Die Datei enthält keine Entwurfsregeln. Für Restringe, Lötstopp und Abstände gelten die Vorgaben von EAGLE bzw. des Fertigers.')

  // ---------- Lagen ----------
  // „(1+2*15+16)": Lagen von oben nach unten, * = Kern, + = Prepreg; [2:…:15] nennt, wie weit Sacklöcher reichen
  const setup = s('layerSetup').replace(/\[\s*\w+\s*:/g, '[').replace(/:\s*\w+\s*\]/g, ']'), toks = setup.match(/\w+|[*+]/g) ?? []
  const ids: string[] = [], core: boolean[] = []
  for (const t of toks) if (t === '*' || t === '+') core[Math.max(0, ids.length - 1)] = t === '*'; else { const id = layerId(t); if (Number.isFinite(cuRank(id)) && !ids.includes(id)) ids.push(id) }
  if (!own.has('layerSetup') || !ids.length) { ids.length = 0; ids.push(...new Set(['1', '16', ...usedCopper])); if (own.has('layerSetup')) warnings.push(`Der Lagenaufbau „${s('layerSetup').slice(0, 40)}" ist nicht lesbar. BoardLab nimmt die Lagen, auf denen Kupfer liegt.`) }
  ids.sort((a, b) => cuRank(a) - cuRank(b))
  const only = ids.length === 1 ? ids[0] === '16' ? 'B.Cu' : 'F.Cu' : undefined
  if (only) { ids.length = 0; ids.push('1', '16'); warnings.push(`Die Platine ist einseitig (nur Kupfer ${only === 'B.Cu' ? 'unten' : 'oben'}). BoardLab führt sie mit zwei Kupferlagen, die andere bleibt leer.`) }
  if (!ids.includes('1')) ids.unshift('1')
  if (!ids.includes('16')) ids.push('16')
  const copper = ids.map((id, i): CuLayer => ({ id, name: i === 0 ? 'F.Cu' : i === ids.length - 1 ? 'B.Cu' : `In${i}.Cu` })), n = copper.length

  const list = (k: string) => s(k).split(/\s+/).filter(Boolean).map(v => len(v, NaN)), cu = list('mtCopper'), iso = list('mtIsolate')
  /** Platz in den Dickenlisten: Lagennummer − 1, die Unterseite steht immer an 16. Stelle (bzw. am Ende) */
  const slot = (id: string, l: number[]) => id === '16' ? Math.max(15, l.length - 1) : cuRank(id) - 1
  // Vorgabe von EAGLE: überall 35 µm Kupfer, 1,5 mm unter der ersten Lage, danach abwechselnd 0,15 und 0,2 mm
  const cuStd = cu.length > 0 && cu.every(v => Math.abs(v - 0.035) < 1e-6), inner = copper.slice(1, -1)
  const copperThickness = Object.fromEntries(copper.map((c, i) => { const t = cu[slot(c.id, cu)]; return [c.name, i > 0 && i < n - 1 && (cuStd || !(t > 0)) ? INNER_CU : t > 0 ? r4(t) : OUTER_CU] }))
  if (inner.length && cuStd) warnings.push('Die Kupferdicken in den Entwurfsregeln stehen auf den Vorgabewerten von EAGLE (überall 35 µm). Für die Innenlagen rechnet BoardLab mit den üblichen 17,5 µm. Die echte Dicke bitte im Lagen-Dialog eintragen.')
  const gaps = copper.slice(0, -1).map(c => iso[slot(c.id, iso)]), known = gaps.every(g => g > 0.005)
  const untouched = n > 2 && gaps.slice(1).every((g, i) => { const k = slot(copper[i + 1].id, iso); return Math.abs(g - (k % 2 ? 0.15 : 0.2)) < 1e-6 })
  let thickness = 1.6, stackup: StackupRef | undefined
  const sum = Object.values(copperThickness).reduce((a, b) => a + b, 0) + gaps.reduce((a, b) => a + (b > 0 ? b : 0), 0)
  if (known && !untouched && sum >= 0.15 && sum < 10) {
    // aufs übliche Nennmaß, wenn es auf 5 % passt (der Aufbau nennt Kupfer und Laminat ohne Lack)
    thickness = [0.4, 0.6, 0.8, 1, 1.2, 1.6, 2, 2.4, 3.2].find(t => Math.abs(t - sum) <= 0.05 * t) ?? Math.round(sum * 1000) / 1000
    if (n > 2) {
      const diel: Dielectric[] = gaps.map((h, i) => core[i] ? { kind: 'core', material: 'Kern', h: r4(h), er: 4.6 } : { kind: 'prepreg', h: r4(h), er: 4.4 })
      stackup = matchStackup(n, diel) ?? { id: 'eagle', diel }
      warnings.push('EAGLE nennt zum Lagenaufbau nur die Dicken. Für die Impedanz nimmt BoardLab εr 4,4 (Prepreg) und 4,6 (Kern) an – Richtwerte für FR4.')
    }
  } else if (!known) warnings.push('Die Datei nennt keine brauchbaren Dicken für den Lagenaufbau. BoardLab nimmt 1,6 mm und den üblichen Aufbau an.')
  else warnings.push(`Der Lagenaufbau in den Entwurfsregeln steht auf den Vorgabewerten von EAGLE (zusammen ${de(sum, 2)} mm). BoardLab nimmt 1,6 mm und den üblichen Aufbau an. Die echte Dicke bitte im Lagen-Dialog eintragen.`)

  // Zwei Lagen: Die Werte der Datei gelten, sind aber oft nie eingetragen worden
  if (n === 2 && known) {
    const dk = Math.abs(gaps[0] - 1.5) < 1e-6, what = [cuStd ? 'die Kupferdicke (35 µm)' : '', dk ? 'die Dicke des Laminats (1,5 mm)' : ''].filter(Boolean)
    if (what.length) warnings.push(`In den Entwurfsregeln ${what.length > 1 ? 'stehen' : 'steht'} ${what.join(' und ')} auf ${what.length > 1 ? 'den Vorgabewerten' : 'dem Vorgabewert'} von EAGLE. BoardLab rechnet mit ${de(copperThickness['F.Cu'] * 1000, 1)} µm Kupfer und ${de(thickness)} mm Platinendicke. Bitte prüfen: Strom- und Wärmewerte hängen daran.`)
  }

  // ---------- Pads und Vias ----------
  const use = Math.round(N('useDiameter')), ring = (k: string, d: number) => clamp(num(s('rv' + k)) * d, L('rlMin' + k), L('rlMax' + k))
  const dia = (k: string, bit: number, drill: number, given: number) => { const min = drill + 2 * ring(k, drill); return use & bit ? Math.max(min, given) : min }
  const KEY = { top: 'PadTop', inner: 'PadInner', bottom: 'PadBottom' }, BIT = { top: USE.padTop, inner: USE.padInner, bottom: USE.padBottom }
  const frame = (v: string, lo: string, hi: string, side: number) => { const f = N(v) * side; return clamp(f, L(lo), L(hi)) }

  // ---------- Abstände ----------
  // Geprüft wird mit dem kleinsten Abstand für Leiterbahnen, Durchsteckpads und Vias. Der Wert für SMD-Pads untereinander steht
  // oft fast auf null (1 mil): Als Grundregel genommen, gälten damit auch viel zu enge Leiterbahnen als in Ordnung.
  const GAPS = ['mdWireWire', 'mdWirePad', 'mdWireVia', 'mdPadPad', 'mdPadVia', 'mdViaVia', 'mdSmdPad', 'mdSmdVia', 'mdSmdSmd'], given = GAPS.map(L).filter(v => v > 0), main = GAPS.slice(0, 6).map(L).filter(v => v > 0)
  const wireGap = Math.max(0, ...GAPS.slice(0, 3).map(L)), smdGap = Math.min(...GAPS.slice(6).map(L).filter(v => v > 0)), clearance = given.length ? r4(Math.min(...(main.length ? main : given))) : undefined, edge = r4(Math.max(0, L('mdCopperDimension')))

  return {
    copper, ...(only ? { only } : {}), stack: { thickness, copperThickness, ...(stackup ? { stackup } : {}) },
    padDia: (drill, given, face) => dia(KEY[face], BIT[face], drill, given),
    viaDia: (drill, given, inner, micro) => dia((micro ? 'MicroVia' : 'Via') + (inner ? 'Inner' : 'Outer'), micro ? (inner ? USE.microInner : USE.microOuter) : inner ? USE.viaInner : USE.viaOuter, drill, given),
    isMicro: drill => drill >= L('msMicroVia') - 1e-9 && drill < L('msDrill') - 1e-9,
    padShape(own, first, face) {
      // innen sind Pads immer rund; außen geht die Vorgabe der Regeln der Bibliothek vor
      if (face === 'inner') return 'round'
      const f = first ? PAD_SHAPES[N('psFirst')] : undefined
      return f ?? PAD_SHAPES[N(face === 'top' ? 'psTop' : 'psBottom')] ?? own
    },
    elongation: offset => 1 + clamp(N(offset ? 'psElongationOffset' : 'psElongationLong'), 0, 1000) / 100,
    smdRadius: (roundness, side) => { const v = N('srRoundness'), r = v > 0 ? clamp(v / 100 * side / 2, L('srMinRoundness'), L('srMaxRoundness') || side / 2) : 0; return Math.min(side / 2, Math.max(clamp(roundness, 0, 100) / 100 * side / 2, r)) },
    stopFrame: side => frame('mvStopFrame', 'mlMinStopFrame', 'mlMaxStopFrame', side),
    creamFrame: side => frame('mvCreamFrame', 'mlMinCreamFrame', 'mlMaxCreamFrame', side),
    viaStopLimit: L('mlViaStopLimit'), thermalGap: L('slThermalIsolate') || 0.254, thermalVias: yes(s('slThermalsForVias'), false), edge, wireGap,

    design(b, netClass) {
      const d = defaultRules(b), msDrill = r4(L('msDrill')), msWidth = r4(L('msWidth'))
      const classes = all(pick(board, 'classes'), 'class').map(c => ({ nr: c.a.number ?? '', name: c.a.name || `Klasse ${c.a.number}`, width: r4(len(c.a.width)), drill: r4(len(c.a.drill)), gap: new Map(all(c, 'clearance').map(k => [k.a.class ?? '', r4(len(k.a.value))])) }))
      /** Abstand zwischen zwei Klassen; die Tabelle steht nur in einer der beiden */
      const between = (a: string, c: string) => Math.max(classes.find(k => k.nr === a)?.gap.get(c) ?? 0, classes.find(k => k.nr === c)?.gap.get(a) ?? 0)
      // Klasse 0 gilt für alle Netze ohne eigene Klasse; es zählt immer der größere Wert aus Klasse und Entwurfsregeln
      const std = classes.find(c => c.nr === '0'), track = Math.max(msWidth, std?.width ?? 0) || undefined, drill = Math.max(msDrill, std?.drill ?? 0) || undefined
      const viaOf = (v: number) => r4(v + 2 * ring('ViaOuter', v)), base = clearance ?? d.clearance
      const out: NetClass[] = [], lost: string[] = []
      for (const c of classes) {
        if (c.nr === '0') continue
        const nets = b.nets.filter((name, i) => name && netClass[i] === c.nr); if (!nets.length) continue
        const gap = between(c.nr, '0'), inner = between(c.nr, c.nr)
        out.push({
          name: c.name, nets, ...(gap > base ? { clearance: gap } : {}), ...(inner && inner !== gap && Math.max(inner, base) !== Math.max(gap, base) ? { inner: Math.max(inner, base) } : {}),
          ...(c.width > (track ?? 0) ? { trackWidth: c.width } : {}), ...(c.drill > (drill ?? 0) ? { viaDrill: c.drill, viaDia: viaOf(c.drill) } : {})
        })
        for (const o of classes) if (o.nr !== '0' && +o.nr > +c.nr && between(c.nr, o.nr) > Math.max(gap, between(o.nr, '0'), base)) lost.push(`${c.name} zu ${o.name}: ${de(between(c.nr, o.nr))} mm`)
      }
      if (lost.length) warnings.push(`Diese Abstände zwischen zwei Netzklassen kennt BoardLab nur einzeln und prüft sie nicht: ${lost.slice(0, 6).join(', ')}${lost.length > 6 ? ' …' : ''}.`)
      const spread = given.length ? Math.max(...given) : 0, wire = Math.max(wireGap, between('0', '0'))
      if (clearance && spread > clearance + 1e-3) warnings.push(`Die Entwurfsregeln verlangen je Objektart verschiedene Abstände (${de(Math.min(...given))} bis ${de(spread)} mm). BoardLab prüft alle mit ${de(clearance)} mm.`)
      if (clearance && smdGap < clearance - 1e-3) warnings.push(`Zwischen SMD-Pads und zu Vias erlauben die Entwurfsregeln ${de(smdGap)} mm, sonst mindestens ${de(clearance)} mm. BoardLab prüft auch die SMD-Pads mit ${de(clearance)} mm und kann dort strenger sein als EAGLE.`)
      return fileRules(b, {
        clearance: Math.max(clearance ?? 0, between('0', '0')) || undefined, trackWidth: track, viaDrill: drill, viaDia: drill ? viaOf(drill) : undefined, edge: edge || undefined, classes: out, origin: 'aus der EAGLE-Datei',
        ...(clearance && wire > clearance + 1e-6 ? { clearanceStd: r4(wire) } : {})
      })
    },
    warnings
  }
}
