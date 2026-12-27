// EasyEDA Pro: Entwurfsregeln (RULE, RULE_SELECTOR, NET) und Lagenaufbau (LAYER_PHYS) aus dem Platinen-Dokument.
// Alle Maße stehen in mil – auch dann, wenn als Anzeigeeinheit „mm" eingetragen ist (an mehreren Projekten nachgemessen:
// Leiterbahn 10, Abstand 4,0157, Bohrungsradius 6,0039 stehen in beiden Fällen gleich in der Datei). Einzelne Regeln stehen
// dennoch in mm (Leiterbahn 0,127/0,254/2,54): inMil erkennt sie daran, dass sie in mil unter der kleinsten Fertigungsgrenze lägen.
import type { Board, Pour } from '../model'
import { defaultRules, fileRules, type DesignRules, type DiffPair, type LengthGroup, type NetClass } from '../rules'
import { matchStackup, type Dielectric } from '../stackup'
import { INNER_CU, OUTER_CU } from '../edit/layers'
import { mm, num, str, type Rec } from './proShapes'

interface RawObj { type: string; id: string; d: Rec }
const r4 = (v: number) => Math.round(v * 1e4) / 1e4
const len = (v: unknown) => r4(mm(v))
/** Größter Verlegeabstand, den die Tabelle für alles vorgeben darf: Darüber (z. B. eine Zeile für hohe Spannung) käme zwischen Pads keine Bahn mehr hindurch (Richtwert) */
const WIDE_MAX = 1
const idOf = (o: RawObj): unknown[] => { try { const a = JSON.parse(o.id) as unknown; return Array.isArray(a) ? a : [] } catch { return [] } }
const list = (v: unknown): Rec[] => Array.isArray(v) ? v as Rec[] : []
const rec = (v: unknown): Rec => v && typeof v === 'object' && !Array.isArray(v) ? v as Rec : {}

/**
 * Kennwert einer Regel: in mil immer mindestens 1 (25 µm); kleiner und mit Einheit „mm" heißt, die Regel steht wirklich in mm.
 * Aufweitungen dürfen kleiner sein: Dort gilt erst ein Wert unter 0,2 als mm (0,2 mil wären 5 µm, das gibt es nicht). In allen
 * geprüften Projekten stehen Aufweitung (2) und Längentoleranz (1000) auch bei Einheit „mm" in mil.
 */
const PROBE: Record<string, (c: Rec) => unknown[]> = {
  TRACK: c => list(rec(c.track).content).flatMap(x => [x.stroMin, x.stroDef]), RADIUS: c => [c.minRadius, c.defRadius], SAFE: c => list(c.safeSpacing).map(x => (x.content as number[][] | undefined)?.[0]?.[0]),
  COPPER: c => [...list(rec(c.sglPad).content), ...list(rec(c.mulPad).content)].map(x => x.spoWidth), DIFFER_ENTAIL: c => list(rec(c.stroWidth).content).map(x => x.stroDef),
  // ohne Angabe an den Pads zählen die Vias; dort gilt ein Wert unter 1 als mm (−0,3 mil gäbe es nicht), deshalb durch 5
  SOLDER: c => [c.padTopExpan, c.padBotExpan].some(x => num(x)) ? [c.padTopExpan, c.padBotExpan].map(x => Math.abs(num(x))) : [c.viaTopExpan, c.viaBotExpan].map(x => Math.abs(num(x)) / 5), OTHER: c => [c.holeClearance], PASTE: c => [c.padTopExpan, c.padBotExpan].map(x => Math.abs(num(x))), NET_LENGTH_TOLERANCE: c => [c.netLengthTolerance]
}
const MIL_FROM: Record<string, number> = { SOLDER: 0.2, PASTE: 0.2 }
function inMil(kind: string, c: Rec): Rec {
  const v = (PROBE[kind]?.(c) ?? []).map(x => num(x)).filter(x => x > 0)
  if (c.unit !== 'mm' || !v.length || Math.max(...v) >= (MIL_FROM[kind] ?? 1)) return c
  const up = (x: unknown, k = ''): unknown => typeof x === 'number' ? /^(layerId|spoAng)$/.test(k) ? x : x / 0.0254 : Array.isArray(x) ? x.map(y => up(y)) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([q, y]) => [q, up(y, q)])) : x
  return up(c) as Rec
}

