// Parametrische 3D-Bauteile: aus Bauform, Körpermaßen und den echten Pad-Positionen werden realistische Modelle erzeugt.
// Die Formen je Familie stehen in bodies/*; hier wird ausgewählt, zwischengespeichert und wieder freigegeben.
import * as THREE from 'three'
import type { Board, Footprint } from '@core/model'
import { rotate } from '@core/geom'
import type { PkgInfo, PkgKind } from '@core/packages'
import { bodyColor, useFileBody } from '@core/partBody'
import { clearKit, disposeBuilt, Kit, toGroup, type Built } from './bodies/kit'
import { partOf, type Part, type PartCtx } from './bodies/part'
import * as smd from './bodies/smd'
import * as ic from './bodies/ic'
import * as tht from './bodies/tht'
import * as con from './bodies/connector'
import * as dev from './bodies/device'

export type { PartCtx } from './bodies/part'

/** Durchsteckteile ohne eigene Bauform-Klasse unterscheiden sich am Aussehen */
function through(p: Part): void {
  switch (p.pk.style) {
    case 'bolt': return con.bolt(p)
    case 'dip': return ic.dip(p)
    case 'sip': return ic.sip(p)
    case 'can': return ic.can(p)
    case 'bridge': return ic.bridge(p)
    case 'dipSocket': return ic.dipSocket(p)
    case 'seg7': return tht.seg7(p)
    case 'display': return tht.display(p)
    case 'psu': return tht.psu(p)
    case 'transformer': return tht.transformer(p)
    case 'glass': return tht.tube(p)
    default: return tht.block(p)
  }
}
/** Das Aussehen „Schraubanschluss" gilt für jede Bauart (packages.ts, boltTerminal) */
const drawPart = (p: Part) => p.pk.style === 'bolt' ? con.bolt(p) : BUILD[p.pk.kind](p)
const BUILD: Record<PkgKind, (p: Part) => void> = {
  chipR: smd.chipR, chipC: smd.chipC, chipL: smd.chipL, chipLED: smd.chipLED, chipF: smd.chipF, diode: smd.diode, tantal: smd.tantal, elecSMD: smd.elecSMD, led5050: smd.led5050, crystalSMD: smd.crystalSMD,
  gullwing: ic.gullwing, qfn: ic.qfn, bga: ic.bga, dpak: ic.dpak, to220: ic.power, to92: ic.to92, tht: through,
  axial: tht.axial, radial: tht.radial, elecTHT: tht.elecTHT, ledTHT: tht.ledTHT, fuseTHT: tht.fuseTHT, crystalTHT: tht.crystalTHT, relay: tht.relay, buzzer: tht.buzzer,
  usb: con.usb, connector: con.connector, jack: con.jack, rj45: con.rj45, sdcard: con.sdcard, xt: con.xt, terminal: con.terminal, header: con.header, socket: con.socket,
  switch: dev.sw, pot: dev.pot, battery: dev.battery, module: dev.module, mech: dev.mech, generic: dev.generic, none: () => {}
}

// ---------- gleiche Bauteile nur einmal bauen ----------

interface Entry { body: Built; anchor?: { x: number; z: number; rotY: number } }
const built = new Map<string, Entry>()
const r3 = (v: number) => Math.round(v * 1000) / 1000
/** Alles, wovon das Aussehen abhängt. Gleicher Schlüssel = dieselben Geometrien, z. B. alle 100-nF-Kondensatoren einer Platine. */
function keyOf(f: Footprint, pk: PkgInfo, ctx: PartCtx): string {
  const pads = f.pads.map(p => [p.num, p.type[0], p.shape[0], r3(p.local.x), r3(p.local.y), r3(p.size.x), r3(p.size.y), r3(((p.rot - f.rot) % 360 + 360) % 360), p.drill ? [r3(p.drill.d), r3(p.drill.w ?? 0), r3(p.drill.off?.x ?? 0), r3(p.drill.off?.y ?? 0)].join() : '', p.poly ? p.poly.length + ':' + r3(p.poly[0].x) + ':' + r3(p.poly[0].y) : '', pk.kind === 'xt' ? !!ctx.isGnd?.(p.net) : ''].join(','))
  const solid = f.solids?.length ? f.solids.map(s => [r3(s.z0), r3(s.z1), s.color ?? '', s.opacity ?? '', s.pts.map(q => r3(q.x) + ':' + r3(q.y)).join(' ')].join('/')).join('|') : ''
  return [pk.kind, pk.style, pk.flat, pk.open, r3(pk.cx), r3(pk.cy), r3(pk.l), r3(pk.w), r3(pk.h), pk.pitch, pk.label, f.value, f.lib, /^[A-Za-z]*/.exec(f.ref)![0], f.side, ctx.thickness, ctx.edge, ctx.source, ctx.twin, pads.join(';'), solid].join('§')
}

