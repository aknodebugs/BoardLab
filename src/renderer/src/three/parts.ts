// Parametrische 3D-Bauteile: aus Gehäusetyp, Körpermaßen und den echten Pad-Positionen
// werden realistische Modelle erzeugt (Anschlussbeinchen, Kappen, Beschriftung, Metallflächen).
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import type { Footprint, Pad } from '@core/model'
import type { PkgInfo } from '@core/packages'

const mat = (color: number, roughness: number, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra })

export const M = {
  epoxy: mat(0x17171a, 0.62),
  epoxyTop: mat(0x1d1d20, 0.5),
  tin: mat(0xcfd2d4, 0.28, 1),
  gold: mat(0xd8aa48, 0.25, 1),
  steel: mat(0xb9bdc1, 0.33, 1),
  alu: mat(0xd2d5d8, 0.3, 1),
  ceramic: mat(0xe9e6dd, 0.7),
  resTop: mat(0x121214, 0.55),
  mlcc: mat(0xb3936d, 0.55),
  ferrite: mat(0x34353a, 0.75),
  plastic: mat(0x141416, 0.42),
  plasticWhite: mat(0xe9e4d4, 0.5),
  green: mat(0x2c8a48, 0.45),
  tantal: mat(0xd08f1e, 0.5),
  tantalBand: mat(0x6b3b10, 0.5),
  band: mat(0xc9c9c9, 0.5),
  dark: mat(0x050506, 0.9),
  sleeve: mat(0x141c33, 0.4),
  solder: mat(0xc4c8cb, 0.22, 1),
  modulePcb: mat(0x101c14, 0.5),
  resBody: mat(0xd6c39b, 0.5),
  fuse: mat(0x2e6b4a, 0.5)
}

export interface PartCtx { thickness: number; isGnd?: (net: number) => boolean }

// ---------- Geometrie-Helfer ----------
const boxCache = new Map<string, THREE.BufferGeometry>()
function rbox(l: number, h: number, w: number, m: THREE.Material, x = 0, y = 0, z = 0, r?: number): THREE.Mesh {
  l = Math.max(l, 0.02); h = Math.max(h, 0.02); w = Math.max(w, 0.02)
  const rad = Math.min(r ?? Math.min(l, h, w) * 0.08, l / 2.01, h / 2.01, w / 2.01)
  const key = `${l.toFixed(3)}|${h.toFixed(3)}|${w.toFixed(3)}|${rad.toFixed(3)}`
  let g = boxCache.get(key)
  if (!g) { g = rad < 0.012 ? new THREE.BoxGeometry(l, h, w) : new RoundedBoxGeometry(l, h, w, 3, rad); boxCache.set(key, g) }
  const mesh = new THREE.Mesh(g, m)
  mesh.position.set(x, y + h / 2, z)
  mesh.castShadow = true; mesh.receiveShadow = true
  return mesh
}
function cyl(r: number, h: number, m: THREE.Material, x = 0, y = 0, z = 0, seg = 40): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), m)
  mesh.position.set(x, y + h / 2, z)
  mesh.castShadow = true; mesh.receiveShadow = true
  return mesh
}

const texCache = new Map<string, THREE.CanvasTexture>()
interface LabelOpts { fg?: string; bg?: string; alpha?: number; draw?: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; maxFont?: number; weight?: number }
/** Flach liegende Beschriftung (Text liest sich in +x-Richtung, Oberkante Richtung -z). */
function label(lines: string[], w: number, h: number, y: number, o: LabelOpts = {}, mirror = false): THREE.Mesh {
  const key = JSON.stringify([lines, w.toFixed(2), h.toFixed(2), o.fg, o.bg, o.alpha, o.draw?.toString().length, o.maxFont])
  let tex = texCache.get(key)
  if (!tex) {
    const ppm = Math.min(96, 1024 / Math.max(w, h))
    const c = document.createElement('canvas'); c.width = Math.max(8, Math.round(w * ppm)); c.height = Math.max(8, Math.round(h * ppm))
    const ctx = c.getContext('2d')!
    if (o.bg) { ctx.fillStyle = o.bg; ctx.fillRect(0, 0, c.width, c.height) }
    o.draw?.(ctx, c.width, c.height)
    const ls = lines.filter(Boolean)
    if (ls.length) {
      ctx.fillStyle = o.fg ?? '#a9a9a9'; ctx.globalAlpha = o.alpha ?? 0.9
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      let fs = Math.min(c.height * 0.8 / (ls.length * 1.15), (o.maxFont ?? 99) * ppm)
      const font = (s: number) => `${o.weight ?? 500} ${s}px "Segoe UI", "DejaVu Sans Condensed", Arial, sans-serif`
      ctx.font = font(fs)
      const widest = Math.max(...ls.map(l => ctx.measureText(l).width))
      if (widest > c.width * 0.86) fs *= c.width * 0.86 / widest
      ctx.font = font(fs)
      ls.forEach((l, i) => ctx.fillText(l, c.width / 2, c.height / 2 + (i - (ls.length - 1) / 2) * fs * 1.15))
    }
    tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8
    texCache.set(key, tex)
  }
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.6, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 }))
  mesh.rotation.x = -Math.PI / 2
  if (mirror) mesh.scale.x = -1
  mesh.position.y = y + 0.004
  mesh.receiveShadow = true
  return mesh
}

const leadCache = new Map<string, THREE.BufferGeometry>()
/** Gull-Wing-Beinchen: beginnt an der Körperkante (x=0) und läuft nach +x zum Pad. */
function leadGeom(reach: number, shoulder: number, foot: number, width: number, t = 0.13): THREE.BufferGeometry {
  const key = [reach, shoulder, foot, width, t].map(v => v.toFixed(2)).join('|')
  let g = leadCache.get(key)
  if (g) return g
  const b = Math.max(reach - foot, reach * 0.35), a = Math.max(b - Math.min(0.3, shoulder * 0.6), b * 0.3)
  const s = new THREE.Shape()
  s.moveTo(-0.15, shoulder); s.lineTo(a, shoulder); s.lineTo(b, t); s.lineTo(reach, t)
  s.lineTo(reach, 0); s.lineTo(b - t * 0.5, 0); s.lineTo(a - t * 0.5, shoulder - t); s.lineTo(-0.15, shoulder - t); s.closePath()
  g = new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: false })
  g.translate(0, 0, -width / 2)
  leadCache.set(key, g)
  return g
}

/** Pad-Ausdehnung im Footprint-Koordinatensystem. */
function padLocalSize(p: Pad, f: Footprint): { sx: number; sy: number } {
  const rel = ((p.rot - f.rot) % 180 + 180) % 180
  return Math.abs(rel - 90) < 45 ? { sx: p.size.y, sy: p.size.x } : { sx: p.size.x, sy: p.size.y }
}