type Sel = { kind: string; name: string; order: number; v: Rec }
export interface ProRules {
  /** Lötstopp-Aufweitung um Pads in mm, Prüfpunkte getrennt; Vias offen, wenn > −Restring */
  mask: number; viaMaskTop: number; viaMaskBottom: number
  /** Rand der Pastenöffnung für SMD-Pads ohne eigene Angabe, in mil wie am Pad (oben und unten; stark negativ = keine Paste) */
  paste: [number, number]
  /** Regeln, die an Gebieten, Lagen, Bauteilen oder Bauformen hängen und hier nicht gelten */
  unused: string[]
  /** Vorgaben einer Kupferfläche (Netz und Lagen-Nummer der Datei); plane = Gebiet einer Versorgungsebene, für sie gilt eine eigene Regel */
  pour(net: string, layerId: number, plane?: boolean): Pick<Pour, 'clearance' | 'edgeClearance' | 'connect' | 'connectSmd' | 'thermalGap' | 'spokeWidth' | 'minWidth'>
  /** Anfangs- und Endlage (Nummern der Datei) einer Sackloch-Regel, soweit lesbar */
  blind(name: string): [number, number] | null
  /** Kantenabstand, den die Datei für Leiterbahnen verlangt (mm) */
  trackEdge?: number
  /** Abstand, den die Datei an Pads verlangt, falls er größer ist als der zwischen Leiterbahnen (mm). EasyEDA gibt dort
   *  0,152 mm vor, zwischen Bahnen 0,102 mm – mit nur einem Wert bliebe eine zu enge Stelle am Pad unbemerkt. Netze mit eigener Abstandsregel haben ihren eigenen Wert. */
  padGap(net: string): number | undefined
  /** Entwurfsregeln der Platine; undefined, wenn die Datei keine enthält. pourEdge = Kantenabstand der Kupferflächen: EasyEDA erlaubt
   *  ihnen meist weniger als Leiterbahnen, BoardLab prüft alles Kupfer mit einem Wert – dann gilt der kleinere, sonst wäre jede Fläche ein Fehler */
  design(board: Board, pourEdge?: number): DesignRules | undefined
}