function make(f: Footprint, pk: PkgInfo, ctx: PartCtx): Entry {
  if (useFileBody(f, pk)) {
    // unbekannte Bauform: der Körper aus der Quelldatei sagt mehr als eine Schätzung
    const k = Kit.start(f.side === 'bottom'), [r, g, b] = bodyColor(pk).map(v => Math.round(v * 255))
    dev.solids(k, f.solids!, r << 16 | g << 8 | b)
    if (!k.empty) return { body: k.build() }
  }
  const fine = [pk.l, pk.w, pk.h].every(v => Number.isFinite(v) && v > 0.02) && Number.isFinite(pk.cx + pk.cy)
  if (pk.kind === 'none' || !fine) return { body: Kit.start().build() }
  let p = partOf(f, pk, ctx)
  try { drawPart(p) } catch (e) {
    // eine ungewöhnliche Pad-Anordnung darf das Bauteil nicht verschwinden lassen
    console.warn('Bauteil', f.ref, pk.kind, pk.style ?? '', e)
    p = partOf(f, pk, ctx); dev.generic(p)
  }
  return { body: p.root.build(), ...(pk.kind === 'to220' ? { anchor: ic.sinkAnchor(p) } : {}) }
}

/**
 * Erzeugt das 3D-Modell eines Bauteils im Bauteilsystem (x rechts, z = Footprint-y, y von der Platine weg).
 * Bauteile auf der Unterseite spiegelt der Aufrufer mit scale.y = −1. Geometrien und Materialien sind zwischen
 * gleichen Bauteilen geteilt: nicht einzeln freigeben, sondern beim Platinenwechsel mit `releaseParts`.
 */
export function buildPart(f: Footprint, pk: PkgInfo, ctx: PartCtx): THREE.Group {
  const key = keyOf(f, pk, ctx)
  let e = built.get(key)
  if (!e) {
    // Notbremse, falls niemand aufräumt: die ältesten Bauteile freigeben (three.js lädt noch Sichtbares selbst wieder nach)
    if (built.size >= 3000) for (const [k, o] of [...built].slice(0, 1000)) { disposeBuilt(o.body); built.delete(k) }
    built.set(key, e = make(f, pk, ctx))
  }
  const g = toGroup(e.body)
  if (e.anchor) g.userData.sinkAnchor = e.anchor
  return g
}
/** Alle erzeugten Bauteile freigeben (Geometrien, Aufdrucke). Aufrufen, wenn eine andere Platine gezeigt wird. */
export function releaseParts(): void {
  for (const e of built.values()) disposeBuilt(e.body)
  built.clear(); clearKit()
}

// ---------- Angaben, die nur die Platine kennt ----------

/**
 * Umgebung je Bauteil: Richtung zur nächsten Platinenkante, Herkunft der Datei und doppelt gezeichnete Körper
 * (ein Modul, das in der Datei aus zwei Footprints besteht).
 */
export function partContext(board: Board, isGnd?: (net: number) => boolean): (f: Footprint, pk: PkgInfo) => PartCtx {
  const ring = board.outline[0] ?? [], seen: { x: number; y: number; l: number; w: number; f: Footprint }[] = []
  return (f, pk) => {
    const c = rotate({ x: pk.cx, y: pk.cy }, f.rot), at = { x: f.at.x + c.x, y: f.at.y + c.y }
    const ctx: PartCtx = { thickness: board.thickness, isGnd, source: board.source }
    // nur Bauformen, deren Steckseite unbekannt ist
    if (pk.open === undefined && (pk.kind === 'terminal' || pk.kind === 'connector' && (pk.style === 'sma' || pk.style === 'bnc') && Math.abs(pk.l - pk.w) >= 1.2 || pk.flat && (pk.kind === 'connector' || pk.kind === 'usb' || pk.kind === 'jack' || pk.kind === 'rj45' || pk.kind === 'xt' || pk.kind === 'sdcard'))) {
      const e = nearestEdge(at, ring); if (e) { const d = rotate(e, -f.rot); ctx.edge = Math.abs(d.x) >= Math.abs(d.y) ? (d.x >= 0 ? 0 : 180) : d.y >= 0 ? 270 : 90 }
    }
    if (pk.kind === 'module') {
      const quer = Math.abs((f.rot % 180 + 180) % 180 - 90) < 45, me = { x: at.x, y: at.y, l: quer ? pk.w : pk.l, w: quer ? pk.l : pk.w, f }
      if (seen.some(s => s.f.side === f.side && s.f.value === f.value && Math.hypot(s.x - me.x, s.y - me.y) < 1 && Math.abs(s.l - me.l) + Math.abs(s.w - me.w) < 1)) ctx.twin = true; else seen.push(me)
    }
    return ctx
  }
}
/** Vektor zum nächsten Punkt der Außenkontur */
function nearestEdge(p: { x: number; y: number }, ring: { x: number; y: number }[]): { x: number; y: number } | undefined {
  let best: { x: number; y: number } | undefined, d = Infinity
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j], b = ring[i], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0, x = a.x + t * dx - p.x, y = a.y + t * dy - p.y, e = Math.hypot(x, y)
    if (e < d) { d = e; best = { x, y } }
  }
  return best && d > 1e-6 ? best : undefined
}
