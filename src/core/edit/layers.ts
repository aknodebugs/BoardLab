// Lagenzahl wählen und im laufenden Projekt ändern (1, 2, 4, 6 Kupferlagen). Außenlagen bleiben F.Cu/B.Cu, Innenlagen
// heißen In1.Cu … und werden nach jeder Änderung lückenlos neu nummeriert. Was auf wegfallenden Lagen liegt, wird
// vorher gezählt und dann verschoben oder gelöscht; gelöschte Bahnen kann „Alle verlegen" neu ziehen.
import { viaLayers, viaSpan, type Board, type Pour, type Vec2, type Via } from '../model'
import { arcPoints } from '../geom'
import { checkLayout } from './copper'
import { newPour } from './edit'
import { boardPrice } from '../export/price'
import { isEarthName, isGround, isSupplyRail, netLeaf } from '../netNames'
import { refillZones } from './pour'
import { buildRouteGrid, pathFree } from './pathfind'
import { lockPlanes } from './route/planes'

export const LAYER_CHOICES = [1, 2, 4, 6] as const
export const OUTER_CU = 0.035, INNER_CU = 0.0175

export const isCopper = (l: string) => l.endsWith('.Cu')
export const isInner = (l: string) => /^In\d+\.Cu$/.test(l)
export const innerName = (i: number) => `In${i}.Cu`

/** Kurzbeschreibung je Lagenzahl für Auswahl und Hilfe */
export const LAYER_INFO: Record<number, { title: string; use: string; stack: string[] }> = {
  1: { title: '1 Lage', use: 'Nur Kupfer oben, Bauteile oben. Für ganz einfache Platinen: LED-Streifen, Adapter, Bastelplatinen.', stack: ['Signal'] },
  2: { title: '2 Lagen', use: 'Der Standard: oben und unten Kupfer, günstig und schnell. Reicht für die meisten Platinen mit Mikrocontroller.', stack: ['Signal', 'Signal + GND'] },
  4: { title: '4 Lagen', use: 'Signal · GND-Fläche · Versorgung · Signal. Für Funk (ESP32, WLAN), USB, schnelle Signale und dichte Platinen – ruhiger, leichter zu verlegen.', stack: ['Signal', 'GND', 'Versorgung', 'Signal'] },
  6: { title: '6 Lagen', use: 'Für sehr dichte Platinen und BGA-Bauteile: zwei innere Signallagen zwischen Masseflächen.', stack: ['Signal', 'GND', 'Signal', 'Signal', 'Versorgung', 'Signal'] }
}

/** Lagennamen von oben nach unten */
export function stackNames(n: number): string[] {
  if (n <= 1) return ['F.Cu']
  return ['F.Cu', ...Array.from({ length: Math.max(0, n - 2) }, (_, i) => innerName(i + 1)), 'B.Cu']
}

export interface LayerUse { tracks: number; pours: number; graphics: number; texts: number; pads: number; nets: number[] }
/** Was liegt auf einer Kupferlage? */
export function layerUse(b: Board, layer: string): LayerUse {
  const tr = b.tracks.filter(t => t.layer === layer)
  const pads = b.footprints.flatMap(f => f.pads).filter(p => p.type === 'smd' && p.layers.includes(layer)).length
  return {
    tracks: tr.length, pours: (b.pours ?? []).filter(p => p.layer === layer).length,
    graphics: b.graphics.filter(g => g.layer === layer).length, texts: b.texts.filter(t => t.layer === layer).length,
    pads, nets: [...new Set(tr.map(t => t.net))].filter(n => n > 0)
  }
}
export const isEmptyUse = (u: LayerUse) => !u.tracks && !u.pours && !u.graphics && !u.texts && !u.pads