export function readProRules(objs: RawObj[]): ProRules {
  const rules = new Map<string, Rec>(), dflt = new Map<string, string>(), sels: Sel[] = []
  const nets: { name: string; pair: string; pos: boolean; group: string }[] = []
  for (const o of objs) {
    if (o.type === 'RULE') {
      const [, kind, name] = idOf(o).map(str); if (!kind) continue
      rules.set(kind + '|' + name, inMil(kind, rec(o.d.ruleContext)))
      if (o.d.ruleState === 'DEFAULT' || !dflt.has(kind)) dflt.set(kind, name)
    } else if (o.type === 'RULE_SELECTOR') {
      const s = idOf(o)[1]; if (!Array.isArray(s)) continue
      sels.push({ kind: str(s[0]), name: str(s[1]), order: num(o.d.ruleOrder), v: rec(o.d.ruleKeyValue) })
    } else if (o.type === 'NET') {
      const name = str(idOf(o)[1]); if (name) nets.push({ name, pair: str(o.d.differentialName), pos: !!o.d.isPositiveNet, group: str(o.d.equalLengthGroupName) })
    }
  }
  const ctx = (kind: string, name?: string): Rec | undefined => rules.get(kind + '|' + (name || dflt.get(kind) || '')) ?? rules.get(kind + '|' + (dflt.get(kind) ?? ''))
  /** Name der zugewiesenen Regel, falls sie von der Vorgabe abweicht (Werte stehen als "Name" oder ["Name", …]) */
  const named = (s: Sel | undefined, kind: string): string | undefined => {
    const v = s?.v[kind], n = Array.isArray(v) ? str(v[0]) : str(v)
    return n && n !== 'default' && n !== dflt.get(kind) && rules.has(kind + '|' + n) ? n : undefined
  }
  const selOf = (kind: string, name: string) => sels.find(s => s.kind === kind && s.name === name)
  const byLayer = (v: unknown, layerId: number): Rec | undefined => { const l = list(v); return l.find(x => num(x.layerId) === layerId) ?? l[0] }
  /** Abstandstabelle: Zeilen/Spalten 0 = Leiterbahn … 7 = Kupferfläche, 11 = Platinenkante */
  const safe = (c: Rec | undefined, layerId: number, a: number, b: number): number | undefined => {
    const row = (byLayer(c?.safeSpacing, layerId)?.content as number[][] | undefined)?.[a]
    const v = Array.isArray(row) ? num(row[b], NaN) : NaN
    return Number.isFinite(v) && v > 0 ? len(v) : undefined
  }
  // ruleOrder: kleinere Zahl geht vor (Formatbeschreibung von EasyEDA Pro, „Rule Selector"); bei gleicher Zahl das Netz vor Paar und Längengruppe
  const netRule = (kind: string, net: string): string | undefined => {
    const n = nets.find(x => x.name === net), l = [selOf('NET', net), n?.pair ? selOf('DIFF_PAIR', n.pair) : undefined, n?.group ? selOf('EQ_LEN_GRP', n.group) : undefined].filter((s): s is Sel => !!s)
    for (const s of l.sort((a, b) => a.order - b.order)) { const r = named(s, kind); if (r) return r }
    return undefined
  }
  const sm = ctx('SOLDER'), ps = ctx('PASTE')
  // Bahn zur Kante: größter Wert über alle Lagen – die Tabelle kann je Lage eine andere Zahl nennen
  const edges = list(ctx('SAFE')?.safeSpacing).map(x => safe({ safeSpacing: [x] }, num(x.layerId), 11, 0)).filter((v): v is number => !!v), trackEdge = edges.length ? Math.max(...edges) : undefined
  /** kleinster Abstand zwischen zwei Leiterbahnen über alle Lagen */
  const clr = (c: Rec | undefined) => {
    const l = list(c?.safeSpacing).map(x => safe({ safeSpacing: [x] }, num(x.layerId), 0, 0)).filter((v): v is number => !!v)
    return l.length ? Math.min(...l) : undefined
  }
  // Zeilen 1–4 sind die Pads, 5 und 6 die Vias. Es zählt der kleinste Wert, den ein Pad gegen eine Bahn, ein Pad oder ein Via einhalten muss
  const padGapOf = (c: Rec | undefined): number | undefined => {
    const l = list(c?.safeSpacing).flatMap(x => [1, 2, 3, 4, 5, 6].flatMap(a => (a < 5 ? [0, 1, 2, 3, 4] : [1, 2, 3, 4]).map(b => safe({ safeSpacing: [x] }, num(x.layerId), a, b)))).filter((v): v is number => !!v)
    const m = l.length ? Math.min(...l) : 0
    return m > (clr(c) ?? Infinity) + 1e-6 ? m : undefined
  }
  /** Abstand, der für jede Paarung aus Leiterbahn, Pad und Via reicht: Damit wird neu verlegt, sonst beanstandet EasyEDA die Bahnen neben Vias */
  const wideGapOf = (c: Rec | undefined): number | undefined => {
    const l = list(c?.safeSpacing).flatMap(x => [0, 1, 2, 3, 4, 5, 6].flatMap(a => Array.from({ length: a + 1 }, (_, b) => safe({ safeSpacing: [x] }, num(x.layerId), a, b)))).filter((v): v is number => !!v)
    return l.length ? Math.max(...l) : undefined
  }
  const padGap = padGapOf(ctx('SAFE')), WHERE: Record<string, string> = { REGION: 'Gebiet', LAYER: 'Lage', COMPONENT: 'Bauteil', FOOTPRINT: 'Bauform', POUR: 'Kupferfläche' }
  const unused = sels.filter(s => !/^(NET|DIFF_PAIR|EQ_LEN_GRP)$/.test(s.kind) && Object.keys(s.v).some(k => named(s, k))).map(s => `${WHERE[s.kind] ?? s.kind} ${s.name}`.trim())

  return {
    trackEdge, unused, paste: [num(ps?.padTopExpan), num(ps?.padBotExpan)],
    padGap: net => { const s = net ? netRule('SAFE', net) : undefined; return s ? padGapOf(ctx('SAFE', s)) : padGap },
    mask: sm && sm.padTopExpan !== undefined ? Math.max(0, len(sm.padTopExpan)) : 0.0508,
    viaMaskTop: sm ? mm(num(sm.viaTopExpan, -1000)) : -25.4, viaMaskBottom: sm ? mm(num(sm.viaBotExpan, -1000)) : -25.4,
    pour(net, layerId, plane) {
      const kind = plane ? 'PLANE' : 'COPPER', s = ctx('SAFE', netRule('SAFE', net)), c = ctx(kind, netRule(kind, net)), track = ctx('TRACK')
      // einlagige (SMD) und mehrlagige Pads (Durchsteckpads) haben je eine eigene Angabe
      const smd = byLayer(rec(c?.sglPad).content, layerId) ?? byLayer(rec(c?.mulPad).content, layerId), pad = byLayer(rec(c?.mulPad).content, layerId) ?? smd
      const how = (x: Rec | undefined): Pour['connect'] => { const t = str(x?.connType); return t === 'DIRECT' ? 'solid' : /^(NON_CONNECT|NONE|NOT_CONNECTED)$/.test(t) ? 'none' : 'relief' }
      const relief = how(pad) === 'relief' ? pad : smd, min = len(byLayer(rec(track?.track).content, layerId)?.stroMin)
      return {
        // ältere Dateien führen die Abstände der Fläche an der Flächenregel, neuere in der Abstandstabelle
        clearance: len(c?.copperClearance) || (safe(s, layerId, 7, 0) ?? 0.2), edgeClearance: len(c?.edgeClearance) || (safe(s, layerId, 11, 7) ?? 0.3),
        connect: how(pad), ...(how(smd) !== how(pad) ? { connectSmd: how(smd) } : {}), thermalGap: len(relief?.spoSpac) || 0.25, spokeWidth: len(relief?.spoWidth) || 0.254,
        // schmalere Stege füllt EasyEDA nicht; ohne Angabe die kleinste Bahnbreite
        minWidth: min > 0 ? min : 0.2
      }
    },
    blind(name) {
      // Eine Regel führt mehrere Lagenpaare mit Namen; am Via steht der Name des Paars oder der Regel
      const pairs = [...rules].filter(([k]) => k.startsWith('BLIND|')).flatMap(([k, c]) => list(rec(c.blinds).content ?? c.blinds).map(x => ({ names: [k.slice(6), str(x.name), str(x.ruleName)], a: num(x.startLayer ?? x.startLayerId, -1), b: num(x.endLayer ?? x.endLayerId, -1) })))
      const hit = pairs.filter(p => p.names.includes(name) && p.a > 0 && p.b > 0)
      return hit.length === 1 ? [hit[0].a, hit[0].b] : null
    },
    design(board, pourEdge) {
      const trk = ctx('TRACK'), rad = ctx('RADIUS'), sf = ctx('SAFE')
      if (!trk && !rad && !sf) return undefined
      const d = defaultRules(board)
      const width = (c: Rec | undefined): { min?: number; std?: number } => {
        const l = list(rec(c?.track).content)
        const mins = l.map(x => len(x.stroMin)).filter(v => v > 0), defs = l.map(x => len(x.stroDef)).filter(v => v > 0)
        return { min: mins.length ? Math.min(...mins) : undefined, std: defs[0] }
      }
      const via = (c: Rec | undefined) => {
        const v = (k: string) => { const x = len(num(c?.[k]) * 2); return x > 0 ? x : undefined }
        return { dMin: v('minRadius'), drillMin: v('minInner'), d: v('defRadius'), drill: v('defInner') }
      }
      const w = width(trk), v = via(rad), holes = len(ctx('OTHER')?.holeClearance), trackWidth = w.min ?? w.std ?? d.trackWidth
      const viaDia = v.dMin ?? v.d ?? d.viaDia, viaDrill = v.drillMin ?? v.drill ?? d.viaDrill
      const out: DesignRules = fileRules(board, {
        clearance: clr(sf), trackWidth, viaDia, viaDrill, edge: Math.min(trackEdge ?? d.edge, pourEdge ?? Infinity), origin: 'aus der EasyEDA-Datei',
        ...((g => g && g > (clr(sf) ?? Infinity) + 1e-6 ? { clearanceStd: Math.min(g, WIDE_MAX) } : {})(wideGapOf(sf))),
        ...(trackEdge && pourEdge !== undefined && trackEdge > pourEdge + 1e-6 ? { edgeStd: trackEdge } : {}),
        ...(w.std ? { trackStd: Math.max(w.std, trackWidth) } : {}), ...(holes > 0 ? { holeToHole: holes } : {}),
        ...(v.d && v.drill ? { viaStd: { d: Math.max(v.d, viaDia), drill: Math.max(v.drill, viaDrill) } } : {})
      })
      // Netzklassen: Netze mit denselben abweichenden Regeln (Abstand, Breite, Via) zusammenfassen
      const groups = new Map<string, NetClass>()
      for (const n of nets) {
        const s = netRule('SAFE', n.name), t = netRule('TRACK', n.name), r = netRule('RADIUS', n.name)
        if (!s && !t && !r) continue
        const key = [s, t, r].join('|')
        let c = groups.get(key)
        if (!c) {
          const cw = t ? width(ctx('TRACK', t)) : {}, cv = r ? via(ctx('RADIUS', r)) : undefined
          c = {
            name: [...new Set([s, t, r].filter(Boolean))].join(' + '), nets: [],
            ...(s ? { clearance: clr(ctx('SAFE', s)) } : {}),
            ...(cw.min ?? cw.std ? { trackWidth: cw.min ?? cw.std } : {}), ...(cw.std && cw.min && cw.std > cw.min + 1e-6 ? { trackStd: cw.std } : {}),
            // geprüft wird gegen das Mindestmaß, wie bei der Regel der ganzen Platine; verlegt wird mit dem Standardmaß
            ...(cv ? { viaDia: cv.dMin ?? cv.d, viaDrill: cv.drillMin ?? cv.drill, ...(cv.d && cv.drill ? { viaStd: { d: Math.max(cv.d, cv.dMin ?? 0), drill: Math.max(cv.drill, cv.drillMin ?? 0) } } : {}) } : {})
          }
          groups.set(key, c)
        }
        c.nets.push(n.name)
      }
      out.classes = [...groups.values()]
      // Differenzpaare
      const pairs: DiffPair[] = []
      for (const name of new Set(nets.map(n => n.pair).filter(Boolean))) {
        const m = nets.filter(n => n.pair === name); if (m.length !== 2) continue
        const [p, n] = polarity(m[0], m[1])
        const c = ctx('DIFFER_ENTAIL', named(selOf('DIFF_PAIR', name), 'DIFFER_ENTAIL') ?? named(selOf('NET', p.name), 'DIFFER_ENTAIL'))
        const gap = byLayer(rec(c?.spacing).content, 1), wd = byLayer(rec(c?.stroWidth).content, 1), tol = len(c?.differPairLenTolerMax)
        pairs.push({ name, p: p.name, n: n.name, gap: len(gap?.spacDef) || len(gap?.spacMin) || 0.15, ...(tol > 0 ? { skew: tol } : {}), ...(len(wd?.stroDef) > 0 ? { width: len(wd?.stroDef) } : {}) })
      }
      if (pairs.length) out.diffPairs = pairs
      // Längengruppen
      const lens: LengthGroup[] = []
      for (const name of new Set(nets.map(n => n.group).filter(Boolean))) {
        const m = nets.filter(n => n.group === name).map(n => n.name); if (m.length < 2) continue
        const c = ctx('NET_LENGTH_TOLERANCE', named(selOf('EQ_LEN_GRP', name), 'NET_LENGTH_TOLERANCE')), tol = len(c?.netLengthTolerance)
        lens.push({ name, nets: m, tol: tol > 0 ? tol : 1 })
      }
      if (lens.length) out.lengthGroups = lens
      return out
    }
  }
}