/** Beinchen für alle SMD-Pads, die über den Körper hinausragen. */
function addLeads(g: THREE.Group, f: Footprint, pk: PkgInfo, shoulder: number, skip?: (p: Pad) => boolean, m: THREE.Material = M.tin) {
  for (const p of f.pads) {
    if (p.type !== 'smd' || skip?.(p)) continue
    const { sx, sy } = padLocalSize(p, f)
    const nx = (p.local.x - pk.cx) / (pk.l / 2), nz = (p.local.y - pk.cy) / (pk.w / 2)
    let reach: number, width: number, padLen: number, rot: number, px: number, pz: number
    if (Math.abs(nx) >= Math.abs(nz)) {
      const sgn = Math.sign(nx) || 1
      reach = Math.abs(p.local.x - pk.cx) + sx / 2 - pk.l / 2 - 0.04; padLen = sx; width = sy
      rot = sgn > 0 ? 0 : Math.PI; px = pk.cx + sgn * pk.l / 2; pz = p.local.y
    } else {
      const sgn = Math.sign(nz) || 1
      reach = Math.abs(p.local.y - pk.cy) + sy / 2 - pk.w / 2 - 0.04; padLen = sy; width = sx
      rot = sgn > 0 ? -Math.PI / 2 : Math.PI / 2; px = p.local.x; pz = pk.cy + sgn * pk.w / 2
    }
    if (reach < 0.18) continue
    const wd = Math.max(0.14, Math.min(width * 0.8, width - 0.06))
    const mesh = new THREE.Mesh(leadGeom(reach, shoulder, Math.min(padLen * 0.75, reach * 0.6), wd, Math.min(0.2, Math.max(0.1, wd * 0.45))), m)
    mesh.position.set(px, 0, pz); mesh.rotation.y = rot
    mesh.castShadow = true
    g.add(mesh)
  }
}

/** Durchsteckstifte mit Lötkegel auf der Gegenseite. */
function addThruPins(g: THREE.Group, f: Footprint, ctx: PartCtx, top: number, square = false, m: THREE.Material = M.tin) {
  for (const p of f.pads) {
    if (p.type !== 'thru' || !p.drill) continue
    const d = Math.min(p.drill.d, p.drill.w ?? p.drill.d)
    const r = Math.max(0.15, d * 0.33)
    const below = ctx.thickness + 1.3
    const len = top + below
    const pin = square ? rbox(r * 1.8, len, r * 1.8, m, p.local.x, -below, p.local.y, 0.03) : cyl(r, len, m, p.local.x, -below, p.local.y, 12)
    g.add(pin)
    const fr = Math.max(r * 1.6, Math.min(p.size.x, p.size.y) * 0.42)
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(fr, r * 1.05, 0.7, 20), M.solder)
    cone.position.set(p.local.x, -ctx.thickness - 0.35, p.local.y)
    g.add(cone)
  }
}

function resistorCode(value: string): string {
  const m = value.replace(',', '.').match(/^\s*([\d.]+)\s*([mkMRΩ]?)/)
  if (!m) return ''
  const mult: Record<string, number> = { m: 1e-3, k: 1e3, M: 1e6, R: 1, 'Ω': 1, '': 1 }
  const v = parseFloat(m[1]) * mult[m[2]]
  if (!Number.isFinite(v) || v <= 0) return ''
  if (v < 1) return 'R' + String(Math.round(v * 1000)).padStart(3, '0')
  if (v < 10) return v.toFixed(1).replace('.', 'R')
  const e = Math.floor(Math.log10(v)) - 1
  return String(Math.round(v / Math.pow(10, e))) + e
}

const ledColor = (v: string): number => {
  const s = v.toLowerCase()
  if (/rot|red/.test(s)) return 0xff3b30
  if (/gr[uü]n|green/.test(s)) return 0x38d65b
  if (/blau|blue/.test(s)) return 0x3b82ff
  if (/gelb|yellow|amber|orange/.test(s)) return 0xffc233
  return 0xf5efc0
}

/** Zweipoler: kanonischer Rahmen mit Anschlüssen entlang x, Pin 1 bei -x. */
function twoPinFrame(f: Footprint, pk: PkgInfo): { g: THREE.Group; L: number; W: number } {
  const pads = f.pads.filter(p => p.type !== 'np_thru')
  const p1 = pads.find(p => p.num === '1' || /^(A|K|C|\+)$/i.test(p.num)) ?? pads[0]
  const p2 = pads.find(p => p !== p1) ?? p1
  const g = new THREE.Group()
  g.position.set(pk.cx, 0, pk.cy)
  const dx = p2.local.x - p1.local.x, dy = p2.local.y - p1.local.y
  if (Math.abs(dx) >= Math.abs(dy)) { g.rotation.y = dx >= 0 ? 0 : Math.PI; return { g, L: pk.l, W: pk.w } }
  g.rotation.y = dy >= 0 ? -Math.PI / 2 : Math.PI / 2
  return { g, L: pk.w, W: pk.l }
}