/** Versorgungsnetz mit den meisten Anschlüssen (für die Versorgungslage), sonst '' */
export function guessPowerNet(b: Board): string {
  const count = new Map<number, number>()
  for (const f of b.footprints) for (const p of f.pads) if (p.net > 0) count.set(p.net, (count.get(p.net) ?? 0) + 1)
  const cand = b.nets.map((n, i) => ({ n, i })).filter(x => x.i > 0 && isSupplyRail(x.n))
  cand.sort((a, c) => (count.get(c.i) ?? 0) - (count.get(a.i) ?? 0))
  return cand[0]?.n ?? ''
}
/** Masse für die Massefläche: nach der gemeinsamen Regel für Massenamen (netNames.ts), bei mehreren die mit den meisten Anschlüssen */
export function guessGround(b: Board): string {
  const count = new Map<number, number>()
  for (const f of b.footprints) for (const p of f.pads) if (p.net > 0) count.set(p.net, (count.get(p.net) ?? 0) + 1)
  const cand = b.nets.map((n, i) => ({ n, i })).filter(x => x.i > 0 && isGround(x.n) && !isEarthName(x.n))
  const main = (n: string) => /^(GND|DGND|VSS|0V)$/.test(netLeaf(n)) ? 1 : 0
  cand.sort((a, c) => (count.get(c.i) ?? 0) - (count.get(a.i) ?? 0) || main(c.n) - main(a.n))
  return cand[0]?.n ?? ''
}

export interface LayerAdvice { n: number; reasons: string[] }
/** Empfehlung aus Bauteilen von Platine und Schaltplan */
export function recommendLayers(b: Board): LayerAdvice {
  const vals = [...b.footprints.map(f => `${f.value} ${f.lib}`), ...(b.schematic?.symbols ?? []).map(s => `${s.value} ${s.def} ${s.footprint}`)].join('\n')
  const parts = new Set([...b.footprints.map(f => f.ref), ...(b.schematic?.symbols ?? []).map(s => s.ref)].filter(Boolean)).size
  const reasons4: string[] = [], reasons6: string[] = []
  if (/BGA/i.test(vals)) reasons6.push('BGA-Gehäuse brauchen innere Lagen zum Herausführen')
  if (/ESP32|ESP8266|nRF5|CC2640|WROOM|WROVER|RFM9|SX127|Antenna|Antenne/i.test(vals)) reasons4.push('Funkmodul: eine durchgehende GND-Lage unter der Schaltung hält die Antenne sauber')
  if (/USB3|HDMI|DDR|Ethernet|RJ45|LAN87|W5500|PHY/i.test(vals)) reasons4.push('schnelle Schnittstelle: kontrollierte Rückstromwege über eine GND-Lage')
  if (/QFN|DFN|TSSOP|0402|0201/i.test(vals) && parts > 40) reasons4.push(`${parts} Bauteile mit feinen Gehäusen – mit Innenlagen bleibt das Verlegen übersichtlich`)
  else if (parts > 80) reasons4.push(`${parts} Bauteile – mit Innenlagen bleibt das Verlegen übersichtlich`)
  if (parts > 200) reasons6.push(`${parts} Bauteile`)
  if (reasons6.length) return { n: 6, reasons: [...reasons6, ...reasons4] }
  if (reasons4.length) return { n: 4, reasons: reasons4 }
  return { n: 2, reasons: [parts ? `${parts} Bauteile ohne Funk oder schnelle Schnittstellen – 2 Lagen reichen und sind am günstigsten` : 'Für den Anfang: 2 Lagen reichen für die meisten Platinen und sind am günstigsten'] }
}

