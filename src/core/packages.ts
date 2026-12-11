// Gehäuseerkennung: aus Footprint-Name, Referenz und Pad-Geometrie wird ein Bauteiltyp
// mit Körpermaßen abgeleitet. Grundlage für 3D-Darstellung und thermisches Modell.
import type { Footprint } from './model'
import { emptyBBox, shapeBBox } from './geom'

export type PkgKind =
  | 'chipR' | 'chipC' | 'chipL' | 'chipLED' | 'chipF' | 'diode' | 'tantal'
  | 'gullwing' | 'qfn' | 'bga' | 'dpak' | 'to220'
  | 'elecSMD' | 'elecTHT' | 'crystalSMD' | 'crystalTHT'
  | 'header' | 'socket' | 'usb' | 'connector' | 'terminal' | 'module'
  | 'switch' | 'axial' | 'radial' | 'tht' | 'none' | 'generic'
  | 'ledTHT' | 'to92' | 'fuseTHT' | 'xt'
  | 'led5050' | 'battery' | 'buzzer' | 'pot' | 'jack' | 'rj45' | 'sdcard' | 'relay'

export interface PkgInfo {
  kind: PkgKind
  /** Körper in Footprint-Koordinaten (unrotiert): Mitte + Länge (x) × Breite (y). */
  cx: number; cy: number; l: number; w: number
  h: number          // Höhe über der Platine in mm
  theta: number      // Wärmewiderstand Hotspot/Sperrschicht → Platine in K/W (Schätzwert)
  label: string
  pitch?: number
}

interface BB { minX: number; minY: number; maxX: number; maxY: number }
const bbOK = (b: BB) => Number.isFinite(b.minX) && b.maxX > b.minX && b.maxY > b.minY

function layerBBox(f: Footprint, suffix: string): BB {
  const bb = emptyBBox()
  for (const g of f.localGraphics) if (g.layer.endsWith(suffix)) shapeBBox(g.shape, bb)
  return bb
}
function padsBBox(f: Footprint, grow = 0): BB {
  const bb = emptyBBox()
  for (const p of f.pads) {
    // Pad-Drehung relativ zum Footprint berücksichtigen (90°-Schritte genügen)
    const rel = ((p.rot - f.rot) % 180 + 180) % 180
    const sw = Math.abs(rel - 90) < 45 ? p.size.y : p.size.x, sh = Math.abs(rel - 90) < 45 ? p.size.x : p.size.y
    bb.minX = Math.min(bb.minX, p.local.x - sw / 2 - grow); bb.maxX = Math.max(bb.maxX, p.local.x + sw / 2 + grow)
    bb.minY = Math.min(bb.minY, p.local.y - sh / 2 - grow); bb.maxY = Math.max(bb.maxY, p.local.y + sh / 2 + grow)
  }
  return bb
}

const CHIP_H: [number, number][] = [[0.7, 0.3], [1.2, 0.35], [1.8, 0.45], [2.3, 0.55], [3.5, 0.6], [5.2, 0.6], [99, 0.65]]

export function classify(f: Footprint): PkgInfo {
  const pk = classifyRaw(f)
  // Höhe aus den Quelldaten hat Vorrang vor der Schätzung
  // USB: „H7.45" o. Ä. im EasyEDA-Namen ist ein Einbaumaß, nicht die Höhe der Buchse
  if (pk.kind === 'none' || pk.kind === 'header' || pk.kind === 'socket' || pk.kind === 'usb') return pk
  // EasyEDA nennt die Höhe oft nur im Namen des 3D-Modells („CAP-TH_D12.5-H20.0-P5.00"), nicht in dem der Bauform
  const hOf = (n: string) => +(n.toUpperCase().match(/[-_ ]H(\d+(?:\.\d+)?)(?:$|[-_ ])/)?.[1] ?? 0)
  const nameH = hOf(f.lib) || hOf(f.props['3D Model Title'] ?? '')
  const h = f.height && f.height > 0.2 ? f.height : nameH
  if (h > 0.2 && h < 60) pk.h = Math.round(h * 100) / 100
  return pk
}