/** Welches Netz ist das positive? Nach der Endung (P/N, +/−, DP/DM, H/L); nur ohne solche gilt die Angabe der Datei. */
function polarity<T extends { name: string; pos: boolean }>(a: T, b: T): [T, T] {
  let i = 0; while (i < a.name.length && i < b.name.length && a.name[i] === b.name[i]) i++
  const ca = (a.name[i] ?? '').toUpperCase(), cb = (b.name[i] ?? '').toUpperCase()
  const good = (x: string, y: string) => (x === 'P' && (y === 'N' || y === 'M')) || (x === '+' && y === '-') || (x === 'H' && y === 'L')
  if (good(ca, cb)) return [a, b]
  if (good(cb, ca)) return [b, a]
  return a.pos || !b.pos ? [a, b] : [b, a]
}

// ---------- Lagenaufbau ----------

const NOMINAL = [0.4, 0.6, 0.8, 1.0, 1.2, 1.6, 2.0, 2.4, 3.2]
/** Dielektrizitätszahl je Prepreg-Typ wie in der JLC-Tabelle (stackup.ts), wenn die Datei keine nennt */
const ER: [RegExp, number][] = [[/7628/, 4.4], [/3313/, 4.1], [/2116/, 4.16], [/1080/, 3.91]]

export interface ProStackup { thickness: number; copperThickness: Record<string, number>; stackup?: Board['stackup']; warnings: string[] }
/**
 * Kupfer- und Isolierdicken aus LAYER_PHYS. copper: Kupferlagen von oben nach unten als [Nummer der Datei, Lagenname].
 * Widersprechen sich Materialname und Dicke, werden die Zwischenschichten nicht übernommen, sondern gemeldet.
 */