/** Vorgesehene Flächen für Innenlagen ohne Fläche: oben GND, unten die Versorgung (bei 6 Lagen innen Signale) */
export function suggestPlanes(b: Board): { layer: string; net: string }[] {
  const inner = b.copperLayers.filter(isInner), gnd = guessGround(b), pwr = guessPowerNet(b)
  const want = (i: number) => inner.length === 2 ? (i === 0 ? gnd : pwr) : inner.length === 4 ? (i === 0 ? gnd : i === 3 ? pwr : '') : (i === 0 ? gnd : '')
  return inner.map((layer, i) => ({ layer, net: want(i) })).filter(x => x.net && !(b.pours ?? []).some(p => p.layer === x.layer))
}
/** Flächen über den ganzen Umriss auf diesen Lagen anlegen und füllen */
export function addPlanes(b: Board, list: { layer: string; net: string }[]): Board {
  const loop = b.outline[0]
  if (!loop || loop.length < 3) return b
  const add = list.map(x => ({ x, net: b.nets.indexOf(x.net) })).filter(y => y.net > 0).map(y => newPour(b, y.x.layer, y.net, loop))
  return add.length ? refillZones({ ...b, pours: [...(b.pours ?? []), ...add], edited: true }).board : b
}

export type Dispose = 'move' | 'delete'
export interface LayerChange {
  n: number
  /** welche Lagen wegfallen sollen (Standard: die leersten Innenlagen; bei 1 Lage: B.Cu) */
  remove?: string[]
  /** Inhalt wegfallender Lagen: verschieben (auf moveTo, Standard nächstgelegene bleibende Lage; Bahnen nur, wo dort Platz ist –
   *  sonst werden sie gelöscht und zum Neuverlegen gemeldet) oder löschen */
  dispose?: Dispose
  moveTo?: string
  /** Netznamen für Flächen auf neuen Innenlagen, von oben nach unten ('' = keine Fläche) */
  planes?: string[]
}
export interface LayerPlan {
  ok: boolean; why?: string
  from: string[]; to: string[]
  added: string[]; removed: string[]
  use: Record<string, LayerUse>
  /** Vorschlag für Flächen auf neuen Innenlagen */
  planes: string[]
  price: { before: number; after: number }
}

function defaultRemove(b: Board, n: number): string[] {
  const cur = b.copperLayers
  if (n >= cur.length) return []
  if (n === 1) { const inner = cur.filter(isInner); return [...inner, ...(cur.includes('B.Cu') ? ['B.Cu'] : [])] }
  const inner = cur.filter(isInner)
  const k = inner.length - Math.max(0, n - 2)
  const score = (l: string) => { const u = layerUse(b, l); return u.tracks + u.pads * 5 + u.graphics + u.texts + u.pours * 0.5 }
  return [...inner].map((l, i) => ({ l, i, s: score(l) })).sort((a, c) => a.s - c.s || c.i - a.i).slice(0, k).map(x => x.l)
}

/** Vorschau: was passiert bei n Lagen? Ändert nichts. */
export function planLayers(b: Board, c: LayerChange): LayerPlan {
  const from = b.copperLayers
  const n = c.n
  const fail = (why: string): LayerPlan => ({ ok: false, why, from, to: from, added: [], removed: [], use: {}, planes: [], price: { before: 0, after: 0 } })
  if (!(LAYER_CHOICES as readonly number[]).includes(n)) return fail('Möglich sind 1, 2, 4 oder 6 Lagen.')
  const removed = c.remove ?? defaultRemove(b, n)
  if (removed.includes('F.Cu')) return fail('Kupfer oben bleibt immer – die Bauteile sitzen dort.')
  if (removed.some(l => !from.includes(l))) return fail(`Lage ${removed.find(l => !from.includes(l))} gibt es nicht.`)
  const keptInner = from.filter(l => isInner(l) && !removed.includes(l)).length
  const needInner = Math.max(0, n - 2)
  if (n > 1 && removed.includes('B.Cu')) return fail('Kupfer unten bleibt bei 2 und mehr Lagen.')
  if (n > 1 && keptInner > needInner) return fail(`Für ${n} Lagen müssen ${keptInner - needInner} Innenlage(n) mehr wegfallen.`)
  const kept = from.filter(l => !removed.includes(l))
  const nAdd = n - kept.length
  if (nAdd < 0) return fail('Zu wenige Lagen zum Entfernen gewählt.')
  if (n <= from.length && nAdd > 0) return fail(`Bitte genau ${from.length - n} ${from.length - n === 1 ? 'Lage' : 'Lagen'} zum Entfernen wählen.`)
  const to = stackNames(n)
  const use: Record<string, LayerUse> = {}
  for (const l of removed) use[l] = layerUse(b, l)
  if (n === 1 && use['B.Cu']?.pads) return fail(`Auf der Unterseite sitzen Bauteile mit ${use['B.Cu'].pads} SMD-Pads – bei 1 Lage geht das nicht. Erst nach oben holen.`)
  const added = nAdd > 0 ? to.filter(isInner).slice(keptInner) : []
  const gnd = guessGround(b), pwr = guessPowerNet(b)
  // neue Innenlagen: oben GND, darunter Versorgung; bei 6 Lagen innen Signale
  const planes = added.map((_, i) => {
    const total = n - 2, idx = keptInner + i
    if (total === 2) return idx === 0 ? gnd : pwr
    if (total === 4) return idx === 0 ? gnd : idx === 3 ? pwr : ''
    return ''
  })
  const before = boardPrice(b, 5).usd
  const after = boardPrice({ ...b, copperLayers: to }, 5).usd
  return { ok: true, from, to, added, removed, use, planes, price: { before, after } }
}