// ---------- Bauteile ----------
export function buildPart(f: Footprint, pk: PkgInfo, ctx: PartCtx): THREE.Group {
  const root = new THREE.Group()
  const bottom = f.side === 'bottom'
  const H = pk.h
  const at = (m: THREE.Object3D) => { m.position.x += pk.cx; m.position.z += pk.cy; root.add(m); return m }
  const fitLabel = (lines: string[], y: number, o: LabelOpts = {}, scale = 0.86) => {
    const l = label(lines, pk.l * scale, pk.w * scale, y, o, bottom)
    // lange Seite für den Text nutzen
    if (pk.w > pk.l * 1.25) { const r = label(lines, pk.w * scale, pk.l * scale, y, o, bottom); r.rotation.z = Math.PI / 2; return at(r) }
    return at(l)
  }
  const pin1Dot = (y: number) => {
    const p1 = f.pads.find(p => p.num === '1' || p.num === 'A1')
    if (!p1) return
    const sx = Math.sign(p1.local.x - pk.cx) || -1, sz = Math.sign(p1.local.y - pk.cy) || -1
    const r = Math.max(0.12, Math.min(pk.l, pk.w) * 0.055)
    const dot = new THREE.Mesh(new THREE.CircleGeometry(r, 24), new THREE.MeshStandardMaterial({ color: 0x0a0a0b, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -3 }))
    dot.rotation.x = -Math.PI / 2
    const inset = Math.max(r * 2.2, Math.min(pk.l, pk.w) * 0.14)
    dot.position.set(pk.cx + sx * (pk.l / 2 - inset), y + 0.006, pk.cy + sz * (pk.w / 2 - inset))
    root.add(dot)
  }

  switch (pk.kind) {
    case 'none': break

    case 'chipR': case 'chipC': case 'chipL': case 'chipF': case 'chipLED': {
      const { g, L, W } = twoPinFrame(f, pk)
      const t = Math.min(L * 0.24, 0.55)
      const big = pk.kind === 'chipL' && L > 3.5
      if (big) {
        g.add(rbox(L, H, W, M.ferrite, 0, 0, 0, Math.min(L, W) * 0.12))
        g.add(rbox(L * 0.22, 0.25, W * 0.9, M.tin, -L * 0.4, -0.01, 0, 0.02), rbox(L * 0.22, 0.25, W * 0.9, M.tin, L * 0.4, -0.01, 0, 0.02))
        g.add(label([f.value], L * 0.7, W * 0.5, H, { fg: '#d8d8d8' }, bottom))
      } else {
        const bodyM = pk.kind === 'chipR' || pk.kind === 'chipF' || pk.kind === 'chipLED' ? M.ceramic : pk.kind === 'chipC' ? M.mlcc : M.ferrite
        const hb = pk.kind === 'chipLED' ? H * 0.45 : H
        g.add(rbox(L - 0.02, hb - 0.01, W - 0.02, bodyM, 0, 0, 0, 0.02))
        g.add(rbox(t, hb + 0.012, W + 0.012, M.tin, -(L - t) / 2, -0.004, 0, 0.03), rbox(t, hb + 0.012, W + 0.012, M.tin, (L - t) / 2, -0.004, 0, 0.03))
        if (pk.kind === 'chipR' || pk.kind === 'chipF') {
          g.add(rbox(L - 2 * t - 0.02, 0.03, W - 0.06, pk.kind === 'chipF' ? M.fuse : M.resTop, 0, H - 0.02, 0, 0.005))
          const code = pk.kind === 'chipR' ? resistorCode(f.value) : ''
          if (code && L >= 1.5) g.add(label([code], (L - 2 * t) * 0.92, W * 0.82, H + 0.012, { fg: '#f2f2f2', alpha: 0.95, weight: 600 }, bottom))
        }
        if (pk.kind === 'chipLED') {
          const col = ledColor(f.value)
          g.add(rbox(L - 2 * t * 0.6, H - hb, W - 0.04, new THREE.MeshPhysicalMaterial({ color: col, roughness: 0.25, transmission: 0.55, thickness: 0.4, transparent: true, opacity: 0.88, emissive: col, emissiveIntensity: 0.12 }), 0, hb - 0.01, 0, 0.06))
        }
      }
      root.add(g); break
    }

    case 'diode': case 'tantal': {
      const { g, L, W } = twoPinFrame(f, pk)
      const bl = L * 0.78
      const isT = pk.kind === 'tantal'
      g.add(rbox(bl, H - 0.08, W, isT ? M.tantal : M.epoxy, 0, 0.08, 0, 0.08))
      g.add(rbox(L * 0.16, H * 0.5, W * 0.62, M.tin, -(L / 2 - L * 0.07), 0, 0, 0.03), rbox(L * 0.16, H * 0.5, W * 0.62, M.tin, L / 2 - L * 0.07, 0, 0, 0.03))
      g.add(rbox(bl * 0.14, 0.02, W - 0.05, isT ? M.tantalBand : M.band, -bl * 0.34, H - 0.012, 0, 0.004))
      if (!isT && bl > 2.4) g.add(label([f.value], bl * 0.55, W * 0.6, H, {}, bottom).translateX(bl * 0.1))
      root.add(g); break
    }

    case 'elecSMD': {
      const { g, L, W } = twoPinFrame(f, pk)
      const s = Math.min(L, W), r = s * 0.47
      g.add(rbox(s, 1.3, s, M.plastic, 0, 0, 0, 0.12))
      g.add(rbox(s * 0.3, 0.2, s * 0.22, M.tin, -s * 0.55, 0, 0, 0.02), rbox(s * 0.3, 0.2, s * 0.22, M.tin, s * 0.55, 0, 0, 0.02))
      g.add(cyl(r, H - 1.3, M.alu, 0, 1.3, 0, 48))
      const top = label([f.value.replace(/\s+/, '\n')], 2 * r, 2 * r, H, {
        fg: '#111', alpha: 0.95, weight: 600, maxFont: r * 0.42,
        draw: (c, w, h) => { c.fillStyle = '#16161a'; c.beginPath(); c.arc(w / 2, h / 2, w * 0.495, -Math.PI * 0.32, Math.PI * 0.32); c.closePath(); c.fill() }
      }, bottom)
      top.geometry = new THREE.CircleGeometry(r * 0.98, 48)
      g.add(top)
      root.add(g); break
    }

    case 'elecTHT': case 'radial': {
      const pads = f.pads.filter(p => p.type === 'thru')
      const cx = pads.reduce((s, p) => s + p.local.x, 0) / pads.length, cz = pads.reduce((s, p) => s + p.local.y, 0) / pads.length
      const r = Math.max(2, Math.min(pk.l, pk.w) / 2)
      if (pk.kind === 'elecTHT') {
        root.add(cyl(r, H - 0.3, M.sleeve, cx, 0.3, cz, 48), cyl(r * 0.94, 0.06, M.alu, cx, H, cz, 48))
        root.add(rbox(r * 0.5, H * 0.8, 0.05, M.band, cx + r * 0.2, H * 0.1, cz + r * 0.965, 0.01))
      } else root.add(rbox(pk.l, H, Math.max(pk.w, 2), M.mlcc, pk.cx, 0.8, pk.cy, 0.5))
      addThruPins(root, f, ctx, 0.9)
      break
    }

    case 'axial': {
      const pads = f.pads.filter(p => p.type === 'thru')
      const a = pads[0].local, b = pads[1].local
      const len = Math.hypot(b.x - a.x, b.y - a.y)
      const g = new THREE.Group()
      g.position.set((a.x + b.x) / 2, 0, (a.y + b.y) / 2)
      g.rotation.y = -Math.atan2(b.y - a.y, b.x - a.x)
      const isD = /^D/i.test(f.ref)
      const r = isD ? 1.0 : 1.15, bl = Math.min(len * 0.62, isD ? 4.2 : 6.5)
      const body = cyl(r, bl, isD ? M.epoxy : M.resBody, 0, 0, 0, 32)
      body.rotation.z = Math.PI / 2; body.position.set(0, r + 0.3, 0); g.add(body)
      const wire = cyl(0.28, len, M.tin, 0, 0, 0, 10); wire.rotation.z = Math.PI / 2; wire.position.set(0, r + 0.3, 0); g.add(wire)
      const bands = isD ? [[-0.36, 0xc9c9c9]] : [[-0.34, 0x8a4b12], [-0.17, 0x111111], [0, 0xd03020], [0.32, 0xc9a13a]]
      for (const [o, c] of bands) { const bd = cyl(r + 0.015, bl * 0.09, mat(c as number, 0.5), 0, 0, 0, 32); bd.rotation.z = Math.PI / 2; bd.position.set(bl * (o as number), r + 0.3, 0); g.add(bd) }
      root.add(g)
      addThruPins(root, f, ctx, r + 0.3)
      break
    }

    case 'ledTHT': {
      const d = Math.min(pk.l, pk.w), r = d / 2
      const col = ledColor(f.value + ' ' + f.lib)
      const lens = new THREE.MeshPhysicalMaterial({ color: col, roughness: 0.18, transmission: 0.5, thickness: 2, transparent: true, opacity: 0.85, emissive: col, emissiveIntensity: 0.1 })
      at(cyl(r * 1.12, 1.0, lens, 0, 0.6, 0, 36))
      at(cyl(r, H - 1.6 - r, lens, 0, 1.6, 0, 36))
      const dome = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), lens)
      dome.position.set(0, H - r, 0); at(dome)
      addThruPins(root, f, ctx, 0.8)
      break
    }
    case 'to92': {
      const thru = f.pads.filter(p => p.type === 'thru')
      const cx = thru.reduce((s, p) => s + p.local.x, 0) / thru.length, cz = thru.reduce((s, p) => s + p.local.y, 0) / thru.length
      const alongX = Math.abs(thru[0].local.x - thru[thru.length - 1].local.x) >= Math.abs(thru[0].local.y - thru[thru.length - 1].local.y)
      const s = new THREE.Shape(); s.absarc(0, 0, 2.4, -0.35, Math.PI + 0.35, false); s.closePath()
      const body = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 4.6, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08, bevelSegments: 2, curveSegments: 24 }), M.epoxy)
      // flache Seite Richtung Körpermitte-Versatz (Bestückungsdruck), sonst Standard
      const flatSign = alongX ? (pk.cy - cz >= 0 ? -1 : 1) : (pk.cx - cx >= 0 ? -1 : 1)
      const g = new THREE.Group(); g.position.set(cx, H - 4.7, cz)
      body.rotation.x = -Math.PI / 2
      g.rotation.y = alongX ? (flatSign > 0 ? Math.PI : 0) : (flatSign > 0 ? -Math.PI / 2 : Math.PI / 2)
      g.add(body); root.add(g)
      for (const p of thru) root.add(rbox(0.45, H - 4.6, 0.4, M.tin, p.local.x, 0, p.local.y, 0.02))
      addThruPins(root, f, ctx, 0.4)
      break
    }
    case 'fuseTHT': {
      const pads = f.pads.filter(p => p.type === 'thru')
      const a = pads[0].local, b = pads[1].local
      const len = Math.hypot(b.x - a.x, b.y - a.y)
      const g = new THREE.Group(); g.position.set((a.x + b.x) / 2, 0, (a.y + b.y) / 2); g.rotation.y = -Math.atan2(b.y - a.y, b.x - a.x)
      const fl = Math.min(20, len * 0.87), r = 2.6, y = 3.4
      const glass = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.05, transmission: 0.92, thickness: 0.6, transparent: true, opacity: 0.35 })
      const tube = cyl(r * 0.94, fl - 9, glass, 0, 0, 0, 28); tube.rotation.z = Math.PI / 2; tube.position.set(0, y, 0); g.add(tube)
      const wire = cyl(0.12, fl - 9, M.tin, 0, 0, 0, 8); wire.rotation.z = Math.PI / 2; wire.position.set(0, y, 0); g.add(wire)
      for (const sgn of [-1, 1]) {
        const cap = cyl(r, 5, M.tin, 0, 0, 0, 28); cap.rotation.z = Math.PI / 2; cap.position.set(sgn * (fl / 2 - 2.5), y, 0); g.add(cap)
        g.add(rbox(5.5, y + 1.2, 0.35, M.steel, sgn * (fl / 2 - 2.5), 0, r + 0.1, 0.05), rbox(5.5, y + 1.2, 0.35, M.steel, sgn * (fl / 2 - 2.5), 0, -r - 0.1, 0.05))
        g.add(rbox(5.5, 0.35, 2 * r + 0.5, M.steel, sgn * (fl / 2 - 2.5), 0.15, 0, 0.05))
      }
      root.add(g)
      addThruPins(root, f, ctx, 0.4)
      break
    }

    case 'crystalSMD': {
      at(rbox(pk.l, H * 0.55, pk.w, mat(0x2b2620, 0.6), 0, 0, 0, 0.05))
      at(rbox(pk.l - 0.3, H * 0.45, pk.w - 0.3, M.steel, 0, H * 0.55, 0, 0.08))
      fitLabel([f.value], H, { fg: '#3a3a3a', alpha: 0.85 }, 0.7)
      break
    }
    case 'crystalTHT': {
      at(rbox(pk.l, H, pk.w, M.steel, 0, 0.3, 0, Math.min(pk.l, pk.w) * 0.45))
      fitLabel([f.value], H + 0.3, { fg: '#333' }, 0.6)
      addThruPins(root, f, ctx, 0.5)
      break
    }

    case 'gullwing': case 'generic': case 'bga': case 'qfn': case 'tht': {
      const leaded = pk.kind === 'gullwing' || pk.kind === 'generic'
      const stand = leaded ? 0.1 : pk.kind === 'tht' ? 0.5 : 0.02
      if (pk.kind === 'bga') at(rbox(pk.l, 0.35, pk.w, M.modulePcb, 0, 0.12, 0, 0.02))
      at(rbox(pk.kind === 'bga' ? pk.l - 0.4 : pk.l, H - stand - (pk.kind === 'bga' ? 0.35 : 0), pk.kind === 'bga' ? pk.w - 0.4 : pk.w, M.epoxy, 0, stand + (pk.kind === 'bga' ? 0.35 : 0), 0, Math.min(0.12, H * 0.12)))
      if (leaded) addLeads(root, f, pk, stand + (H - stand) * 0.5)
      if (pk.kind === 'qfn') {
        for (const p of f.pads) {
          if (p.type !== 'smd') continue
          const nx = Math.abs(p.local.x - pk.cx) / (pk.l / 2), nz = Math.abs(p.local.y - pk.cy) / (pk.w / 2)
          if (Math.max(nx, nz) < 0.75) continue
          const { sx, sy } = padLocalSize(p, f)
          root.add(rbox(Math.min(sx, 0.9), 0.22, Math.min(sy, 0.9), M.tin, Math.max(pk.cx - pk.l / 2 + 0.1, Math.min(pk.cx + pk.l / 2 - 0.1, p.local.x)), 0, Math.max(pk.cy - pk.w / 2 + 0.1, Math.min(pk.cy + pk.w / 2 - 0.1, p.local.y)), 0.01))
        }
      }
      if (pk.kind === 'tht') {
        for (const p of f.pads) if (p.type === 'thru') root.add(rbox(0.5, H * 0.5, 0.28, M.tin, p.local.x, 0, p.local.y, 0.02))
        addThruPins(root, f, ctx, 0.6)
      }
      if (Math.min(pk.l, pk.w) >= 1.2) fitLabel(splitMarking(f.value), H, {}, pk.l < 3 ? 0.8 : 0.72)
      if (Math.min(pk.l, pk.w) >= 2.5) pin1Dot(H)
      break
    }

    case 'dpak': case 'to220': {
      const smd = f.pads.filter(p => p.type === 'smd')
      if (smd.length) {
        const tab = smd.reduce((a, b) => a.size.x * a.size.y >= b.size.x * b.size.y ? a : b)
        const { sx, sy } = padLocalSize(tab, f)
        root.add(rbox(sx * 0.94, 0.55, sy * 0.96, M.tin, tab.local.x, 0, tab.local.y, 0.04))
        at(rbox(pk.l, H, pk.w, M.epoxy, 0, 0, 0, 0.12))
        addLeads(root, f, pk, H * 0.45, p => p === tab)
        fitLabel(splitMarking(f.value), H, {}, 0.72)
      } else {
        // stehendes TO-220: Körper + Kühlfahne
        const thru = f.pads.filter(p => p.type === 'thru')
        const cx = thru.reduce((s, p) => s + p.local.x, 0) / thru.length, cz = thru.reduce((s, p) => s + p.local.y, 0) / thru.length
        const alongX = Math.abs(thru[0].local.x - thru[thru.length - 1].local.x) >= Math.abs(thru[0].local.y - thru[thru.length - 1].local.y)
        // Kühlfahne liegt auf der Seite, zu der der Körperumriss gegenüber der Pinreihe versetzt ist
        const off = alongX ? pk.cy - cz : pk.cx - cx
        const g = new THREE.Group(); g.position.set(cx, 0, cz)
        g.rotation.y = alongX ? (off > 0.2 ? Math.PI : 0) : (off > 0.2 ? Math.PI / 2 : -Math.PI / 2)
        g.add(rbox(10, 9.2, 4.4, M.epoxy, 0, 3.2, 0, 0.2))
        const tab = new THREE.Shape(); tab.moveTo(-5, 0); tab.lineTo(5, 0); tab.lineTo(5, 15.5); tab.lineTo(-5, 15.5); tab.closePath()
        const hole = new THREE.Path(); hole.absarc(0, 12.6, 1.8, 0, Math.PI * 2, true); tab.holes.push(hole)
        const tm = new THREE.Mesh(new THREE.ExtrudeGeometry(tab, { depth: 1.3, bevelEnabled: false, curveSegments: 20 }), M.tin)
        tm.position.set(0, 3.2, -2.55); g.add(tm)
        const lb = label(splitMarking(f.value), 8.6, 6, 0, {}, false)
        lb.rotation.x = 0; lb.position.set(0, 3.2 + 4.8, 2.21); g.add(lb)
        root.add(g)
        root.userData.sinkAnchor = { x: cx, z: cz, rotY: g.rotation.y }
        for (const p of thru) root.add(rbox(alongX ? 0.8 : 0.5, 3.4, alongX ? 0.5 : 0.8, M.tin, p.local.x, 0, p.local.y, 0.02))
        addThruPins(root, f, ctx, 0.5)
      }
      break
    }

    case 'header': case 'socket': {
      const pads = f.pads.filter(p => p.type !== 'np_thru')
      const pitch = pk.pitch ?? 2.54
      const sock = pk.kind === 'socket'
      const bh = sock ? 8.5 : pitch
      for (const p of pads) {
        root.add(rbox(pitch, bh, pitch, M.plastic, p.local.x, 0, p.local.y, 0.12))
        const pw = pitch * 0.25
        if (sock) {
          root.add(rbox(pitch * 0.42, 0.05, pitch * 0.42, M.dark, p.local.x, bh - 0.03, p.local.y, 0.01))
          root.add(rbox(pw, ctx.thickness + 1.5, pw, M.gold, p.local.x, -(ctx.thickness + 1.5), p.local.y, 0.02))
        } else {
          const below = p.type === 'thru' ? ctx.thickness + 1.5 : 0
          root.add(rbox(pw, bh + 6 + below, pw, M.gold, p.local.x, -below, p.local.y, 0.04))
        }
        if (p.type === 'thru') {
          const cone = new THREE.Mesh(new THREE.CylinderGeometry(Math.min(p.size.x, p.size.y) * 0.42, pw * 0.75, 0.7, 20), M.solder)
          cone.position.set(p.local.x, -ctx.thickness - 0.35, p.local.y); root.add(cone)
        }
      }
      break
    }

    case 'usb': {
      const smd = f.pads.filter(p => p.type === 'smd')
      const src = smd.length ? smd : f.pads
      const mx = src.reduce((s, p) => s + p.local.x, 0) / src.length - pk.cx, mz = src.reduce((s, p) => s + p.local.y, 0) / src.length - pk.cy
      const g = new THREE.Group(); g.position.set(pk.cx, 0, pk.cy)
      let across = pk.l, depth = pk.w
      if (Math.abs(mz) >= Math.abs(mx)) g.rotation.y = mz > 0 ? 0 : Math.PI
      else { g.rotation.y = mx > 0 ? -Math.PI / 2 : Math.PI / 2; across = pk.w; depth = pk.l }
      // Hülse als Rohr mit runden Ecken, Öffnung Richtung -z
      const rr = (w: number, h: number, r: number, y0: number) => {
        const s = new THREE.Shape(); const x = -w / 2
        s.moveTo(x + r, y0); s.lineTo(x + w - r, y0); s.absarc(x + w - r, y0 + r, r, -Math.PI / 2, 0, false)
        s.lineTo(x + w, y0 + h - r); s.absarc(x + w - r, y0 + h - r, r, 0, Math.PI / 2, false)
        s.lineTo(x + r, y0 + h); s.absarc(x + r, y0 + h - r, r, Math.PI / 2, Math.PI, false)
        s.lineTo(x, y0 + r); s.absarc(x + r, y0 + r, r, Math.PI, Math.PI * 1.5, false)
        return s
      }
      const wall = 0.3, r = Math.min(H * 0.42, 1.25)
      const outer = rr(across, H, r, 0)
      outer.holes.push(rr(across - 2 * wall, H - 2 * wall, Math.max(0.1, r - wall), wall) as unknown as THREE.Path)
      const shell = new THREE.Mesh(new THREE.ExtrudeGeometry(outer, { depth, bevelEnabled: false, curveSegments: 10 }), M.steel)
      shell.position.z = -depth / 2; shell.castShadow = true
      g.add(shell)
      g.add(rbox(across - 2 * wall, H - 2 * wall, 0.4, M.plastic, 0, wall, depth / 2 - 0.2, 0.02))
      g.add(rbox(across - 2 * wall - 1.6, 0.7, depth * 0.7, M.plastic, 0, H / 2 - 0.35, depth * 0.08, 0.1))
      g.add(rbox(across - 2 * wall - 2.2, 0.02, depth * 0.5, M.gold, 0, H / 2 + 0.35, -depth * 0.02, 0.005))
      root.add(g)
      addThruPins(root, f, ctx, 0.3, false, M.steel)
      break
    }

    case 'xt': {
      // Hochstrom-Steckverbinder (XT30/60/90): gelbes Gehäuse, zwei vergoldete Rundkontakte.
      // Der Gegenstecker mit Kabeln hängt als eigene Gruppe „plug" daran und wird bei Bedarf eingeblendet.
      const thru = f.pads.filter(p => p.type !== 'np_thru')
      const px = thru.reduce((s, p) => s + p.local.x, 0) / thru.length, pz = thru.reduce((s, p) => s + p.local.y, 0) / thru.length
      const offX = pk.cx - px, offZ = pk.cy - pz
      const horizontal = Math.hypot(offX, offZ) > 1.5
      const yellow = mat(0xf0b400, 0.42), red = mat(0xc81e1e, 0.5), black = mat(0x111113, 0.5)
      const g = new THREE.Group(); g.position.set(pk.cx, 0, pk.cy)
      // kanonisch: Kontakte nebeneinander entlang x, Steckrichtung -z (liegend) bzw. +y (stehend)
      const alongX = Math.abs(thru[0].local.x - thru[thru.length - 1].local.x) >= Math.abs(thru[0].local.y - thru[thru.length - 1].local.y)
      if (horizontal) g.rotation.y = alongX ? (offZ < 0 ? 0 : Math.PI) : (offX < 0 ? Math.PI / 2 : -Math.PI / 2)
      else g.rotation.y = alongX ? 0 : Math.PI / 2
      const wide = alongX ? pk.l : pk.w, deep = alongX ? pk.w : pk.l
      const pitch = Math.hypot(thru[0].local.x - thru[thru.length - 1].local.x, thru[0].local.y - thru[thru.length - 1].local.y) || wide * 0.46
      const hBody = horizontal ? H : wide * 0.52, r = Math.min(pitch * 0.24, hBody * 0.3)
      const plug = new THREE.Group(); plug.name = 'plug'; plug.visible = false
      const cable = (x: number, m: THREE.Material, from: THREE.Vector3, dir: THREE.Vector3) => {
        const a = from.clone(), b = a.clone().addScaledVector(dir, 14), c = b.clone().addScaledVector(dir, 16).add(new THREE.Vector3(x * 0.4, horizontal ? -3 : 8, horizontal ? 0 : -14))
        const d = c.clone().addScaledVector(dir, horizontal ? 26 : 6).add(new THREE.Vector3(x * 0.8, horizontal ? -ctx.thickness - 4 : -2, horizontal ? 0 : -30))
        const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([a, b, c, d]), 40, r * 0.95, 14, false), m)
        tube.castShadow = true; plug.add(tube)
      }
      if (horizontal) {
        g.add(rbox(wide, hBody, deep, yellow, 0, 0, 0, 0.6))
        for (const s of [-1, 1]) {
          const well = cyl(r * 1.45, 0.4, M.dark, 0, 0, 0, 28); well.rotation.x = Math.PI / 2; well.position.set(s * pitch / 2, hBody / 2, -deep / 2 - 0.02); g.add(well)
          const pin = cyl(r, deep * 0.55, M.gold, 0, 0, 0, 24); pin.rotation.x = Math.PI / 2; pin.position.set(s * pitch / 2, hBody / 2, -deep / 2 + deep * 0.2); g.add(pin)
          const net = thru.find(p => Math.sign((alongX ? p.local.x - px : p.local.y - pz)) === s || thru.length === 1)
          cable(s, net && ctx.isGnd?.(net.net) ? black : red, new THREE.Vector3(s * pitch / 2, hBody / 2, -deep / 2 - deep * 0.9), new THREE.Vector3(0, 0, -1))
        }
        // Gegenstecker: steckt vor der Öffnung, mit Griffrillen
        plug.add(rbox(wide, hBody, deep * 0.95, yellow, 0, 0, -deep / 2 - deep * 0.475 - 0.3, 0.6))
        for (let k = 0; k < 4; k++) plug.add(rbox(wide + 0.3, hBody * 0.5, 0.5, yellow, 0, hBody * 0.25, -deep / 2 - deep * 0.3 - k * 1.3, 0.1))
      } else {
        g.add(rbox(wide, hBody * 0.9, deep, yellow, 0, 0, 0, 0.6))
        g.add(rbox(wide * 0.92, H - hBody * 0.9, deep * 0.86, yellow, 0, hBody * 0.9, 0, 0.5))
        for (const s of [-1, 1]) {
          g.add(cyl(r * 1.45, 0.3, M.dark, s * pitch / 2, H - 0.25, 0, 28), cyl(r, H * 0.5, M.gold, s * pitch / 2, H * 0.45, 0, 24))
          const net = thru.find(p => Math.sign((alongX ? p.local.x - px : p.local.y - pz)) === s || thru.length === 1)
          cable(s, net && ctx.isGnd?.(net.net) ? black : red, new THREE.Vector3(s * pitch / 2, H + hBody * 1.5, 0), new THREE.Vector3(0, 1, 0))
        }
        plug.add(rbox(wide, hBody * 1.6, deep, yellow, 0, H + 0.3, 0, 0.6))
      }
      g.add(plug)
      root.add(g)
      addThruPins(root, f, ctx, 0.5, false, M.gold)
      break
    }

    case 'terminal': {
      const thru = f.pads.filter(p => p.type === 'thru')
      at(rbox(pk.l, H * 0.62, pk.w, M.green, 0, 0, 0, 0.25))
      const alongX = pk.l >= pk.w
      const padC = thru.reduce((s, p) => s + (alongX ? p.local.y : p.local.x), 0) / Math.max(1, thru.length)
      const front = (alongX ? pk.cy : pk.cx) >= padC ? 1 : -1
      // hinterer, höherer Block mit Schrauben
      const backC = (alongX ? pk.cy : pk.cx) - front * (alongX ? pk.w : pk.l) * 0.12
      if (alongX) root.add(rbox(pk.l, H, pk.w * 0.72, M.green, pk.cx, 0, backC, 0.25)); else root.add(rbox(pk.l * 0.72, H, pk.w, M.green, backC, 0, pk.cy, 0.25))
      for (const p of thru) {
        const sx = alongX ? p.local.x : backC, sz = alongX ? backC : p.local.y
        root.add(cyl(1.55, 0.25, M.steel, sx, H - 0.12, sz, 28))
        const slot = rbox(2.6, 0.06, 0.45, M.dark, sx, H + 0.1, sz, 0.01); slot.rotation.y = 0.5; root.add(slot)
        const e = (alongX ? pk.cy : pk.cx) + front * ((alongX ? pk.w : pk.l) / 2 - 0.1)
        if (alongX) root.add(rbox(3.0, H * 0.34, 0.3, M.dark, p.local.x, H * 0.12, e, 0.05)); else root.add(rbox(0.3, H * 0.34, 3.0, M.dark, e, H * 0.12, p.local.y, 0.05))
      }
      addThruPins(root, f, ctx, 0.5)
      break
    }

    case 'switch': {
      const hb = Math.min(H * 0.55, 2.0)
      at(rbox(pk.l, hb, pk.w, M.plastic, 0, 0, 0, 0.15))
      at(rbox(pk.l - 0.25, 0.14, pk.w - 0.25, M.steel, 0, hb, 0, 0.05))
      at(cyl(Math.min(pk.l, pk.w) * 0.27, H - hb, M.plastic, 0, hb, 0, 32))
      addLeads(root, f, pk, hb * 0.4)
      addThruPins(root, f, ctx, 0.4)
      break
    }

    case 'connector': {
      const white = /JST|XH|PH|MOLEX|PICOBLADE|HIROSE|FPC|FFC|WAGO|2601/i.test(f.lib)
      at(rbox(pk.l, H, pk.w, white ? M.plasticWhite : M.plastic, 0, 0, 0, 0.2))
      at(rbox(pk.l * 0.82, 0.05, pk.w * 0.55, M.dark, 0, H - 0.03, 0, 0.01))
      addLeads(root, f, pk, Math.min(H * 0.3, 0.6))
      addThruPins(root, f, ctx, 0.4)
      break
    }

    case 'led5050': {
      at(rbox(pk.l, H, pk.w, M.plasticWhite, 0, 0, 0, 0.08))
      const s = Math.min(pk.l, pk.w)
      const col = ledColor(f.value + ' ' + f.lib)
      const lens = new THREE.MeshPhysicalMaterial({ color: 0xfff6d8, roughness: 0.15, transmission: 0.6, thickness: 0.5, transparent: true, opacity: 0.8, emissive: col, emissiveIntensity: 0.04 })
      at(cyl(s * 0.4, 0.04, M.dark, 0, H - 0.05, 0, 48))
      at(cyl(s * 0.38, 0.05, lens, 0, H - 0.03, 0, 48))
      at(rbox(s * 0.16, 0.03, s * 0.16, M.dark, -s * 0.08, H - 0.04, 0, 0.01))
      for (const [x, c] of [[-0.1, 0xd02020], [0.05, 0x20b040], [0.2, 0x2040d0]] as const) at(rbox(s * 0.08, 0.03, s * 0.08, mat(c, 0.4), s * x, H - 0.035, s * 0.12, 0.005))
      // Pin-1-Ecke abgeschrägt wie beim Original
      const p1 = f.pads.find(p => p.num === '1')
      if (p1) at(rbox(s * 0.12, 0.02, s * 0.12, M.tin, (Math.sign(p1.local.x - pk.cx) || -1) * (pk.l / 2 - s * 0.1), H, (Math.sign(p1.local.y - pk.cy) || -1) * (pk.w / 2 - s * 0.1), 0.005))
      addLeads(root, f, pk, H * 0.3)
      break
    }

    case 'battery': {
      const long = Math.max(pk.l, pk.w), short = Math.min(pk.l, pk.w), alongX = pk.l >= pk.w
      if (H >= 15) {
        // Akkuhalter (18650 o. ä.): offene Wanne mit liegender Zelle
        at(rbox(pk.l, 2.2, pk.w, M.plastic, 0, 0, 0, 0.4))
        for (const s of [-1, 1]) at(rbox(alongX ? 2 : pk.l, H * 0.75, alongX ? pk.w : 2, M.plastic, alongX ? s * (long / 2 - 1) : 0, 0, alongX ? 0 : s * (long / 2 - 1), 0.3))
        const r = Math.min(H * 0.45, short * 0.46)
        const cell = cyl(r, long - 6, mat(0x1f4fa8, 0.35), 0, 0, 0, 40)
        cell.rotation.z = Math.PI / 2; if (!alongX) cell.rotation.set(Math.PI / 2, 0, 0)
        cell.position.set(0, 2.2 + r, 0); at(cell)
        const cap = cyl(r * 0.45, 0.6, M.steel, 0, 0, 0, 24)
        cap.rotation.copy(cell.rotation); cap.position.set(alongX ? long / 2 - 3.2 : 0, 2.2 + r, alongX ? 0 : long / 2 - 3.2); at(cap)
      } else {
        // Knopfzellenhalter: Sockel, Zelle, Federbügel
        at(rbox(pk.l, 1.0, pk.w, M.plastic, 0, 0, 0, 0.3))
        const r = short * 0.44
        at(cyl(r, H - 1.3, mat(0x9ea2a7, 0.45, 1), 0, 1.0, 0, 64))
        const lb = label([f.value && !/BATTERY|CELL|HOLDER/i.test(f.value) ? f.value : 'CR2032', '3V'], r * 1.3, r * 0.9, H - 0.3 + 0.003, { fg: '#3a3a3a', alpha: 0.9 }, bottom)
        lb.position.x += pk.cx; lb.position.z += pk.cy; root.add(lb)
        at(rbox(alongX ? long * 0.62 : short * 0.38, 0.25, alongX ? short * 0.38 : long * 0.62, M.steel, 0, H - 0.3, 0, 0.06))
      }
      addLeads(root, f, pk, 0.5)
      addThruPins(root, f, ctx, 0.5)
      break
    }

    case 'buzzer': {
      const r = Math.min(pk.l, pk.w) / 2 * 0.98
      at(cyl(r, H, M.plastic, 0, 0, 0, 64))
      at(cyl(r * 0.94, 0.03, mat(0x26262a, 0.75), 0, H, 0, 64))
      at(cyl(r * 0.16, 0.04, M.dark, 0, H + 0.01, 0, 32))
      if (r >= 4) { const lb = label(['+'], r * 0.4, r * 0.4, H + 0.04, { fg: '#bbb' }, bottom); lb.position.x += pk.cx + r * 0.5; lb.position.z += pk.cy - r * 0.5; root.add(lb) }
      addLeads(root, f, pk, 0.4)
      addThruPins(root, f, ctx, 0.4)
      break
    }

    case 'pot': {
      const s = Math.min(pk.l, pk.w)
      if (H <= 6) {
        // Trimmer (z. B. 3362): blauer Würfel mit weißem Stellrad und Schlitz
        at(rbox(pk.l, H * 0.72, pk.w, mat(0x2050b8, 0.45), 0, 0, 0, 0.15))
        at(cyl(s * 0.36, H * 0.28, M.plasticWhite, 0, H * 0.72, 0, 40))
        const slot = rbox(s * 0.56, 0.08, s * 0.1, M.dark, 0, H - 0.04, 0, 0.01); slot.position.x += pk.cx; slot.position.z += pk.cy; slot.rotation.y = 0.6; root.add(slot)
      } else {
        // Drehpoti stehend: Gehäuse, Gewindebuchse, gerändelte Achse
        at(rbox(pk.l, 6.5, pk.w, M.steel, 0, 0, 0, 0.3))
        at(rbox(pk.l * 0.9, 0.4, pk.w * 0.9, M.plastic, 0, 0.3, 0, 0.1))
        at(cyl(3.5, 3, M.steel, 0, 6.5, 0, 40))
        at(cyl(3, H - 9.5, M.alu, 0, 9.5, 0, 24))
        at(rbox(0.6, 0.1, 6.2, M.dark, 0, H - 0.08, 0, 0.01))
      }
      addLeads(root, f, pk, 0.4)
      addThruPins(root, f, ctx, 0.5)
      break
    }

    case 'jack': case 'rj45': case 'sdcard': {
      // Öffnung zeigt von den Anschlüssen weg (wie bei der USB-Buchse)
      const src = f.pads.filter(p => p.type !== 'np_thru')
      const mx = src.reduce((s, p) => s + p.local.x, 0) / src.length - pk.cx, mz = src.reduce((s, p) => s + p.local.y, 0) / src.length - pk.cy
      const g = new THREE.Group(); g.position.set(pk.cx, 0, pk.cy)
      let across = pk.l, depth = pk.w
      if (Math.abs(mz) >= Math.abs(mx)) g.rotation.y = mz > 0 ? 0 : Math.PI
      else { g.rotation.y = mx > 0 ? -Math.PI / 2 : Math.PI / 2; across = pk.w; depth = pk.l }
      if (pk.kind === 'jack') {
        g.add(rbox(across, H, depth, M.plastic, 0, 0, 0, 0.4))
        const r = Math.min(across, H) * 0.3
        const hole = cyl(r, 0.4, M.dark, 0, 0, 0, 40); hole.rotation.x = Math.PI / 2; hole.position.set(0, H * 0.55, -depth / 2 + 0.18); g.add(hole)
        const pin = cyl(r * 0.3, depth * 0.5, M.gold, 0, 0, 0, 20); pin.rotation.x = Math.PI / 2; pin.position.set(0, H * 0.55, -depth / 2 + depth * 0.25); g.add(pin)
      } else if (pk.kind === 'rj45') {
        g.add(rbox(across, H, depth, M.steel, 0, 0, 0, 0.25))
        g.add(rbox(across * 0.7, H * 0.5, 0.2, M.dark, 0, H * 0.22, -depth / 2 - 0.02, 0.02))
        g.add(rbox(across * 0.34, H * 0.18, 0.2, M.dark, 0, H * 0.06, -depth / 2 - 0.02, 0.02))
        for (const [s, c] of [[-1, 0x22c040], [1, 0xe0a020]] as const) g.add(rbox(across * 0.12, H * 0.1, 0.2, mat(c, 0.3, 0, { emissive: c, emissiveIntensity: 0.15 }), s * across * 0.38, H * 0.82, -depth / 2 - 0.03, 0.02))
      } else {
        g.add(rbox(across, H, depth, M.steel, 0, 0, 0, 0.08))
        g.add(rbox(across * 0.8, 0.02, depth * 0.06, M.dark, 0, H, depth * 0.15, 0.005), rbox(across * 0.8, 0.02, depth * 0.06, M.dark, 0, H, -depth * 0.15, 0.005))
        g.add(rbox(across * 0.75, H * 0.6, 0.12, M.dark, 0, H * 0.2, -depth / 2 - 0.01, 0.01))
      }
      root.add(g)
      addLeads(root, f, pk, Math.min(H * 0.3, 0.6))
      addThruPins(root, f, ctx, 0.4, false, pk.kind === 'jack' ? M.tin : M.steel)
      break
    }

    case 'relay': {
      const blue = /SRD|SONGLE|JQC|HK19|SRS/i.test(f.value + f.lib)
      at(rbox(pk.l, H, pk.w, blue ? mat(0x1e50b4, 0.4) : M.plastic, 0, 0, 0, 0.3))
      fitLabel(splitMarking(f.value), H, { fg: blue ? '#e8e8e8' : '#cfcfcf', alpha: 0.9 }, 0.7)
      addThruPins(root, f, ctx, 0.5)
      break
    }

    case 'module': {
      const thruPads = f.pads.filter(p => p.type === 'thru')
      if (thruPads.length) {
        // Aufsteckmodul (DevKit, SuperMini …): Platine auf Stiftleisten, Abschirmblech und USB-Buchse obenauf
        const base = 2.54, top = base + 1.2
        for (const p of thruPads) {
          root.add(rbox(2.54, base, 2.54, M.plastic, p.local.x, 0, p.local.y, 0.12))
          root.add(rbox(0.64, top + 0.6 + ctx.thickness + 1.5, 0.64, M.gold, p.local.x, -(ctx.thickness + 1.5), p.local.y, 0.04))
          const cone = new THREE.Mesh(new THREE.CylinderGeometry(Math.min(p.size.x, p.size.y) * 0.42, 0.45, 0.7, 20), M.solder)
          cone.position.set(p.local.x, -ctx.thickness - 0.35, p.local.y); root.add(cone)
        }
        at(rbox(pk.l, 1.2, pk.w, M.modulePcb, 0, base, 0, 0.3))
        const long = Math.max(pk.l, pk.w), short = Math.min(pk.l, pk.w), alongX = pk.l >= pk.w
        const sl = Math.min(long * 0.45, 18), sw = Math.min(short * 0.6, 16)
        const s = rbox(alongX ? sl : sw, 2.4, alongX ? sw : sl, M.steel, 0, top, 0, 0.3)
        s.position.x += alongX ? long * 0.12 : 0; s.position.z += alongX ? 0 : long * 0.12; at(s)
        const u = rbox(alongX ? 7.4 : 8.9, 3.2, alongX ? 8.9 : 7.4, M.steel, 0, top, 0, 1.2)
        u.position.x += alongX ? -(long / 2 - 3.2) : 0; u.position.z += alongX ? 0 : -(long / 2 - 3.2); at(u)
        const lb2 = label(splitMarking(f.value), (alongX ? sl : sw) * 0.86, (alongX ? sw : sl) * 0.6, top + 2.4, { fg: '#2b2b2b', alpha: 0.9 }, bottom)
        lb2.position.x += pk.cx + (alongX ? long * 0.12 : 0); lb2.position.z += pk.cy + (alongX ? 0 : long * 0.12); root.add(lb2)
        break
      }
      at(rbox(pk.l, 0.8, pk.w, M.modulePcb, 0, 0, 0, 0.03))
      // Antennenseite = Kante ohne Pads
      const near = (fn: (p: Pad) => number) => f.pads.filter(p => fn(p) < 1.6).length
      const edges = [
        { n: near(p => Math.abs(p.local.x - (pk.cx - pk.l / 2))), ax: 'x', s: -1 }, { n: near(p => Math.abs(p.local.x - (pk.cx + pk.l / 2))), ax: 'x', s: 1 },
        { n: near(p => Math.abs(p.local.y - (pk.cy - pk.w / 2))), ax: 'y', s: -1 }, { n: near(p => Math.abs(p.local.y - (pk.cy + pk.w / 2))), ax: 'y', s: 1 }
      ].filter(e => e.n === 0 && (e.ax === 'x' ? pk.l : pk.w) >= 14)
      const ant = edges[0]
      const al = ant ? 6.2 : 0
      const sl = pk.l - 1.6 - (ant?.ax === 'x' ? al : 0), sw = pk.w - 1.6 - (ant?.ax === 'y' ? al : 0)
      const ox = ant?.ax === 'x' ? -ant.s * al / 2 : 0, oz = ant?.ax === 'y' ? -ant.s * al / 2 : 0
      at(rbox(sl, H - 0.8, sw, M.steel, ox, 0.8, oz, 0.25))
      const lb = label(splitMarking(f.value), Math.max(sl, sw) * 0.8, Math.min(sl, sw) * 0.5, H, { fg: '#2b2b2b', alpha: 0.9 }, bottom)
      if (sw > sl) lb.rotation.z = Math.PI / 2
      lb.position.x += pk.cx + ox; lb.position.z += pk.cy + oz; root.add(lb)
      if (ant) {
        const aw = ant.ax === 'x' ? al - 0.8 : pk.l - 1.2, ah = ant.ax === 'x' ? pk.w - 1.2 : al - 0.8
        const a = label([], aw, ah, 0.8, {
          draw: (c, w, h) => {
            c.strokeStyle = '#c9a24a'; c.lineWidth = Math.max(2, Math.min(w, h) * 0.05); c.beginPath()
            const horiz = w >= h, n = 7
            for (let i = 0; i <= n; i++) {
              const t = i / n
              if (horiz) { const x = w * (0.06 + 0.88 * t); c.lineTo(x, i % 2 ? h * 0.2 : h * 0.8); c.lineTo(x + w * 0.88 / n, i % 2 ? h * 0.2 : h * 0.8) }
              else { const y = h * (0.06 + 0.88 * t); c.lineTo(i % 2 ? w * 0.2 : w * 0.8, y); c.lineTo(i % 2 ? w * 0.2 : w * 0.8, y + h * 0.88 / n) }
            }
            c.stroke()
          }
        }, bottom)
        a.position.x += pk.cx + (ant.ax === 'x' ? ant.s * (pk.l / 2 - al / 2) : 0); a.position.z += pk.cy + (ant.ax === 'y' ? ant.s * (pk.w / 2 - al / 2) : 0)
        root.add(a)
      }
      break
    }
  }
  root.traverse(o => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true } })
  return root
}

/** Lange Typbezeichnungen in zwei Zeilen teilen (wie Laserbeschriftung). */
function splitMarking(v: string): string[] {
  const s = v.trim()
  if (!s) return []
  if (s.length <= 8) return [s]
  const sp = s.split(/[\s_]+/)
  if (sp.length > 1) return sp.slice(0, 3)
  const dash = s.lastIndexOf('-')
  if (dash >= 3 && dash < s.length - 1) return [s.slice(0, dash), s.slice(dash + 1)]
  const cut = Math.ceil(s.length / 2)
  return [s.slice(0, cut), s.slice(cut)]
}