export function readProStackup(objs: RawObj[], copper: [number, string][]): ProStackup {
  const phys = objs.filter(o => o.type === 'LAYER_PHYS').map(o => ({ id: num(idOf(o)[1], -1), z: num(o.d.zIndex, 1e9), h: mm(o.d.thickness), er: num(o.d.permittivity), mat: str(o.d.material) }))
    .filter(x => x.h > 0).sort((a, b) => a.z - b.z)
  const warnings: string[] = [], n = copper.length
  const std = Object.fromEntries(copper.map(([, l], i) => [l, i === 0 || i === n - 1 ? OUTER_CU : INNER_CU]))
  const at = copper.map(([id]) => phys.findIndex(p => p.id === id))
  if (at.some(i => i < 0) || at.some((v, i) => i > 0 && v <= at[i - 1])) return { thickness: 1.6, copperThickness: std, warnings }
  const copperThickness = Object.fromEntries(copper.map(([, l], i) => [l, r4(phys[at[i]].h)]))
  const sum = phys.reduce((s, p) => s + p.h, 0)
  const nom = NOMINAL.reduce((a, b) => Math.abs(b - sum) < Math.abs(a - sum) ? b : a)
  const thickness = Math.abs(nom - sum) <= 0.08 ? nom : Math.round(sum * 100) / 100
  // Schichten zwischen je zwei Kupferlagen zusammenfassen
  const diel: Dielectric[] = []
  let clash = '', known = true
  for (let i = 1; i < n; i++) {
    const between = phys.slice(at[i - 1] + 1, at[i]); if (!between.length) { known = false; break }
    let h = 0, he = 0, material = ''
    for (const p of between) {
      // „7628 RC49% 8.6mil" nennt die Dicke vor dem Verpressen (danach bis ein Viertel dünner), „1.1mm H/HOZ" den Kern: beides muss zur Dicke passen
      const mil = /([\d.]+)\s*mil/i.exec(p.mat), kern = /([\d.]+)\s*mm/i.exec(p.mat), said = mil ? +mil[1] * 0.0254 : kern ? +kern[1] : 0
      if (said > 0 && (p.h > 1.12 * said || p.h < (mil ? 0.75 : 0.88) * said)) clash = `${p.mat} mit ${String(Math.round(p.h * 1000) / 1000).replace('.', ',')} mm`
      const er = p.er >= 1.5 ? p.er : ER.find(([re]) => re.test(p.mat))?.[1] ?? (n === 2 ? 4.5 : 4.6)
      h += p.h; he += p.h / er; material = material || (/^(7628|3313|2116|1080)/.exec(p.mat)?.[1] ?? (/core|kern|copper|mm/i.test(p.mat) ? 'Kern' : p.mat))
    }
    diel.push({ kind: /^(7628|3313|2116|1080)$/.test(material) ? 'prepreg' : 'core', ...(material ? { material } : {}), h: r4(h), er: Math.round(h / he * 100) / 100 })
  }
  if (clash) {
    warnings.push(`Der Lagenaufbau in der Datei widerspricht sich (${clash}). Übernommen ist nur die Platinendicke ${String(thickness).replace('.', ',')} mm; für die Schichten dazwischen und das Innenkupfer gelten die üblichen Werte. Bitte im Layout unter „Lagen" prüfen.`)
    return { thickness, copperThickness: Object.fromEntries(copper.map(([, l], i) => [l, i === 0 || i === n - 1 ? copperThickness[l] : Math.min(copperThickness[l], INNER_CU)])), warnings }
  }
  if (!known || n < 2) return { thickness, copperThickness, warnings }
  if (n === 2) return { thickness, copperThickness, stackup: Math.abs(diel[0].er - 4.5) < 0.01 ? undefined : { id: 'easyeda', diel }, warnings }
  return { thickness, copperThickness, stackup: matchStackup(n, diel) ?? { id: 'easyeda', diel }, warnings }
}