export interface LayerResult {
  ok: boolean; why?: string; board: Board
  /** Netze, deren Bahnen gelöscht wurden – mit „Alle verlegen" (nets) neu ziehen */
  reroute: number[]
  moved: number; deleted: number; viasRemoved: number
  map: Record<string, string>
}

/** Lagenzahl ändern. Rückgängig über die normale Rückgängig-Funktion (gibt ein neues Board zurück). */
export function setLayerCount(b: Board, c: LayerChange): LayerResult {
  const plan = planLayers(b, c)
  const none: LayerResult = { ok: false, why: plan.why, board: b, reroute: [], moved: 0, deleted: 0, viasRemoved: 0, map: {} }
  if (!plan.ok) return none
  if (plan.to.length === b.copperLayers.length && !plan.removed.length) return { ...none, ok: true, why: undefined }
  const dispose = c.dispose ?? 'move'
  const keptOld = b.copperLayers.filter(l => !plan.removed.includes(l))
  // alte Lage → neuer Name (Innenlagen lückenlos neu nummeriert, neue Innenlagen unten an die bleibenden angehängt)
  const map: Record<string, string> = {}
  let k = 0
  for (const l of keptOld) map[l] = isInner(l) ? innerName(++k) : l
  // Ziel für Inhalte wegfallender Lagen: gewählte oder nächste bleibende Lage (nach neuem Namen)
  const target = (l: string): string => {
    if (c.moveTo && plan.to.includes(c.moveTo)) return c.moveTo
    if (l === 'B.Cu' && plan.to.length === 1) return 'F.Cu'
    const i = b.copperLayers.indexOf(l)
    let best = 'F.Cu', bd = Infinity
    for (const m of keptOld) { const d = Math.abs(b.copperLayers.indexOf(m) - i); if (d < bd || (d === bd && isInner(m))) { bd = d; best = map[m] } }
    return best
  }
  const dead = new Set(plan.removed)
  const ren = (l: string) => map[l] ?? l
  let moved = 0, deleted = 0
  const reroute = new Set<number>()
  const tracks = b.tracks.filter(t => !dead.has(t.layer)).map(t => ({ ...t, layer: ren(t.layer) }))
  const orphans = b.tracks.filter(t => dead.has(t.layer))
  // Flächen: Füllungen werden neu berechnet. Flächen von Innenlagen sind Lagen-Flächen (GND/Versorgung) und fallen mit der
  // Lage weg – außer es ist ausdrücklich eine Ziellage gewählt; dann ziehen sie um, wenn dort keine des gleichen Netzes liegt
  const mayPour = (l: string) => dispose === 'move' && (!isInner(l) || !!c.moveTo)
  /** Netze, die eine Fläche oder ein Via verloren haben: was dadurch offen ist, wird unten zum Verlegen gemeldet */
  const lost = new Set<number>()
  const pours: Pour[] = (b.pours ?? []).filter(p => !dead.has(p.layer)).map(p => ({ ...p, layer: ren(p.layer) }))
  for (const p of b.pours ?? []) if (dead.has(p.layer)) {
    const to = target(p.layer)
    if (mayPour(p.layer) && !pours.some(q => q.layer === to && q.net === p.net)) { moved++; pours.push({ ...p, layer: to }) } else { deleted++; if (p.net > 0) lost.add(p.net) }
  }
  // Füllungen ohne Vorgabe (Import) auf wegfallenden Lagen genauso: Nach außen verschoben träfen sie dort unverändert auf
  // Pads und Bahnen – deshalb ziehen sie nur als Fläche mit Vorgabe um, die unten passend zur neuen Lage gefüllt wird
  for (const z of b.zones) if (dead.has(z.layer) && z.pour === undefined && !z.tear) {
    const to = target(z.layer)
    if (mayPour(z.layer) && !pours.some(q => q.layer === to && q.net === z.net)) { moved++; for (const p of z.polys) if (p.length >= 3) pours.push(newPour(b, to, z.net, p)) } else { deleted++; if (z.net > 0) lost.add(z.net) }
  }
  const mvItem = <T extends { layer: string }>(arr: T[]): T[] => arr.flatMap(g => !isCopper(g.layer) ? [g] : !dead.has(g.layer) ? [{ ...g, layer: ren(g.layer) }] : dispose === 'move' ? (moved++, [{ ...g, layer: target(g.layer) }]) : (deleted++, []))
  const graphics = mvItem(b.graphics), texts = mvItem(b.texts)
  const cutouts = (b.pourCutouts ?? []).flatMap(q => q.layer === '*' || !isCopper(q.layer) ? [q] : dead.has(q.layer) ? (dispose === 'move' ? [{ ...q, layer: target(q.layer) }] : []) : [{ ...q, layer: ren(q.layer) }])
  const toSet = plan.to
  /** Lagen ohne Restring unter ihren neuen Namen */
  const bareOf = (l?: string[]) => (l ?? []).filter(x => isCopper(x) && !dead.has(x)).map(ren)
  const footprints = b.footprints.map(f => ({
    ...f,
    pads: f.pads.map(p => {
      const rest = p.layers.filter(l => !isCopper(l))
      if (p.type === 'thru') {
        // Lagen ohne Restring behalten ihn nicht: Neu nummeriert bleiben sie frei, neue Lagen bekommen einen Ring
        const { bare, ...q } = p, no = bareOf(bare)
        return { ...q, layers: [...toSet.filter(l => !no.includes(l)), ...rest], ...(no.length ? { bare: no } : {}) }
      }
      if (p.type === 'np_thru') return { ...p, layers: p.layers.some(isCopper) ? [...toSet, ...rest] : rest }
      const cu = p.layers.filter(isCopper).flatMap(l => dead.has(l) ? [target(l)] : [ren(l)])
      return { ...p, layers: [...new Set(cu), ...rest] }
    }),
    graphics: mvItem(f.graphics), texts: mvItem(f.texts)
  }))
  let viasRemoved = toSet.length === 1 ? b.vias.length : 0
  if (viasRemoved) for (const v of b.vias) if (v.net > 0) reroute.add(v.net)
  const vias = viasRemoved ? [] : b.vias.flatMap((v): Via[] => {
    const { span, bare, ...rest } = v, no = bareOf(bare), out: Via = { ...rest, ...(no.length ? { bare: no } : {}) }
    if (!span) return [out]
    // Sackloch oder verdecktes Via: reicht weiter durch seine bleibenden Lagen und dorthin, wo der Inhalt der wegfallenden
    // hinzieht. Bleibt nur eine Lage, verbindet es nichts mehr und entfällt.
    const at = viaLayers(v, b.copperLayers).flatMap(l => !dead.has(l) ? [ren(l)] : dispose === 'move' ? [target(l)] : []).map(l => toSet.indexOf(l)), lo = Math.min(...at), hi = Math.max(...at)
    if (!at.length || lo === hi) { viasRemoved++; if (v.net > 0) lost.add(v.net); return [] }
    return [{ ...out, ...viaSpan(toSet[lo], toSet[hi], toSet) }]
  })
  const copperThickness: Record<string, number> = {}
  for (const l of toSet) {
    const old = Object.keys(map).find(o => map[o] === l)
    copperThickness[l] = old ? (b.copperThickness[old] ?? (isInner(l) ? INNER_CU : OUTER_CU)) : isInner(l) ? INNER_CU : OUTER_CU
  }
  // Skizzen-Verknüpfungen auf Kupferlagen umbenennen
  const sketches = b.sketches && Object.fromEntries(Object.entries(b.sketches).map(([k2, s]) => [k2, s.features?.length ? {
    ...s, features: s.features.map(f => f.kind !== 'hole' && isCopper(f.layer) ? { ...f, layer: dead.has(f.layer) ? target(f.layer) : ren(f.layer) } : f)
  } : s]))
  let out: Board = {
    ...b, copperLayers: toSet, copperThickness, tracks, pours, graphics, texts, footprints, sketches,
    pourCutouts: cutouts,
    vias,
    // Füllungen von Flächen werden unten neu berechnet; freie Kupferformen (Import, Teardrops) wandern mit
    zones: b.zones.flatMap(z => z.pour !== undefined ? [] : !dead.has(z.layer) ? [{ ...z, layer: ren(z.layer) }] : []),
    edited: true,
    // ein gewählter Lagenaufbau gilt nur für seine Lagenzahl
    ...(toSet.length !== b.copperLayers.length ? { stackup: undefined } : {})
  }
  // Bahnen wegfallender Lagen: verschieben, wo die Ziellage frei ist – sonst zum Neuverlegen melden
  if (orphans.length && dispose === 'move') {
    const byNet = new Map<number, typeof orphans>()
    for (const t of orphans) byNet.set(t.net, [...(byNet.get(t.net) ?? []), t])
    for (const [net, ts] of byNet) {
      // nicht in eine Masseebene hinein: solche Bahnen werden neu verlegt
      const g = buildRouteGrid(lockPlanes(out).board, net, Math.max(...ts.map(t => t.w)))
      const fits = ts.map(t => { const to = target(t.layer); return { t: { ...t, layer: to }, free: pathFree(g, to, t.m ? arcPoints(t.a, t.m, t.b, 0.05) : [t.a, t.b]) } })
      if (fits.every(f => f.free)) { out = { ...out, tracks: [...out.tracks, ...fits.map(f => f.t)] }; moved += ts.length }
      else { deleted += ts.length; if (net > 0) reroute.add(net) }
    }
  } else if (orphans.length) { deleted += orphans.length; for (const t of orphans) if (t.net > 0) reroute.add(t.net) }
  // Flächen auf neuen Innenlagen
  const loop: Vec2[] | undefined = b.outline[0]
  const planeNets = c.planes ?? plan.planes
  if (loop && loop.length >= 3) plan.added.forEach((l, i) => {
    const name = planeNets[i]; const net = name ? out.nets.indexOf(name) : -1
    if (net > 0) out = { ...out, pours: [...(out.pours ?? []), newPour(out, l, net, loop)] }
  })
  if (out.pours?.length) out = refillZones(out).board
  if (lost.size) for (const a of checkLayout(out).airwires) if (lost.has(a.net)) reroute.add(a.net)
  return { ok: true, board: out, reroute: [...reroute], moved, deleted, viasRemoved, map }
}