function classifyRaw(f: Footprint): PkgInfo {
  const name = (f.lib.split(':').pop() ?? '').toUpperCase()
  const lib = (f.lib.split(':')[0] ?? '').toUpperCase()
  const full = (lib + ':' + name)
  const refPrefix = (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
  const pads = f.pads.filter(p => p.type !== 'np_thru')
  const smd = pads.filter(p => p.type === 'smd')
  const thru = pads.filter(p => p.type === 'thru')
  const fab = layerBBox(f, '.Fab')
  const crt = layerBBox(f, '.CrtYd')
  const pbb = padsBBox(f)
  // Körperumriss: Fab-Lage (KiCad) bzw. 3D-Körper (Altium) > Mechanik-Lage > Bestückungsdruck > Courtyard > Pads
  const mech = layerBBox(f, '.Mech'), silk = layerBBox(f, '.SilkS')
  const hasFab = bbOK(fab)
  let body: BB = hasFab ? fab : bbOK(mech) ? mech : bbOK(silk) ? silk
    : bbOK(crt) ? { minX: crt.minX + 0.25, minY: crt.minY + 0.25, maxX: crt.maxX - 0.25, maxY: crt.maxY - 0.25 } : pbb
  if (!bbOK(body)) body = { minX: -0.5, minY: -0.5, maxX: 0.5, maxY: 0.5 }
  // Maße im Footprint-Namen (EasyEDA/LCSC-Stil: L22.0-W10.0, BD8.0). Bei EasyEDA enthält die Bauteilkontur auch die
  // Pin-1-Markierung und liegt dadurch schief – dort gelten die Namensmaße, mittig über den Pads.
  const easyName = lib === 'EASYEDA' && pads.length >= 2 && /(?:^|[-_ ])L\d+(?:\.\d+)?-W\d+(?:\.\d+)?/.test(name)
  let nameBody = false
  if (!hasFab || easyName) {
    const mL = name.match(/(?:^|[-_ ])L(\d+(?:\.\d+)?)-W(\d+(?:\.\d+)?)/), mBD = name.match(/BD(\d+(?:\.\d+)?)/)
    const cx = easyName && bbOK(pbb) ? (pbb.minX + pbb.maxX) / 2 : (body.minX + body.maxX) / 2
    const cy = easyName && bbOK(pbb) ? (pbb.minY + pbb.maxY) / 2 : (body.minY + body.maxY) / 2
    nameBody = easyName && !!(mL || mBD)
    if (mBD) { const r = +mBD[1] / 2; body = { minX: cx - r, maxX: cx + r, minY: cy - r, maxY: cy + r } }
    else if (mL) {
      const a = Math.max(+mL[1], +mL[2]), b = Math.min(+mL[1], +mL[2])
      const wide = (body.maxX - body.minX) >= (body.maxY - body.minY)
      const l = wide ? a : b, w = wide ? b : a
      body = { minX: cx - l / 2, maxX: cx + l / 2, minY: cy - w / 2, maxY: cy + w / 2 }
    }
  }
  const mk = (kind: PkgKind, h: number, theta: number, label: string, b: BB = body, extra: Partial<PkgInfo> = {}): PkgInfo => ({
    kind, cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2, l: b.maxX - b.minX, w: b.maxY - b.minY, h, theta: Math.round(theta), label, ...extra
  })
  const area = (b: BB = body) => Math.max(0.2, (b.maxX - b.minX) * (b.maxY - b.minY))
  const has = (re: RegExp) => re.test(full)

  if (!pads.length || has(/MOUNTINGHOLE|FIDUCIAL|TESTPOINT|LOGO|SOLDERJUMPER|NETTIE|\bTP_|(^|[:_ ])PADS?_\d|_PADS?(_|$)|SOLDERPAD|WIREPAD/) || /^(H|MH|FID|TP|JP|NT|LOGO|G)$/.test(refPrefix) && !thru.length && smd.length <= 3 && has(/HOLE|FID|TEST|JUMPER|LOGO/))
    return mk('none', 0, 0, 'ohne Körper')

  // --- eindeutige Bauformen über den Namen (vor der Pad-Heuristik, da z. B. Batteriehalter nur zwei Pads haben) ---
  const fullVal = full + ' ' + f.value.toUpperCase()
  const outline = bbOK(fab) ? fab : bbOK(crt) ? body : padsBBox(f, 0.5)
  const shortSide = (b: BB) => Math.min(b.maxX - b.minX, b.maxY - b.minY)
  if (/BATTERY|BATTERIE|CR\d{4}|COIN_?CELL|18650|LIR\d{4}/.test(fullVal) || refPrefix === 'BT') {
    const cyl18650 = /18650|21700|14500|AA\b|_AA_|AAA/.test(fullVal)
    return mk('battery', cyl18650 ? 20 : Math.max(3.2, Math.min(6, shortSide(outline) * 0.25)), 40, cyl18650 ? 'Akkuhalter' : 'Knopfzelle', outline)
  }
  if (/BUZZER|BEEPER|PIEZO|MAGNETIC_?TRANSDUCER|SPEAKER/.test(fullVal) || refPrefix === 'BZ' || refPrefix === 'LS')
    return mk('buzzer', shortSide(outline) >= 10 ? 9.5 : 4, 60, 'Summer', outline)
  if (/POTENTIOMETER|POT_|TRIM_?POT|TRIMMER|RV09|RV16|3362|3296/.test(full) || refPrefix === 'RV')
    return mk('pot', /TRIM|3362|3296|SMD|RV09/.test(full) && !/RV16|ALPS_RK/.test(full) ? 5 : 12, 60, 'Potentiometer', outline)
  if (/BARREL_?JACK|BARRELJACK|DC_?JACK|DCJ\d|JACK_DC|DC-?0[05]\d/.test(full)) return mk('jack', 11, 60, 'Hohlbuchse', outline)
  if (/RJ45|8P8C|MAGJACK|HR911/.test(full)) return mk('rj45', 13.5, 60, 'RJ45-Buchse', outline)
  if (/MICRO_?SD|MICROSD|SD_?CARD|TF_?CARD|TFCARD|SDCARD/.test(full)) return mk('sdcard', /MICRO|TF/.test(full) ? 1.9 : 3, 60, 'Speicherkarte', outline)
  if (/RELAY|RELAIS|SRD-|G5LE|HF\d{2}F/.test(fullVal) && thru.length >= 4) return mk('relay', /G6K|TQ2|HFD4|SIGNAL/.test(full) ? 5.5 : 15.5, 20, 'Relais', outline)
  if (smd.length >= 4 && smd.length <= 6 && !thru.length && /WS281[23]|SK6812|APA102|SK9822|LED_?(RGB|SK|WS)|5050|PLCC-?[46]/.test(fullVal) && shortSide(outline) >= 3.2)
    return mk('led5050', 1.6, 60, 'RGB-LED', outline)

  // --- zweipolige Chip-Bauteile ---
  if (smd.length === 2 && !thru.length) {
    // Körper aus Pads ableiten, wenn keine Fab-Kontur da ist
    let b = body
    if (!bbOK(fab)) {
      const horizontal = Math.abs(smd[0].local.x - smd[1].local.x) >= Math.abs(smd[0].local.y - smd[1].local.y)
      const shrink = 0.18
      b = horizontal ? { minX: pbb.minX + shrink, maxX: pbb.maxX - shrink, minY: pbb.minY + 0.05, maxY: pbb.maxY - 0.05 }
        : { minX: pbb.minX + 0.05, maxX: pbb.maxX - 0.05, minY: pbb.minY + shrink, maxY: pbb.maxY - shrink }
    }
    const long = Math.max(b.maxX - b.minX, b.maxY - b.minY)
    const hChip = CHIP_H.find(e => long <= e[0])![1]
    const th = 150 / Math.sqrt(area(b))
    if (has(/CP_ELEC|ELEC|_CAN|CAP_ALU/)) return mk('elecSMD', Math.max(4, Math.min(12, long * 0.95)), 20, 'Elko SMD', b)
    if (has(/TANTAL|CP_EIA|:CP_|CASE-[A-EV]_\d{4}/)) return mk('tantal', Math.max(1.2, long * 0.45), th, 'Tantal', b)
    if (has(/\bLED|LED_/) || refPrefix === 'LED') return mk('chipLED', Math.max(0.5, hChip), th * 1.5, 'LED', b)
    if (has(/SOD|SMA|SMB|SMC|DIODE|:D_|MELF|DO-2/) || refPrefix === 'D') return mk('diode', Math.max(0.9, long * 0.42), th, 'Diode', b)
    if (has(/CRYSTAL|XTAL|RESONATOR/) || refPrefix === 'Y' || refPrefix === 'X') return mk('crystalSMD', Math.max(0.8, long * 0.25), 80, 'Quarz', b)
    if (has(/INDUCTOR|:L_|FERRITE/) || refPrefix === 'L' || refPrefix === 'FB') return mk('chipL', long > 3.5 ? Math.max(1.5, long * 0.5) : hChip + 0.2, th, 'Induktivität', b)
    if (has(/FUSE/) || refPrefix === 'F') return mk('chipF', hChip, th, 'Sicherung', b)
    if (has(/SW_|BUTTON|SWITCH/) || refPrefix === 'SW') return mk('switch', 1.6, 80, 'Taster', b)
    if (has(/CAPACITOR|:C_/) || refPrefix === 'C') return mk('chipC', long <= 1.2 ? hChip : Math.min(1.6, long * 0.45), th, 'Kondensator', b)
    return mk('chipR', hChip, th, 'Widerstand', b)
  }

  // --- Module, Steckverbinder, Spezialfälle über den Namen ---
  const fullV = full + ' ' + f.value.toUpperCase()
  if (/ESP32|ESP-|ESP8266|WROOM|WROVER|RF_MODULE|WIFIM|WIFI_?MOD|NRF5|RAK\d|MODULE|PICO_W|RP2040_ZERO|SUPERMINI|DEVKIT|ARDUINO|NANO|D1_MINI/.test(fullV) && pads.length > 8) return mk('module', thru.length ? 6 : 3.1, 15, 'Modul')
  if (thru.length === 2 && smd.length === 0) {
    if (has(/\bLED|LED[-_]/) || refPrefix === 'LED') { const d = Math.max(3, Math.min(10, Math.min(body.maxX - body.minX, body.maxY - body.minY))); return mk('ledTHT', d * 1.75, 150, 'LED', body) }
    if (has(/FUSE/) || refPrefix === 'F') return mk('fuseTHT', Math.max(6, Math.min(body.maxX - body.minX, body.maxY - body.minY) * 0.75), 40, 'Sicherung', body)
  }
  if (has(/TO-?92/) && thru.length === 3) return mk('to92', 7.5, 200, 'TO-92', body)
  if (has(/PWRM|IRM-|HLK-|AC-?DC|DC-?DC|TRANSFORMER|RELAY|RELAIS/) && thru.length >= 3) { const s = Math.min(body.maxX - body.minX, body.maxY - body.minY); return mk('tht', Math.max(8, Math.min(25, s * 0.6)), 12, 'Netzteilmodul', body) }
  if (has(/USB/) && (refPrefix === 'J' || refPrefix === 'USB' || refPrefix === 'P' || has(/CONN|RECEPTACLE|USB_/))) return mk('usb', has(/USB_A/) ? 6.5 : has(/MICRO/) ? 2.6 : 3.2, 60, 'USB-Buchse', bbOK(fab) ? fab : pbb)
  if (has(/XT[369]0|AMASS/) && pads.length <= 4) { const horiz = has(/PW|HORIZONTAL|RIGHT|ANGLE/); return mk('xt', horiz ? 8.2 : 16, 30, has(/XT30/) ? 'XT30' : has(/XT90/) ? 'XT90' : 'XT60') }
  if (has(/TERMINALBLOCK|TERMINAL_BLOCK|SCREW|PHOENIX|KF301|KF128/)) return mk('terminal', 10, 40, 'Schraubklemme')
  if (has(/PINSOCKET|SOCKET_STRIP|FEMALE/)) return mk('socket', 8.5, 60, 'Buchsenleiste', bbOK(fab) ? fab : padsBBox(f, 0.4))
  if (has(/PINHEADER|PIN_HEADER|HEADER|IDC/) || (thru.length >= 2 && thru.length === pads.length && isGrid(thru, 2.54) && /^(J|P|CN|JP|X)$/.test(refPrefix)))
    return mk('header', 8.5, 60, 'Stiftleiste', padsBBox(f, 0.4), { pitch: guessPitch(thru.length ? thru : smd) })
  if (has(/TO-220|TO220|TO-247/)) return mk('to220', has(/HORIZONTAL/) ? 4.6 : 19, 3, 'TO-220', body)
  if (has(/TO-252|TO-263|DPAK|D2PAK|TO252|TO263/)) return mk('dpak', has(/263|D2PAK/) ? 4.5 : 2.3, 3, 'DPAK')
  if ((has(/CP_RADIAL|CP_AXIAL|:CP_|ELKO|CAP[ _-]?AL|ALU|ELECTROLYTIC/) || refPrefix === 'C' && /\d\s*[uµ]F/i.test(f.value) && parseFloat(f.value) >= 4.7) && thru.length === 2) return mk('elecTHT', Math.max(7, (body.maxX - body.minX) * 1.6), 25, 'Elko')
  if (has(/CRYSTAL|HC-?49|XTAL|OSCILLATOR/) || refPrefix === 'Y') return thru.length ? mk('crystalTHT', 3.5, 80, 'Quarz') : mk('crystalSMD', 0.9, 80, 'Quarz')
  if (has(/SW_|BUTTON|SWITCH|TACT/) || refPrefix === 'SW' || refPrefix === 'S') return mk('switch', 3.5, 80, 'Taster')
  if (has(/CONN|JST|MOLEX|HIROSE|JACK|BARREL|RJ45|HDMI|SD_|SIM_|FPC|FFC|XT30|XT60/) || /^(J|P|CN|CON|X)$/.test(refPrefix)) return mk('connector', thru.length ? 7 : 3, 60, 'Steckverbinder', bbOK(fab) ? fab : padsBBox(f, 0.6))
  if (has(/BGA|WLCSP|CSP/)) return mk('bga', 1.1, 80 / Math.sqrt(area()), 'BGA')

  // --- bedrahtet ---
  if (thru.length && thru.length >= smd.length) {
    if (thru.length === 2) {
      if (has(/AXIAL|DO-35|DO-41|R_AXIAL|D_DO|L_AXIAL/) || refPrefix === 'R' || refPrefix === 'D') return mk('axial', 2.6, 80, refPrefix === 'D' ? 'Diode axial' : 'Widerstand axial')
      return mk('radial', 6, 60, 'Bauteil radial')
    }
    if (has(/DIP|PDIP/)) return mk('tht', 3.6, 60, 'DIP')
    return mk('tht', 6, 50, 'THT-Bauteil')
  }

  // --- SMD-ICs: Pads außen (Gull-Wing) oder unter dem Körper (QFN/DFN) ---
  if (smd.length >= 3) {
    const outside = smd.filter(p => p.local.x < body.minX - 0.05 || p.local.x > body.maxX + 0.05 || p.local.y < body.minY - 0.05 || p.local.y > body.maxY + 0.05).length
    let b = body
    const known = bbOK(fab) || nameBody
    const leaded = known ? outside >= smd.length * 0.5 : !has(/QFN|DFN|LGA|SON|MLF|LLC|VSON|WSON|UDFN|LFCSP/)
    if (!known && leaded) {
      // Körper zwischen den Pad-Reihen schätzen
      const xs = smd.map(p => p.local.x), ys = smd.map(p => p.local.y)
      const spanX = Math.max(...xs) - Math.min(...xs), spanY = Math.max(...ys) - Math.min(...ys)
      const padLen = Math.max(...smd.map(p => Math.max(p.size.x, p.size.y)))
      const fourSided = hasFourSides(smd)
      const inX = fourSided || spanX >= spanY ? padLen * 0.85 : 0
      const inY = fourSided || spanY > spanX ? padLen * 0.85 : 0
      b = { minX: pbb.minX + inX, maxX: pbb.maxX - inX, minY: pbb.minY + inY, maxY: pbb.maxY - inY }
      if (!bbOK(b)) b = pbb
    }
    const a = area(b)
    if (leaded) {
      const h = has(/SOT-?23|SC-?70|SOT-?3[26]3|SOT-?5[26]3/) ? 1.0 : has(/TSSOP|MSOP|VSSOP|TSOP/) ? 1.0 : has(/SOT-?223/) ? 1.6 : has(/SOT-?89/) ? 1.5 : has(/QFP/) ? 1.4 : a < 6 ? 1.0 : 1.5
      const th = has(/SOT-?223|SOT-?89|POWER|EP|HSOP/) ? 30 : 250 / Math.sqrt(a)
      return mk('gullwing', h, th, name.match(/(SOT-?\d+|SOIC|TSSOP|MSOP|SSOP|[LT]?QFP|SOP|SO)-?\d*/)?.[0] ?? 'SMD-IC', b)
    }
    return mk('qfn', has(/LGA/) ? 1.0 : 0.85, 60 / Math.sqrt(a), name.match(/([UVW]?[QD]FN|LGA|SON)-?\d*/)?.[0] ?? 'QFN', b)
  }
  return mk('generic', 1.2, 150 / Math.sqrt(area()), 'Bauteil')
}

function guessPitch(pads: { local: { x: number; y: number } }[]): number {
  let best = Infinity
  for (let i = 0; i < pads.length; i++) for (let j = i + 1; j < pads.length; j++) {
    const d = Math.hypot(pads[i].local.x - pads[j].local.x, pads[i].local.y - pads[j].local.y)
    if (d > 0.3 && d < best) best = d
  }
  return Number.isFinite(best) ? best : 2.54
}
function isGrid(pads: { local: { x: number; y: number } }[], pitch: number): boolean {
  const p = guessPitch(pads)
  return Math.abs(p - pitch) < 0.1 || Math.abs(p - 2.0) < 0.05 || Math.abs(p - 1.27) < 0.05
}
function hasFourSides(pads: { local: { x: number; y: number } }[]): boolean {
  const xs = pads.map(p => p.local.x), ys = pads.map(p => p.local.y)
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
  const e = 0.2
  const l = pads.filter(p => p.local.x < minX + e).length, r = pads.filter(p => p.local.x > maxX - e).length
  const t = pads.filter(p => p.local.y < minY + e).length, b = pads.filter(p => p.local.y > maxY - e).length
  return l >= 2 && r >= 2 && t >= 2 && b >= 2
}
