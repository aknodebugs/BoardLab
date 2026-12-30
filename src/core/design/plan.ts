// Architektur: aus den Anforderungen die Liste der Bausteine, die GPIO-Belegung und begründete Entscheidungen.
// Reine Regeln, keine Koordinaten: Bausteine verbinden sich über Netznamen (insertBlock), Steckverbinder und die
// erweiterte ESP32-Beschaltung entstehen hier als neue CircuitBlock-Objekte – BLOCKS selbst bleibt unverändert.
// Die Zahlen in den Texten kommen aus denselben Grenzen wie die Prüfung (LIMITS), damit Text und Schaltung zusammenpassen.
import { ledsFor, STRIP_MAX } from './pixels'
import { BLOCKS, type BlockNet, type CircuitBlock } from '../schematic/blocks'
import { checkRequirements, LIMITS, LOAD_SWITCH, wishesLfp, type Requirements } from './requirements'
import { planIo, type IoCtx } from './io'
import { COOL_CM2, DT_MAX, F_PWM, flybackDiode, loadCapBlock, loadCapFor, pfetRth, GATE_DRIVER, highSideDesign, highsideBlock, loadKind, lowsideBlock, lowsideFet, NFETS, PFET, PFET60, RDS_HOT, terminalFor, TERMINAL_SHARE, TERMINALS } from './loads'
import { CONTACT_VMAX, RELAY_GAP, relayBlock, relayDesign } from './relay'
import { motorBigBlock, T_JUNCTION, VNH5019 } from './bridge'
import { currentSenseBlock, rfidBlock, senseFor, SENSE_MAX_A } from './sense'
import { BUCK_HV, BUCK_VMAX, buckHvBlock, revpolBlock, revpolDesign, type RevDesign } from './entry'
import { escPlugBlock, escPullBlock } from './esc'
import { dcdcOf, icLoss } from '../thermal/losses'
import { batFetFor, BAT_FETS, BAT_MAX_A, batFuseFor, batteryFuseBlock, batteryGuardBlock, batteryPlugBlock, batteryWatchBlock, bme280Block, brushedBlock, buckBoostBlock, BUCKBOOST_A, CHARGE_A, CHARGE_AH, CHARGE_H, chargeHours, chargerBlock, DRV8871, driverTemp, GUARD_A, imuBlock, JST_PH_MAX, ledStripBlock, UVLO, motorDriver, motorRunAmps, motorHvBlock, uvloOn, oledBlock, PIXEL_MA, qwiicBlock, sdBlock } from './modules'
import { usbSerial33 } from './usbSerial'
import { supplyTree, type SupplyTree } from './supply'
import { ipc2221Width } from '../checks'
import { groupChoices, signalGroups, unitProblems, type PinUse } from './pinUnits'
import { availableControllers, controllerById, type Controller, type PinCap } from './controllers'
import { buttonWords } from './labels'
import { FLY_OVER } from './powerStage'
import { busProtectBlock, buttonBlock, inputBlock, inputFeedBlock, pickDivider, pickFuse, pickPtc, pickTvs, preampBlock, preampGain, protectBlock, ptcMargin, ptcMax, pwrledBlock, signalBlock, signalSensitivity, smaBlock, surgeVolts, tvsBlock, vsenseBlock } from './extras'

export interface PlannedBlock { block: CircuitBlock; rename: Record<string, string>; why: string }
export interface Decision { topic: string; choice: string; why: string; alternatives: string[]; risks: string[] }
export interface DesignPlan {
  req: Requirements
  blocks: PlannedBlock[]
  gpio: { signal: string; pin: string; why: string; /** nötige Fähigkeit (pwm, cnt, tx …) */ need?: string; /** erlaubte Pins (frei am Controller und mit der nötigen Fähigkeit) */ allowed?: string[] }[]   // Pinbelegung des Controllers
  decisions: Decision[]
  board: { w: number; h: number; layers: 2 | 4 }          // Startgröße (Schätzung aus Bauteilfläche)
  netCurrents: Record<string, number>                     // A je Netz (Versorgung, Lasten) → Leiterbahnbreite
  warnings: string[]
  /** Probleme, die eine Entscheidung des Nutzers brauchen (Teilmenge von warnings): Ist die Liste nicht leer, darf der
   *  Ablauf den Plan nicht als fertig behandeln, sondern legt diese Punkte dem Nutzer vor. */
  blocking: string[]
  /** Versorgungsbaum: woher jede Spannung kommt (Quelle → Schutz → Regler → Schienen → Verbraucher) */
  supply: SupplyTree
}

/** Sichere GPIOs des ESP32-S3 in Vergabereihenfolge: ohne Strapping-Pins (IO0/3/45/46), ohne USB (IO19/20), ohne IO35–37 (Octal-PSRAM).
 *  Die Liste steht – wie die aller Controller – im Katalog (controllers.ts). */
export const SAFE_GPIO = controllerById('esp32s3')!.spec!.free.map(p => p.pin)
const blk = (id: string): CircuitBlock => { const b = BLOCKS.find(x => x.id === id); if (!b) throw new Error('Baustein fehlt: ' + id); return b }
const de = (v: number, d = 1) => (Math.round(v * 10 ** d) / 10 ** d).toString().replace('.', ',')
const POWER_NET = /^(GND|\+3V3|\+5V|VIN|VBUS|VBAT|VSYS_BAT|VMOT)$/
/** Ab dieser Breite (mm) gilt ein Netz nicht mehr als Leiterbahn verlegbar – es braucht eine Kupferfläche. */
const WIDE_TRACK = 6
/** Dauerstrom (A), den die 5-V-Klemme für LED-Streifen aus USB-C liefert (3 A, mit Reserve für die Schaltung). Am Netzteil über 5 V gilt der große Schaltregler (3,5 A). */
const PIXEL_A = 2
/** Am 5-V-Netzteil geht der Strom ohne Regler durch die Platine: Grenze ist dann die Klemme MKDS 1,5 (13,5 A) mit Reserve */
const PIXEL_DIRECT_A = 10
/** Strom (A) an der Lastklemme der Strommessung, wenn der Wunsch keinen nennt */
const SENSE_FREE_A = 5
const LOAD_UNFUSED = 'Die Last hängt ungesichert am Eingang – bei externen Geräten eine Sicherung vorsehen.'

// ---------- generierte Bausteine ----------
/** Aufschrift eines Steckverbinders: Die Prüfungen lesen daran, ob er speist oder versorgt wird */
const named = (value: string, b: CircuitBlock): CircuitBlock => ({ ...b, parts: b.parts.map(p => ({ ...p, value })) })
/** Pull-up für die gemeinsame Open-Drain-Fehlermeldung der DRV8833 (ein interner Pull-up am Controller fehlt während des Starts) */
function faultPullBlock(): CircuitBlock {
  return {
    id: 'mot_pull', title: 'Pull-up der Motor-Fehlermeldung', descr: '10 kΩ von MOT_FAULT nach 3,3 V.',
    parts: [{ key: 'R', symbol: 'Device:R', value: '10k', footprint: 'Resistor_SMD:R_0603_1608Metric', lcsc: 'C25804', at: [0, 0], board: [0, 0, 0] }],
    nets: [{ name: '+3V3', kind: 'power', pins: ['R.1'] }, { name: 'MOT_FAULT', kind: 'port', pins: ['R.2'] }],
    notes: ['nFAULT des DRV8833 ist Open-Drain: Ohne Pull-up schwebt die Leitung.']
  }
}

/**
 * Steckverbinder als Baustein: Klemme (5,08 mm, für Versorgung und Lasten) oder Stiftleiste (2,54 mm, Signale).
 * Pins über die Nummer – die Symbole heißen „Pin_1" …, die Footprint-Pads „1" …. Versorgungsnamen werden Versorgungssymbole,
 * der Rest Beschriftungen; beides verbindet über den Namen mit dem Rest des Schaltplans.
 */
export function connectorBlock(id: string, title: string, kind: 'terminal' | 'header', nets: string[], notes: string[] = [], amps = 0): CircuitBlock {
  const n = nets.length
  if (n < 1 || n > 9) throw new Error(`Steckverbinder mit ${n} Polen wird nicht unterstützt.`)
  const terminal = kind === 'terminal'
  const symbol = terminal ? `Connector:Screw_Terminal_01x0${n}` : `Connector_Generic:Conn_01x0${n}`
  // Klemme nach Strom je Pol: MKDS 1,5 bis 13,5 A, darüber MKDS 3 (bis 24 A) – gleiche Lochbilder im Raster 5,08 mm
  const term = terminalFor(amps)
  const footprint = terminal ? `TerminalBlock_Phoenix:TerminalBlock_Phoenix_${term.series}-${n}-5.08_1x0${n}_P5.08mm_Horizontal` : `Connector_PinHeader_2.54mm:PinHeader_1x0${n}_P2.54mm_Vertical`
  // derselbe Netzname an mehreren Polen (doppelt geführte Zuleitung): ein Netz mit allen Pins
  const byName = new Map<string, string[]>()
  nets.forEach((name, i) => byName.set(name, [...(byName.get(name) ?? []), `J.${i + 1}`]))
  return {
    id, title,
    descr: terminal ? `Schraubklemme ${n}-polig (${term.name}, bis ${de(term.amps)} A je Pol), Raster 5,08 mm: ${nets.join(', ')}` : `Stiftleiste ${n}-polig, Raster 2,54 mm: ${nets.join(', ')}`,
    parts: [{ key: 'J', symbol, value: nets.join('/').slice(0, 40), footprint, ...(terminal ? { mpn: [`${term.name}/ ${n}-5,08`, 'Phoenix Contact'] as [string, string] } : {}), at: [0, 0], board: [0, 0, 0] }],
    nets: [...byName].map(([name, pins]): BlockNet => ({ name, kind: POWER_NET.test(name) ? 'power' : 'port', pins })),
    notes
  }
}

/**
 * Controller-Baustein mit zusätzlichen Anschlussnetzen für die vergebenen Pins (Pinname aus dem KiCad-Symbol, z. B. „IO4").
 * drop: Netze des Bausteins, die in diesem Entwurf nicht gebraucht werden – ihre Pins bleiben offen (z. B. VBUS des Pico).
 */
function mcuWithPorts(ctl: Controller, gpio: { signal: string; pin: string }[], drop: string[] = []): CircuitBlock {
  const b = blk(ctl.block!), spec = ctl.spec!
  // Unbenutzte Pins bewusst offen markieren: Dann meldet die Netzliste nur noch echte Lücken, und der Nutzer kann
  // einen Pin später einfach wieder freigeben. Fest belegte Pins (Startart, USB, Programmieren) beschaltet der Baustein selbst.
  const used = new Set(gpio.map(g => g.pin))
  const gone = b.nets.filter(n => drop.includes(n.name))
  const own = new Set(b.nc ?? [])
  return {
    ...b,
    nets: [...b.nets.filter(n => !drop.includes(n.name)), ...gpio.map((g): BlockNet => ({ name: g.signal, kind: 'port', pins: ['U.' + g.pin], descr: g.pin }))],
    nc: [...(b.nc ?? []), ...spec.free.filter(p => !used.has(p.pin)).map(p => 'U.' + p.pin), ...spec.open.map(p => 'U.' + p).filter(p => !own.has(p)), ...gone.flatMap(n => n.pins)]
  }
}

/** Speisung eines Steckmoduls (Pico) an VSYS über eine Schottky-Diode – USB am Modul und die Platine dürfen so gleichzeitig speisen. */
function vsysFeed(): CircuitBlock {
  return {
    id: 'vsys_feed', title: 'Modulspeisung über Schottky-Diode (SS14)', descr: 'Schottky-Diode von der Versorgung der Platine nach VSYS des Steckmoduls; sie verhindert, dass die USB-Buchse des Moduls in die Platine zurückspeist.',
    parts: [{ key: 'D', symbol: 'Diode:SS14', value: 'SS14', footprint: 'Diode_SMD:D_SMA', lcsc: 'C2480', at: [0, 0], board: [0, 0, 0] }],
    nets: [
      { name: 'VFEED', kind: 'power', pins: ['D.A'], descr: 'Versorgung der Platine' },
      { name: 'VSYS', kind: 'port', pins: ['D.K'], descr: 'zum Modul, 1,8–5,5 V' }
    ],
    notes: ['An der Diode fallen rund 0,4 V ab; das Modul arbeitet an VSYS von 1,8 bis 5,5 V.', 'Vorgesehen im Datenblatt des Raspberry Pi Pico (Kapitel „Powering Pico“) für eine zweite Quelle neben USB.']
  }
}

/** DRV8833 mit nur einem Motor: Kanal B fest aus (Eingänge an Masse = Leerlauf), Ausgänge bewusst offen. */
function motorSingle(): CircuitBlock {
  const b = blk('motor')
  const nets = b.nets.filter(n => !['BIN1', 'BIN2', 'BOUT1', 'BOUT2'].includes(n.name)).map(n => n.name === 'GND' ? { ...n, pins: [...n.pins, 'U.BIN1', 'U.BIN2'] } : n)
  return { ...b, id: 'motor_1', title: b.title.replace('2 × 1,5 A', '1 × 1,5 A'), nets, nc: [...(b.nc ?? []), 'U.BOUT1', 'U.BOUT2'] }
}

/** 3,3 V aus einer Li-Ion-Zelle: AP2112K-3.3 (600 mA, rund 0,25 V Abfall) mit 10 µF an Ein- und Ausgang, EN fest an. */
function ldoLowDrop(): CircuitBlock {
  return {
    id: 'ldo3v3_lp', title: '3,3 V LDO mit kleinem Abfall (AP2112K, 600 mA)', descr: 'Längsregler für Akkubetrieb: volle 3,3 V ab etwa 3,55 V Eingang, darunter folgt der Ausgang dem Eingang.',
    parts: [
      // C51118 = AP2112K-3.3TRG1 (Diodes, SOT-25 = SOT-23-5, Pinfolge wie das Symbol): Extended-Teil, nicht im JLC-Sortiment
      { key: 'U', symbol: 'Regulator_Linear:AP2112K-3.3', value: 'AP2112K-3.3', footprint: 'Package_TO_SOT_SMD:SOT-23-5', lcsc: 'C51118', at: [0, 0], board: [0, 0, 0] },
      { key: 'C1', symbol: 'Device:C', value: '10µF', footprint: 'Capacitor_SMD:C_0805_2012Metric', lcsc: 'C15850', at: [-8, 2], board: [-3.8, 0, 90] },
      { key: 'C2', symbol: 'Device:C', value: '10µF', footprint: 'Capacitor_SMD:C_0805_2012Metric', lcsc: 'C15850', at: [8, 2], board: [3.8, 0, 90] }
    ],
    nets: [
      { name: 'VIN', kind: 'power', pins: ['U.VIN', 'U.EN', 'C1.1'], descr: 'Eingang 2,5–6 V' },
      { name: '+3V3', kind: 'power', pins: ['U.VOUT', 'C2.1'], descr: 'Ausgang 3,3 V, 600 mA' },
      { name: 'GND', kind: 'power', pins: ['U.GND', 'C1.2', 'C2.2'] }
    ],
    nc: ['U.NC'],
    notes: ['Beide Kondensatoren dicht an die Pins; Ruhestrom rund 55 µA.', 'EN liegt fest an VIN – zum Abschalten eigenen GPIO an EN legen.']
  }
}

// ---------- Fläche ----------

/** Belegte Fläche je Footprint (Gehäuse samt Pads, ungefähr Courtyard) in mm – für die Startgröße genügt das.
 *  TO-252 zählt mit seiner Kühlfläche: 16 × 16 mm ergeben mit dem Faktor 2,5 der Flächenschätzung rund 1 Zoll² Kupfer je MOSFET. */
const FP_SIZE: [RegExp, number, number][] = [
  [/ESP32-S3-WROOM-1/, 19, 26.5], [/ESP32-WROOM-32E/, 19, 26.5], [/ESP32-C3-WROOM-02/, 19, 21], [/ESP32-C6-MINI-1/, 15, 18.5], [/QFN-56/, 11, 11], [/LQFP-48/, 11, 11], [/ESP-12E/, 17, 25], [/RaspberryPi_Pico/, 23, 53],
  [/TQFP-32/, 10, 10], [/PinHeader_2x03/, 6, 8.5], [/USB_C_Receptacle/, 9.5, 8], [/SOT-223/, 8.4, 7.4], [/SOIC-16/, 7.4, 10.4], [/SOIC-8/, 7.4, 5.4],
  [/HTSSOP-16/, 7, 5.6], [/L_Cenker_CKCS5040/, 5.5, 4.5], [/D_SMA/, 6.5, 3.2], [/D_SOD-123/, 4.4, 2.2], [/SW_SPST_B3U/, 4, 3.4],
  [/Crystal_SMD_3225/, 4, 3.3], [/TO-252/, 16, 16], [/TSOT-23|SOT-23/, 3.6, 3.4], [/_1206_/, 4.6, 2.3], [/_0805_/, 3.4, 1.9], [/_0603_/, 3, 1.5], [/_0402_/, 1.9, 1]
]
export function fpArea(fp: string): number {
  const t = /MKDS-(1,5|3)-(\d)-5\.08/.exec(fp)
  if (t) return (5.08 * +t[2] + 0.6) * (t[1] === '3' ? 12 : 10)
  const h = /PinHeader_1x0(\d)_P2\.54mm/.exec(fp)
  if (h) return (2.54 * +h[1] + 0.5) * 3
  const s = FP_SIZE.find(([re]) => re.test(fp))
  return s ? s[1] * s[2] : 16
}

/** Platinenfläche je Bauteilfläche (Richtwert aus 31 gebauten Entwürfen: Mit 2,5 fielen sie im Mittel ein Fünftel kleiner aus als angekündigt) */
const AREA_X = 2
/** Breite der Klemmenreihe (mm, Richtwert): je Ausgang Klemme und Rand, dazu Einspeisung mit Schutzdiode und die Löcher in den Ecken. Erst ab FLY_OVER Ausgängen maßgebend, sonst 0 */
function rowWidth(blocks: DesignPlan['blocks']): number {
  const ch = blocks.filter(b => /^(lowside|highside)$/.test(b.block.id)); if (ch.length < FLY_OVER) return 0
  const term = blocks.flatMap(b => b.block.parts).flatMap(p => { const m = /MKDS-(?:1,5|3)-(\d)-5\.08/.exec(p.footprint); return m ? [5.08 * +m[1] + 1] : [] }), w = Math.max(11.2, ...term)
  return ch.reduce((s, b) => s + w + 1 + (b.block.id === 'highside' && b.block.parts.some(p => /^D/.test(p.key)) ? 3.8 : 0), 0) + w + 14 + 18
}
/** Nach dem Bau: Weicht die Platine deutlich (über 15 % und 10 mm) von der angekündigten Größe ab, wird es gesagt */
export function sizeNote(plan: DesignPlan, w: number, h: number): string | undefined {
  const { w: pw, h: ph } = plan.board; if (plan.req.board.w && plan.req.board.h) return undefined
  const far = (a: number, b: number) => Math.abs(a - b) > Math.max(10, 0.15 * b), n = plan.blocks.filter(b => /^(lowside|highside|relay)$/.test(b.block.id)).length
  // hochkant statt quer ist keine Abweichung
  if (!(far(w, pw) || far(h, ph)) || !(far(h, pw) || far(w, ph))) return undefined
  const more = w * h > pw * ph
  return `Angekündigt waren etwa ${de(pw)} × ${de(ph)} mm (Schätzung), gebaut sind ${de(w)} × ${de(h)} mm – dem Nutzer nennen${more ? `${n > 3 ? `: Die Reihe der ${n} Ausgangsklemmen bestimmt die Breite` : ''}; muss sie kleiner sein, ein Maß vorgeben` : ''}.`
}

// ---------- Plan ----------

/** Verlust eines Längsreglers in W. */
const ldoLoss = (vin: number, i: number) => Math.max(0, vin - 3.3) * i
/**
 * Höchster 3,3-V-Strom (A), für den der AMS1117 genommen wird. Gerechnet wird mit dem Spitzenstrom, denn beim Übertragen fließt er lange: Sperrschicht bei
 * 40 °C Umgebung höchstens 105 °C (20 K unter 125 °C), 90 K/W im SOT-223 (AMS), 25 K Nachbarwärme und 36 % Unsicherheit (Richtwerte wie bei den Lastschaltern).
 */
const ldoMaxA = (vin: number): number => (125 - 20 - 40 - 25) / 1.36 / 90 / Math.max(0.1, vin - 3.3)
/**
 * Sperrschicht des AP63200/AP63205 (°C) bei Dauerstrom: Verlust des Bausteins laut Datenblatt (losses.ts) mal 100 K/W. So viel ergibt die
 * Wärmerechnung für die hier gebauten zweilagigen Platinen um 50 × 35 mm; das Datenblatt nennt 89 K/W auf seiner Prüfplatine.
 */
export const buckTemp = (vIn: number, vOut: number, amps: number, ambient = 40): number => Math.round(ambient + 100 * (icLoss(dcdcOf('AP63205')!, vIn, vOut, amps) ?? 0))
/** Ab hier (°C, 20 K unter der Grenze 125 °C) warnt der Plan */
export const BUCK_WARM = 105
/** 3,3-V-Schaltregler hinter USB oder 5 V: Bis 5,5 V genügt am Eingang der kleine Kondensator 10 µF/25 V (0805) */
const buckFrom5 = (): CircuitBlock => { const b = blk('buck3v3'); return { ...b, parts: b.parts.map(p => p.key === 'C1' ? { ...p, value: '10µF/25V', footprint: 'Capacitor_SMD:C_0805_2012Metric', lcsc: 'C15850' } : p), notes: b.notes.map(n => n.replace(/ Eingangskondensator mit Spannungsreserve.*$/, '')) } }

type InputRating = { role: string; part: string; vmax: number }
/**
 * Höchste Eingangsspannung (V) der Bauteile, die mit einem Anschluss am Versorgungseingang hängen können, nach Bauteilwert. Der Lastschalter
 * sieht ausgeschaltet über die Last die Eingangsspannung am Drain, die Freilaufdiode sperrt eingeschaltet die volle Spannung samt Spitzen.
 * Gate-Treiber fehlen hier: Sie hängen hinter Vorwiderstand und Z-Diode. Der Verpolschutz wird in entry.ts eigens gerechnet.
 */
const PART_RATING: [RegExp, string, string, number][] = [
  [/^AP6320[03]/, 'Schaltregler', 'AP63200', LIMITS.buck3v3[1]], [/^AP63205/, 'Schaltregler', 'AP63205', LIMITS.buck5v[1]], [/^TPS54360/, 'Schaltregler', 'TPS54360B', BUCK_HV.vMax],
  [/^AMS1117/, 'Längsregler', 'AMS1117', LIMITS.ams1117Max], [/^MCP73831/, 'Laderegler', 'MCP73831', LIMITS.mcp73831Max], [/^DRV8833/, 'Motortreiber', 'DRV8833', LIMITS.drv8833[1]],
  ...Object.values(NFETS).map((f): [RegExp, string, string, number] => [new RegExp('^' + f.type), 'Lastschalter', f.type, f.vds]),
  ...[PFET, PFET60].map((f): [RegExp, string, string, number] => [new RegExp('^' + f.type), 'High-Side-Schalter', f.type, f.vds]),
  [/^SS[135]4$/, 'Freilaufdiode', '', 40], [/^SS[135]6$/, 'Freilaufdiode', '', 60]
]
function inputRatings(b: CircuitBlock): InputRating[] {
  if (/^revpol/.test(b.id)) return []
  return b.parts.flatMap(p => { const r = PART_RATING.find(([re]) => re.test(p.value)); return r ? [{ role: r[1], part: r[2] || p.value, vmax: r[3] }] : [] })
}
/** Übliche Spannungsklassen von MOSFETs und Reglern (V) – für die Empfehlung „mindestens … V". */
const VOLT_CLASS = [12, 20, 30, 40, 60, 100]
/** Aufzählung „a, b und c". */
const listDe = (a: string[]) => a.length > 1 ? a.slice(0, -1).join(', ') + ' und ' + a[a.length - 1] : a[0]
/** Bauteile an IN, deren Grenze unter der Klemmspannung vc liegt – gleiche Rolle und Grenze zusammengefasst, in Bausteinfolge. */
function overClamp(vc: number, IN: string, blocks: PlannedBlock[]): { role: string; parts: string[]; vmax: number }[] {
  const over = new Map<string, { role: string; parts: string[]; vmax: number }>()
  for (const b of blocks) {
    const rs = inputRatings(b.block)
    if (!rs.length || !(b.block.id === 'lowside' || b.block.nets.some(n => (b.rename[n.name] ?? n.name) === IN))) continue
    for (const r of rs) {
      if (r.vmax >= vc) continue
      const key = r.role + '|' + r.vmax, g = over.get(key) ?? { role: r.role, parts: [], vmax: r.vmax }
      if (!g.parts.includes(r.part)) g.parts.push(r.part)
      over.set(key, g)
    }
  }
  return [...over.values()]
}
const ratingNames = (hit: { role: string; parts: string[]; vmax: number }[]) => hit.map(g => `${g.role} ${g.parts.join('/')}`)

/**
 * Risiko-Text zur TVS im Eingangsschutz: Bis zu ihrer Klemmspannung vc steigt die Spannung hinter ihr. Der Verpolschutz ist dafür
 * ausgelegt (entry.ts); genannt wird jedes Bauteil am Eingang (IN, nach dem Umbenennen), dessen Grenze darunter liegt, und eine
 * Spannungsklasse über vc (10 % Reserve) als Abhilfe.
 */
function inputSpikeRisk(tvs: { type: string; vbr: number; vc: number }, IN: string, blocks: PlannedBlock[], rev: RevDesign): string {
  const hit = overClamp(tvs.vc, IN, blocks)
  const head = `Die TVS ${tvs.type} des Eingangsschutzes leitet ab etwa ${de(tvs.vbr)} V, klemmt beim vollen Spitzenstrom aber erst bei rund ${de(tvs.vc, 0)} V. Der Verpolschutz-MOSFET ${rev.fet.type} (${de(rev.fet.vds)} V) ist dafür ausgelegt: Bei einem negativen Stoß sperrt er ${de(rev.vds, 0)} V`
  if (!hit.length) return head + ', und alle Bauteile dahinter vertragen die Klemmspannung.'
  const names = ratingNames(hit), rating = VOLT_CLASS.find(v => v >= tvs.vc * 1.1) ?? VOLT_CLASS[VOLT_CLASS.length - 1]
  return `${head}. Die Klemmspannung liegt aber über ${hit.length > 1 ? 'den Spannungsgrenzen' : 'der Spannungsgrenze'} von ${listDe(hit.map((g, i) => `${names[i]} (${de(g.vmax)} V)`))}: Bei richtiger Polung leitet der MOSFET, und die Spitze erreicht ${IN}. ` +
    `Bei harten Störungen (Bordnetz, lange Leitungen) ${listDe(names)} durch ${names.length > 1 ? 'Typen' : 'einen Typ'} mit mindestens ${rating} V ersetzen oder einen Überspannungsbegrenzer (Surge-Stopper) zwischen Klemme und Schaltung setzen, der die Spitzen unter ${de(Math.min(...hit.map(g => g.vmax)))} V hält.`
}

/** pins: gewünschte Pins je Signal (nach dem Platzieren getauscht, layout/pinswap.ts) – gelten nur, wenn der Pin es kann. */
export function planDesign(req: Requirements, pins: Record<string, string> = {}): DesignPlan {
  const blocks: PlannedBlock[] = [], decisions: Decision[] = []
  const issues = checkRequirements(req)
  const warnings = issues.map(i => i.text)
  // Was eine Entscheidung des Nutzers braucht, steht zusätzlich hier (und bleibt in warnings, wie bisher)
  const blocking = issues.filter(i => i.blocking).map(i => i.text)
  const stop = (text: string) => { warnings.push(text); blocking.push(text) }
  /** need = was der Pin können muss (Katalog: PinCap; 'inpu' = Eingang mit internem Pull-up); adc = Analogeingang */
  const signals: { signal: string; why: string; adc?: boolean; need?: PinCap | 'inpu' }[] = []
  const x = new Set(req.extras ?? [])
  // Busleitungen verlassen das Gerät: der Schutz gehört immer dazu
  if (req.features.includes('can') || req.features.includes('rs485')) x.add('busprotect')
  let protect = false
  // Entscheidungen, deren Risiken von der Sicherung im Eingangsschutz abhängen – die wird erst nach der Strombilanz
  // ausgelegt (unten), die Texte werden dann ergänzt
  let supplyDec: Decision | undefined, loadDec: Decision | undefined
  /** höchste Spannung hinter der Klemme beim Stoß (V): Klemmspannung der passenden TVS; bei USB und Akku die Betriebsspannung */
  const surge = req.power.source === 'dc' ? surgeVolts(req.power.vMax) : req.power.vMax
  const currents: Record<string, number> = {}
  const f = new Set(req.features)
  const { source, vMin, vMax } = req.power
  // gebaut wird nur ein Controller mit Baustein und Pinregeln (Katalog); ein anderer gewünschter hält den Plan über checkRequirements an
  const ctl = controllerById(req.mcu), spec = ctl?.available && ctl.block ? ctl.spec : undefined
  const mcu = !!spec
  /** kurzer Name des Controllers für die Texte */
  const MC = ctl?.short ?? ''
  const isS3 = req.mcu === 'esp32s3'
  /** Steckmodul mit eigenem Regler (Pico): speist +3V3 selbst, braucht 1,8–5,5 V an VSYS */
  const moduleMcu = spec?.supply === 'module'
  /** USB im Chip: Buchse auf der Platine dient auch zum Programmieren */
  const usbMcu = spec?.prog === 'usb'
  /** Die STM32 hätten USB, der Baustein führt es nicht heraus */
  const NO_USB = req.mcu.startsWith('stm32') ? 'hat USB, es ist hier aber nicht beschaltet' : 'hat kein USB'
  /** gewünschter USB-Seriell-Wandler für einen Controller ohne USB; der ATmega hat nur eine serielle Schnittstelle, die darf RS-485 nicht schon brauchen */
  const bridge = !!spec && f.has('usb-serial') && (spec.prog === 'uart' || spec.prog === 'swd' || spec.prog === 'isp' && !f.has('rs485'))
  const add = (block: CircuitBlock, why: string, rename: Record<string, string> = {}) => blocks.push({ block, rename, why })
  // USB 2.0, 7.2.4.1, und USB Type-C (Senke 1–10 µF): direkt an VBUS höchstens 10 µF. Der Regler braucht sie schon; ein großer Elko bleibt dort weg.
  const bulkFor = (vMax: number, net: string) => source === 'usb' && net === IN ? undefined : loadCapFor(vMax)
  let motorOnIn = 0, pixelIn = 0, motorOnCell = 0
  let cellDec: Decision | undefined
  const onCell = source === 'battery'
  /** Schreibstrom einer SD-Karte an 3,3 V (A, Richtwert) */
  /** Relais auf der Platine: Typ nach Kontaktstrom, Spule nach der Schiene, die ihre Spannung führt */
  const relay = f.has('load') && req.relayAmps !== undefined ? relayDesign(req.relayAmps, vMin, vMax, onCell, !onCell && vMin >= LIMITS.buck5v[0] - 0.01) : undefined, iRelay = relay ? relay.amps * req.counts.load : 0
  const iSd = (x.has('sd') ? 0.2 : 0) + (relay?.rail === '3V3' ? iRelay : 0)
  const i3 = spec ? spec.iPeak : 0.1    // 3,3-V-Spitzenstrom: ein Funkmodul zieht beim Senden kurz bis 0,5 A (für Leitungen und Grenzen)
  const i3avg = spec ? spec.iAvg : 0.1  // 3,3-V-Mittelwert: WLAN-Betrieb im Mittel rund 0,15 A (für die Wärme)
  let logicIn = 0                // Strom, den die 3,3-V-Erzeugung am Eingang zieht (Spitze)
  let chargeIn = 0               // Ladestrom, der aus dem Eingangsnetz kommt

  // ----- Eingang -----
  let IN = 'VBUS', inMin = vMin, inMax = vMax, usbData = false
  if (source === 'usb' && moduleMcu) {
    // Steckmodul mit eigener USB-Buchse: Sie speist Modul und Platine (VBUS-Pin des Moduls), eine zweite Buchse entfällt
    decisions.push({
      topic: 'Versorgung', choice: `Micro-USB-Buchse des ${MC} (5 V am Pin VBUS des Moduls), keine eigene Buchse auf der Platine`,
      why: `Das Modul hat seine USB-Buchse schon – sie speist das Modul, liefert am Pin VBUS die 5 V für die Platine und dient zum Programmieren. Eine zweite Buchse auf der Platine würde gegen die des Moduls speisen.`,
      alternatives: ['Schraubklemme mit Netzteil 12/24 V, wenn Lasten oder Motoren mehr Leistung brauchen (das Modul wird dann über VSYS gespeist)'],
      risks: ['Micro-USB und die dünnen Leiterbahnen des Moduls sind für rund 1 A gut – größere 5-V-Verbraucher brauchen eine eigene Einspeisung.', 'PC-Anschlüsse liefern oft nur 0,5 A – den Gesamtstrom dagegen prüfen.']
    })
  } else if (source === 'usb') {
    add(blk('usbc'), 'Versorgung mit 5 V über USB-C' + (usbMcu ? ` und Programmieranschluss des ${MC}` : ''))
    usbData = true
    decisions.push({
      topic: 'Versorgung', choice: 'USB-C-Buchse (VBUS 5 V) mit 5,1-kΩ-Widerständen an CC1/CC2 und ESD-Schutz USBLC6-2SC6',
      why: 'Ein USB-C-Netzteil schaltet VBUS erst ein, wenn es an CC1/CC2 je 5,1 kΩ nach Masse sieht. Ohne Power Delivery liefert es je nach Kennung 0,5–3 A bei 5 V – für Logik, LEDs und Sensoren reichlich.' + (!mcu || usbMcu || bridge ? ' Dieselbe Buchse dient zum Programmieren.' : ` Die Buchse versorgt nur: Der ${MC} ${NO_USB}, die Datenleitungen enden am ESD-Schutz.`),
      alternatives: ['Schraubklemme mit Netzteil 12/24 V, wenn Lasten oder Motoren mehr Leistung brauchen', 'Li-Ion-Zelle mit Laderegler für mobilen Betrieb'],
      risks: ['PC-Anschlüsse liefern oft nur 0,5 A – den Gesamtstrom dagegen prüfen.', 'VBUS kann beim Einstecken kurz überschwingen; nichts Empfindliches direkt an VBUS hängen.']
    })
  } else if (source === 'dc') {
    IN = 'VIN'
    if (req.esc && req.escBec) add(escPlugBlock(1, x.has('protect') ? 'VIN_EXT' : 'VIN_RAW'), 'Regler 1: Steuersignal, sein BEC speist die Platine mit 5 V')
    else add(connectorBlock('pwr_in', 'Versorgungseingang', 'terminal', [x.has('protect') ? 'VIN_EXT' : 'VIN_RAW', 'GND'], ['Pin 1 = Plus, Pin 2 = Masse – auf dem Bestückungsdruck kennzeichnen.']), `Gleichspannungseingang ${de(vMin)}–${de(vMax)} V über Schraubklemme`)
    // Eingangsschutz zwischen Klemme und Verpolschutz; die Sicherung wird nach der Strombilanz ausgelegt (unten ersetzt)
    if (x.has('protect')) { protect = true; add(protectBlock(vMax, 0.5), 'Sicherung und TVS-Diode direkt hinter der Klemme') }
    else if (pickTvs(vMax)) add(tvsBlock(vMax), 'TVS-Diode an der Klemme: Auf ihre Klemmspannung sind alle Bauteile dahinter ausgelegt')
    // Platzhalter: MOSFET und Zahl stehen erst nach der Strombilanz fest (unten ersetzt)
    const sense = x.has('isense') ? senseFor(surgeVolts(vMax)) : undefined
    add(revpolBlock(revpolDesign(vMin, vMax, 0.5)), 'Verpolschutz zwischen Klemme und Schaltung', sense ? { VIN: 'VIN_S' } : {})
    if (sense) {
      // Genannter Messbaustein: nie still durch einen anderen ersetzen
      const named = /\bina\s?-?(\d{3})\b/i.exec(req.summary)?.[1]
      if (named && sense.type !== `INA${named}`) warnings.push(`Strommessung: Gewünscht ist der INA${named}, eingesetzt wird der ${sense.type} (Baustein vorhanden, Messeingänge bis ${sense.vAbs} V). Die Firmware braucht die Bibliothek des ${sense.type}.`)
      add(currentSenseBlock(surgeVolts(vMax)), 'Misst Strom und Spannung der ganzen Platine samt Lasten')
      decisions.push({
        topic: 'Strommessung', choice: `${sense.type} am I²C-Bus (Adresse 0x40) mit Messwiderstand 10 mΩ in der Versorgung, bis ${SENSE_MAX_A} A`,
        why: `Der Baustein misst Spannung und Strom hinter dem Verpolschutz, also alles, was die Platine und ihre Lasten ziehen. Seine Messeingänge vertragen ${sense.vAbs} V; die TVS klemmt hier spätestens bei ${de(surgeVolts(vMax))} V.`,
        alternatives: ['Eigener Messwiderstand je Ausgang, wenn einzelne Lasten interessieren', 'Hallsensor (ACS712 und Nachfolger) für Ströme über 10 A'],
        risks: ['Der Messwiderstand verliert bei 10 A rund 1 W und 0,1 V.', 'Die Genauigkeit hängt an der Leitungsführung: Messleitungen innen an den Pads des Widerstands.']
      })
    }
    // Risiken je nach Eingangsschutz: mit TVS an der Klemme keine Aufforderung, eine zu setzen – aber ehrlich sagen, was
    // ihre Klemmspannung trifft. Das hängt von allen Bausteinen am Eingang ab und steht deshalb erst am Ende fest
    // (inputSpikeRisk); ohne TVS gleich hier der Hinweis, eine zu setzen. Ohne Eingangsschutz der Hinweis auf fehlende Sicherung.
    supplyDec = {
      topic: 'Versorgung', choice: `Schraubklemme 2-polig (5,08 mm) für ${de(vMin)}–${de(vMax)} V ${x.has('protect') ? '' : `, Überspannungsschutz (TVS ${pickTvs(vMax)?.type ?? '–'}) an der Klemme,`} mit Verpolschutz durch P-Kanal-MOSFET`,
      why: 'Eine Klemme nimmt Litzen bis 1,5 mm² sicher auf.',
      alternatives: ['Hohlstecker 5,5/2,1 mm für Steckernetzteile', 'Schottky-Diode als einfacher Verpolschutz, wenn 0,5 V Abfall und die Wärme nicht stören'],
      // mit Eingangsschutz kommt der Sicherungs-Hinweis erst nach dessen Auslegung (PTC eingesetzt oder nicht)
      risks: x.has('protect') && pickTvs(vMax) ? [] : [...(x.has('protect') ? [] : ['Keine Sicherung vorgesehen – bei Fremdversorgung eine Feinsicherung oder PTC in VIN_RAW ergänzen.'])]
    }
    decisions.push(supplyDec)
    if (bridge) {
      add(blk('usbc'), `Nur Programmier- und Datenanschluss über den USB-Seriell-Wandler; VBUS versorgt die Schaltung nicht (keine Rückspeisung in den PC)`)
      usbData = true
    }
    if (usbMcu) {
      add(blk('usbc'), `Nur Programmier- und Datenanschluss des ${MC}; VBUS versorgt die Schaltung nicht (keine Rückspeisung in den PC)`)
      usbData = true
      decisions.push({
        topic: 'Programmieranschluss', choice: `USB-C-Buchse nur für Daten (${req.mcu === 'rp2040' ? 'USB' : 'USB-Serial/JTAG'} des ${MC}), VBUS bleibt von der Versorgung getrennt`,
        why: `Der ${MC} ${req.mcu === 'rp2040' ? 'wird' : 'programmiert und debuggt'} direkt über USB ${req.mcu === 'rp2040' ? 'geladen ' : ''}(${isS3 ? 'IO19/IO20' : spec!.usbPins!.slice().reverse().join('/')}), ein USB-Seriell-Wandler entfällt. Getrenntes VBUS verhindert, dass das Netzteil in den PC zurückspeist.`,
        alternatives: [req.mcu === 'rp2040' ? 'nur die SWD-Stiftleiste mit einem Debugger, die Buchse entfällt' : isS3 ? 'Stiftleiste für UART0 (TXD0/RXD0, EN, IO0) mit externem Adapter – spart die Buchse' : 'Stiftleiste für UART0 mit externem Adapter – spart die Buchse', 'VBUS über eine Diode mit VIN verbinden, wenn die Platine auch nur am USB laufen soll'],
        risks: ['Ohne Netzteil läuft die Platine am USB nicht – zum Programmieren muss die Klemme versorgt sein.']
      })
    }
  } else {
    // hinter dem Lastpfad des Laders: 4,4 V am USB, sonst die Zelle
    IN = 'VSYS_BAT'; inMin = LIMITS.cell[0]; inMax = 4.5
    add(blk('usbc'), 'Ladeeingang 5 V' + (mcu && !usbMcu && !bridge ? '' : mcu ? ' und Programmieranschluss' : ''))
    usbData = true
  }
  // Laderegler: bei Akkubetrieb Pflicht, sonst auf Wunsch (Zelle als Pufferspeicher)
  if (source === 'battery' || f.has('lipo')) {
    const vbus = source === 'dc' ? (vMax <= LIMITS.mcp73831Max ? 'VIN' : '') : 'VBUS'
    if (vbus) {
      const ah = Math.max(0, ...[...req.summary.matchAll(/(\d+(?:[.,]\d+)?)\s*(m)?ah(?![a-zäöü])/gi)].map(m => parseFloat(m[1].replace(',', '.')) * (m[2] ? 1e-3 : 1)))
      if (ah > CHARGE_AH) warnings.push(`Akku mit ${de(ah, 1)} Ah: Mit ${de(CHARGE_A, 2)} A dauert das Laden rund ${de(chargeHours(ah), 0)} h, die Zeitgrenze des Ladereglers greift schon nach ${de(CHARGE_H)} bis 11,3 h. Er bricht dann mit Fehler ab; einmal ab- und anstecken setzt das Laden fort. Zellen bis ${de(CHARGE_AH)} Ah werden in einem Zug voll.`)
      if (wishesLfp(req.summary)) warnings.push('Akku: Im Wunsch steht LiFePO4, der Lader auf der Platine lädt aber bis 4,2 V. Nur eine Li-Ion- oder LiPo-Zelle anschließen, eine LiFePO4-Zelle (3,65 V) würde überladen und kann brennen.')
      add(chargerBlock(), 'Lädt die Li-Ion-Zelle mit 0,5 A und versorgt dabei die Schaltung aus dem Eingang', vbus === 'VBUS' ? {} : { VBUS: vbus })
      // Platzhalter: Verpolschutz und Zellenschutz stehen erst nach der Strombilanz fest (unten ersetzt)
      add(batteryGuardBlock(0.5), 'Zwischen Zelle und Schaltung')
      add(batteryPlugBlock(), 'Anschluss der Zelle')
      currents.VBAT = 0.5
      if (vbus === IN) chargeIn = 0.5; else currents[vbus] = 0.5
      decisions.push(cellDec = {
        topic: 'Akku', choice: '', why: 'Der BQ24074 lädt im CC/CV-Verfahren mit 0,49 A (4,2 V Ladeschluss) und versorgt die Schaltung über seinen Lastpfad gleichzeitig aus dem USB-Anschluss: Der Ladeschluss wird sauber erkannt, und die Schaltung läuft auch mit leerer Zelle.',
        alternatives: ['MCP73831 (place_block "lipo") als kleiner Lader ohne Lastpfad, wenn die Schaltung beim Laden aus ist', 'Größerer Ladestrom für Zellen über 1000 mAh: R1 am BQ24074 verkleinern (890 AΩ / Strom) und die Strombegrenzung am Eingang umstellen'],
        risks: ['Nur Zellen ab 500 mAh (höchstens 1 C Ladestrom).', 'Keine Temperaturüberwachung der Zelle: nicht unter 0 °C laden.', 'Die Polung fertiger Akkus ist nicht genormt – vor dem Anstecken messen.']
      })
    } else stop(`Der Laderegler verheizt die Differenz zur Zelle und ist nur bis 6 V eingeplant; bei ${de(vMax)} V Eingang ist er nicht eingesetzt.`)
  }
  if (source === 'battery') decisions.unshift({
    topic: 'Versorgung', choice: 'Akkubetrieb aus einer Li-Ion-Zelle, Laden über USB-C',
    why: 'Mobiler Betrieb ohne Kabel; geladen wird aus jedem USB-Netzteil. Die Schaltung läuft direkt aus der Zelle (VBAT).',
    alternatives: ['Zwei Zellen in Reihe (7,4 V) mit Abwärtsregler, wenn Motoren mehr Spannung brauchen', 'Reiner USB-Betrieb ohne Akku'],
    risks: ['Die Laufzeit hängt am Ruhestrom: WLAN-Betrieb zieht im Mittel 80–150 mA, Tiefschlaf und ein sparsamer Regler sind für lange Laufzeit nötig.']
  })
  currents[IN] = 0.5
  if (source === 'dc') currents.VIN_RAW = 0.5

  // ----- 5 V und 3,3 V -----
  // Steckmodul an einem Eingang über 5,5 V: VSYS verträgt höchstens 5,5 V – die 5-V-Schiene wird dafür gebraucht
  const vsysFive = moduleMcu && source === 'dc' && inMax > LIMITS.ldoDirectMax
  const want5 = req.rails.includes(5) || vsysFive || relay?.rail === '5V', want3 = req.rails.includes(3.3)
  let five = ''
  if (want5) {
    if (inMax <= LIMITS.ldoDirectMax && source !== 'battery') {
      five = IN
      decisions.push({ topic: '5-V-Versorgung', choice: `5 V direkt aus ${IN}`, why: `Der Eingang liefert bereits 5 V (${de(inMin)}–${de(inMax)} V); ein eigener Regler brächte nichts.`, alternatives: ['Eigener 5-V-Regler, wenn die Spannung enger toleriert sein muss'], risks: ['Die 5 V schwanken mit dem Eingang (USB: 4,5–5,5 V).'] })
    } else if (source !== 'battery' && inMin >= LIMITS.buck5v[0] - 0.01) {
      five = '+5V'
      add(blk('buck5v'), `5 V aus ${de(inMin)}–${de(inMax)} V`, IN === 'VIN' ? {} : { VIN: IN })
      currents['+5V'] = 0.5
      decisions.push({
        topic: '5-V-Versorgung', choice: `Abwärtsregler AP63205 (5,5–32 V → 5 V, 2 A) aus ${IN}`,
        why: `Bei ${de(inMax)} V Eingang würde ein Längsregler pro Ampere ${de(inMax - 5)} W verheizen; der Schaltregler arbeitet mit rund 85–90 % Wirkungsgrad.`,
        alternatives: ['Fertiges Reglermodul (z. B. TRACO TSR 1-2450) ohne Layoutrisiko', 'Längsregler 7805 nur bei sehr kleinem Strom'],
        risks: ['Das Netz SW schaltet hart – kurz und kompakt halten, Eingangskondensator direkt an IN/GND.', 'Unter 5,5 V Eingang folgt der Ausgang dem Eingang.']
      })
    } else stop('5 V lassen sich aus diesem Eingang mit den vorhandenen Bausteinen nicht erzeugen.')
  }
  if (want3 && moduleMcu) {
    // Steckmodul: Sein Schaltregler erzeugt die 3,3 V (Pin 3V3) – kein eigener Regler. Gespeist wird es aus USB (eigene
    // Buchse) oder von der Platine über eine Schottky-Diode an VSYS (1,8–5,5 V).
    const feed = source === 'usb' ? '' : vsysFive ? five : IN
    const vFeed = source === 'usb' ? 4.5 : feed === '+5V' ? 5 : inMin
    // Strom an VSYS: Modul (rund 0,1 A) und die 3,3 V der Platine über den Regler des Moduls (Wirkungsgrad rund 80 %)
    const iSys = 3.3 * (i3 + 0.1) / (0.8 * Math.max(vFeed - 0.4, 1.8))
    if (source === 'usb') logicIn = iSys
    else if (feed) {
      add(vsysFeed(), `Speist das Modul aus ${feed} über eine Schottky-Diode an VSYS`, { VFEED: feed })
      if (feed === IN) logicIn = iSys; else currents[feed] = (currents[feed] ?? 0) + iSys
    }
    decisions.push({
      topic: '3,3-V-Versorgung', choice: `3,3 V aus dem Schaltregler des ${MC} (Pin 3V3), kein eigener Regler auf der Platine` + (feed ? `; das Modul wird aus ${feed} über eine Schottky-Diode SS14 an VSYS gespeist` : ''),
      why: `Das Modul regelt seine 3,3 V selbst aus VSYS (1,8–5,5 V) und stellt sie am Pin 3V3 bereit – für die Platine bis rund ${de(i3)} A. ` + (feed ? `Die Diode in der Zuleitung zu VSYS ist die Schaltung aus dem Datenblatt für eine zweite Quelle: Steckt zusätzlich das USB-Kabel am Modul, speist keine Quelle in die andere zurück.${vsysFive ? ` VSYS verträgt höchstens 5,5 V, deshalb kommt die Speisung aus der 5-V-Schiene und nicht direkt aus ${IN}.` : ''}` : 'Gespeist wird es über seine USB-Buchse.'),
      alternatives: ['Eigener 3,3-V-Regler auf der Platine für Verbraucher über 300 mA (dann getrennt vom 3V3-Pin des Moduls halten)'],
      risks: [`Höchstens rund ${de(i3)} A aus dem 3V3-Pin für die Platine – Sensoren, Pull-ups und Transceiver passen, größere Verbraucher nicht.`, ...(feed ? [`An der Diode fallen rund 0,4 V ab: an VSYS liegen etwa ${de(vFeed - 0.4)} V${vFeed - 0.4 < 3.5 ? ' – der Regler des Moduls arbeitet ab 1,8 V, das reicht' : ''}.`] : [])]
    })
  } else if (want3) {
    let from = IN, lo = inMin, hi = inMax
    // 5 V vorhanden und Eingang hoch: 3,3 V entweder direkt per Schaltregler oder per Längsregler aus +5 V
    // (für ein Funkmodul mit Sendespitzen direkt aus dem Eingang, für kleine Ströme per Längsregler aus +5 V)
    const viaFive = five === '+5V' && i3 < 0.3
    if (viaFive) { from = '+5V'; lo = 5; hi = 5; currents['+5V'] = (currents['+5V'] ?? 0) + i3 }
    if (onCell && i3 >= 0.2) {
      // Funkmodule brauchen 3,0 V und Spitzen bis 0,5 A: Ein Längsregler käme aus einer halb leeren Zelle nicht mehr auf 3,3 V
      // und verheizt am USB (4,5 − 3,3) V × Strom im SOT-23 – der Auf-/Abwärtsregler hält beides
      logicIn = 3.3 * i3 / (0.88 * inMin)
      if (i3 > BUCKBOOST_A) warnings.push(`TPS63001: ${de(i3)} A an +3V3 liegen über seinen ${de(BUCKBOOST_A)} A.`)
      add(buckBoostBlock(), '3,3 V aus der Zelle, auch wenn sie unter 3,3 V fällt', { VIN: from })
      decisions.push({
        topic: '3,3-V-Versorgung', choice: `Auf-/Abwärtsregler TPS63001 (1,8–5,5 V → 3,3 V, ${de(BUCKBOOST_A)} A) aus ${from}`,
        why: `Die Zelle liegt zwischen 3,0 und 4,2 V, also über und unter 3,3 V. Der ${MC} braucht mindestens ${de(spec?.vMin ?? 3)} V und bei Sendespitzen ${de(i3)} A; der TPS63001 hält 3,3 V bis zur leeren Zelle. Ein Längsregler (AP2112K) fiele unter etwa 3,55 V aus der Regelung und würde beim Laden rund ${de((inMax - 3.3) * i3avg, 2)} W im Mittel und ${de((inMax - 3.3) * i3, 2)} W in der Spitze im SOT-23 verheizen; der Schaltregler bleibt mit rund 88 % Wirkungsgrad (Richtwert) bei ${de(3.3 * i3 * 0.136, 2)} W in der Spitze.`,
        alternatives: ['AP2112K (600 mA) für Schaltungen ohne Funk und mit kleinem Strom', 'TPS63020 für mehr als 0,8 A'],
        risks: ['Schaltregler neben dem Funkmodul: Spule und Schaltknoten von der Antenne fernhalten.', 'Ruhestrom höchstens 50 µA – im Tiefschlaf merklich; die Firmware sollte die Zellspannung überwachen.']
      })
    } else if (onCell) {
      logicIn = i3
      if (i3 > LIMITS.ap2112A) warnings.push(`AP2112K: ${de(i3)} A an +3V3 liegen über seinen ${de(LIMITS.ap2112A)} A.`)
      // Aus der Zelle: Der AMS1117 bräuchte 1,1 V Abstand und brächte nie 3,3 V – hier nur ein LDO mit kleinem Abfall
      add(ldoLowDrop(), '3,3 V aus der Zelle mit kleinem Spannungsabfall', { VIN: from })
      decisions.push({
        topic: '3,3-V-Versorgung', choice: 'LDO mit kleinem Abfall AP2112K-3.3 (600 mA, SOT-23-5) direkt aus VBAT',
        why: 'Der AP2112K braucht bei 600 mA nur rund 0,25 V Abstand (bei 100 mA etwa 0,05 V): Ab etwa 3,55 V Zellspannung liegen volle 3,3 V an. Darunter folgt die Schiene der Zelle, jeweils um diesen Abstand tiefer. ' + (isS3 || !mcu ? 'Der ESP32-S3 braucht mindestens 3,0 V an seinem 3V3-Pin – die Zelle muss also bei kleinem Strom über etwa 3,05 V, bei Sendespitzen (0,5 A, rund 0,2 V Abstand) über etwa 3,2 V liegen; darunter löst der Brownout-Reset aus.' : `Der ${MC} braucht mindestens ${de(spec!.vMin)} V an seinem Versorgungspin – die Zelle muss also bei kleinem Strom über etwa ${de(spec!.vMin + 0.05, 2)} V${i3 >= 0.3 ? `, bei Sendespitzen (${de(i3)} A, rund 0,2 V Abstand) über etwa ${de(spec!.vMin + 0.2)} V` : ''} liegen; darunter setzt er zurück.`) + ' Der AMS1117 bräuchte 1,1 V Abstand und käme aus einer Zelle nie auf 3,3 V.',
        alternatives: ['Buck-Boost-Wandler (z. B. TPS63020), um die Zelle bis 2,5 V voll auszunutzen', 'RT9080 mit nur 2 µA Ruhestrom für sehr lange Tiefschlafzeiten'],
        risks: [isS3 || !mcu ? '600 mA Grenze: Die Sendespitzen des ESP32-S3 (bis 0,5 A) passen, weitere große Verbraucher an +3V3 nicht.' : `600 mA Grenze: Der ${MC} (bis ${de(i3)} A) passt, weitere große Verbraucher an +3V3 nicht.`, 'Ruhestrom rund 55 µA – im Tiefschlaf merklich; die Firmware sollte die Zellspannung überwachen (Spannungsteiler an einen ADC-Pin) und unter 3,3 V abschalten.']
      })
    } else if (hi <= LIMITS.ldoDirectMax && i3 + iSd <= ldoMaxA(hi)) {
      // Längsregler nur, wenn er auch beim größten Strom kühl bleibt (Controller ohne Funk)
      add(blk('ldo3v3'), `3,3 V aus ${from}`, { '+5V': from })
      if (from === IN) logicIn = i3
      // Wärme aus dem Mittelwert (die Sendespitzen dauern nur Millisekunden, die Kühlfahne puffert sie); die Spitze extra
      // (hi ≤ 5,5 V in diesem Zweig – die 15-V-Grenze des AMS1117 kann hier nicht greifen)
      const p = ldoLoss(hi, i3avg), pPeak = ldoLoss(hi, i3)
      if (p > 1) warnings.push(`AMS1117: im Mittel ${de(p, 2)} W Verlust bei ${de(hi)} V und ${de(i3avg, 2)} A – große Kupferfläche an der Kühlfahne nötig.`)
      const peakText = i3 > i3avg ? ` Bei höchstens ${de(i3)} A sind es ${de(pPeak, 2)} W, auch das dauernd zulässig (Grenze hier ${de(ldoMaxA(hi), 2)} A).` : ''
      decisions.push({
        topic: '3,3-V-Versorgung', choice: `Längsregler AMS1117-3.3 (1 A) aus ${from}`,
        why: viaFive ? `Ohne Funkmodul ist der 3,3-V-Strom klein; aus +5 V verliert der Längsregler nur (5 − 3,3) V × ${de(i3avg, 2)} A = ${de(ldoLoss(5, i3avg), 2)} W und erzeugt kein Schaltrauschen.`
          : `Der Eingang liegt höchstens bei ${de(hi)} V. Im Mittel (${de(i3avg, 2)} A${mcu && ctl?.radio ? ', WLAN-Betrieb' : ''}) beträgt der Verlust (${de(hi)} − 3,3) V × ${de(i3avg, 2)} A = ${de(p, 2)} W – im SOT-223 mit Kupferfläche beherrschbar.${peakText} Wenige Bauteile, kein Schaltrauschen in der Nähe der Antenne.`,
        alternatives: [`Abwärtsregler AP63200, wenn mehr als etwa ${de(ldoMaxA(hi), 2)} A gebraucht werden`, 'LDO mit kleinem Abfall (AP2112K, RT9080), wenn der Eingang unter 4,5 V fallen kann'],
        risks: [`Mindestabfall rund 1,1 V: Bei ${de(lo)} V am Eingang bleiben knapp ${de(Math.min(3.3, lo - 1.1))} V – Spannungsabfall im USB-Kabel klein halten.`, 'Am Ausgang sitzt ein Tantalkondensator 22 µF: Der AMS1117 braucht dessen Serienwiderstand – beim Ersetzen nicht einfach Keramik nehmen.']
      })
    } else {
      const low = hi <= LIMITS.ldoDirectMax, tPeak = 40 + ldoLoss(hi, i3 + iSd) * 90
      add(low ? buckFrom5() : blk('buck3v3'), `3,3 V aus ${de(lo)}–${de(hi)} V`, from === 'VIN' ? {} : { VIN: from })
      if (lo < LIMITS.buck3v3[0]) stop(`AP63200: Eingang fällt bis ${de(lo)} V, braucht aber mindestens 3,8 V.`)
      const iin = 3.3 * i3 / (0.85 * Math.max(lo, 1))
      if (from === IN) logicIn = iin
      decisions.push({
        topic: '3,3-V-Versorgung', choice: `Abwärtsregler AP63200 (3,8–32 V → 3,3 V, 2 A) direkt aus ${from}`,
        why: low ? `Der ${mcu ? MC : 'Verbraucher'} zieht im Mittel rund ${de(i3avg, 2)} A (geschätzt), ${ctl?.radio ? 'beim Senden oder ' : ''}in der Spitze bis ${de(i3)} A${ctl?.radio ? ' (Espressif: Versorgung mindestens 0,5 A)' : ''}. Ein Längsregler AMS1117 verheizte dabei bei ${de(hi)} V ${de(ldoLoss(hi, i3avg), 2)} W im Mittel und ${de(ldoLoss(hi, i3 + iSd), 2)} W${ctl?.radio ? ', solange gesendet wird' : ' in der Spitze'} – dauernd wären das gerechnet ${de(tPeak, 0)} °C und mehr (erlaubt 125 °C). Der Schaltregler nimmt am Eingang nur rund ${de(iin, 2)} A auf und hält 3,3 V bis herunter zu 3,8 V: Auch ${de(lo)} V hinter einem langen USB-Kabel genügen, der AMS1117 bräuchte bis zu 4,6 V (1,3 V Spannungsabfall).` : `Ein Längsregler würde bei ${de(hi)} V schon im Mittel (${de(i3avg, 2)} A) ${de(ldoLoss(hi, i3avg), 1)} W verheizen, bei Spitzen von ${de(i3)} A ${de(ldoLoss(hi, i3), 1)} W – zu viel für SOT-223. Der Schaltregler arbeitet mit rund 85 % Wirkungsgrad und zieht am Eingang selbst bei der Spitze nur etwa ${de(iin, 2)} A.` + (five === '+5V' ? ' Direkt aus dem Eingang statt hinter dem 5-V-Regler: Die 3,3 V hängen so nicht an der 5-V-Schiene, und der ESP32 bekommt seine Sendespitzen ohne Umweg.' : ''),
        alternatives: five === '+5V' ? [`AMS1117 aus +5 V: weniger Bauteile; im Mittel (${de(i3avg, 2)} A) ${de(ldoLoss(5, i3avg), 2)} W Verlust, bei Sendespitzen ${de(i3)} A kurz ${de(ldoLoss(5, i3), 2)} W – dafür hängen die 3,3 V an der 5-V-Schiene`,'Fertiges Reglermodul (z. B. TRACO TSR 1-2433) ohne Layoutrisiko'] : ['Fertiges Reglermodul (z. B. TRACO TSR 1-2433) ohne Layoutrisiko', '5-V-Vorregler mit nachgeschaltetem Längsregler, wenn ohnehin 5 V gebraucht werden'],
        risks: ['Der Schaltknoten SW strahlt: Fläche klein halten, Abstand zur Antenne, Eingangskondensator unmittelbar an IN/GND.', low ? 'Mehr Bauteile und Rüstkosten als mit Längsregler; dafür kühl und mit Reserve für Verbraucher an 3,3 V.' : 'Eingangskondensator mit Spannungsreserve – der eingesetzte 10 µF/50 V deckt den ganzen Bereich bis 32 V ab; unter Gleichspannung verliert er Kapazität, deshalb 1210 mit X7R.']
      })
    }
  }

  // ----- Mikrocontroller -----
  if (mcu) {
    decisions.push({
      topic: 'Mikrocontroller', choice: spec!.choice, why: spec!.why,
      // nur Controller nennen, die der Baukasten wirklich bauen kann (Katalog) – nichts, was wie eine Auswahl klingt und fehlt
      alternatives: [`Andere Controller mit Baustein im Baukasten: ${availableControllers().filter(c => c.id !== req.mcu).map(c => c.short).join(', ')}.`],
      risks: [...spec!.risks]
    })
    if (bridge) {
      const auto = spec!.prog === 'uart'
      add(usbSerial33(auto), `USB-Seriell-Wandler zwischen Buchse und ${MC}`)
      if (!auto) signals.push({ signal: 'MCU_TX', why: 'serielle Ausgabe → RXD des Wandlers', need: 'tx' }, { signal: 'MCU_RX', why: 'TXD des Wandlers → serieller Eingang', need: 'rx' })
      decisions.push({
        topic: 'USB-Seriell', choice: `CH340C an 3,3 V${auto ? ', Reset und BOOT schalten zwei Transistoren über DTR/RTS' : ''}`,
        why: `Der ${MC} ${NO_USB}. Der Wandler läuft an 3,3 V (V3 an VCC), damit passen die Pegel ohne Wandler dazwischen.${auto ? ' Flashen geht ohne Tastendruck.' : ''}`,
        alternatives: ['Stiftleiste für einen externen Adapter – spart den Baustein', 'CP2102N, wenn der Treiber des CH340 nicht erwünscht ist'],
        risks: [auto ? 'Reset und BOOT liegen auch an den Tastern: Beim Flashen keinen Taster halten.' : spec!.prog === 'swd' ? 'Der Wandler dient der Ausgabe und eigenen Bootloadern; programmiert wird über die SWD-Leiste.' : 'Laden über USB braucht einen Bootloader im Controller; den ersten über den ISP-Stecker brennen.', 'Der PC braucht den Treiber für den CH340 (bei aktuellen Systemen meist vorhanden).']
      })
    }
    if (spec!.prog === 'uart' && !bridge) {
      // kein USB im Chip und kein Wandler gewünscht: Stiftleiste für einen USB-Seriell-Adapter mit 3,3-V-Pegel
      add(connectorBlock('j_prog', 'Programmieranschluss', 'header', ['GND', 'MCU_TX', 'MCU_RX', 'MCU_RST', 'MCU_BOOT'], ['Pin 1 = Masse, 2 = TX des Moduls (an RX des Adapters), 3 = RX des Moduls (an TX des Adapters), 4 = Reset, 5 = BOOT.', 'Nur Adapter mit 3,3-V-Pegel anschließen; die Platine wird nicht aus dem Adapter versorgt.']), `Programmieren des ${MC} über UART0 mit einem USB-Seriell-Adapter`)
      decisions.push({
        topic: 'Programmieranschluss', choice: 'Stiftleiste 5-polig (GND, TX, RX, Reset, BOOT) für einen USB-Seriell-Adapter mit 3,3-V-Pegel',
        why: `Der ${MC} hat kein USB; geflasht wird über UART0. Zum Programmieren BOOT halten und RESET kurz drücken – oder der Adapter schaltet Reset und BOOT selbst (beide liegen auf der Leiste).`,
        alternatives: ['USB-Seriell-Wandler CH340C auf der Platine (im Wunsch nennen: „mit USB-Seriell-Wandler")', 'Firmware nach dem ersten Flashen über WLAN aktualisieren (OTA)'],
        risks: ['TX und RX nicht vertauschen: TX des Moduls gehört an RX des Adapters.', 'Adapter mit 5-V-Pegel zerstören das Modul.']
      })
    } else if (spec!.prog === 'module') decisions.push({
      topic: 'Programmieranschluss', choice: `Micro-USB-Buchse auf dem ${MC}`,
      why: 'Das Modul meldet sich am PC als Laufwerk (BOOTSEL-Taster beim Einstecken halten) oder als serielle Schnittstelle; auf der Platine ist dafür nichts nötig.',
      alternatives: ['Debug-Stiftleiste (SWD) des Moduls für einen Debugger'], risks: ['Die USB-Buchse des Moduls muss im Gehäuse erreichbar bleiben.']
    })
    else if (spec!.prog === 'swd') decisions.push({
      topic: 'Programmieranschluss', choice: 'SWD-Stiftleiste 5-polig (3,3 V, SWCLK, GND, SWDIO, RESET) im Baustein des Controllers',
      why: 'SWD programmiert und debuggt mit zwei Leitungen; die Reihenfolge entspricht der SWD-Leiste der Nucleo-Platinen von ST.',
      alternatives: req.mcu === 'stm32f103' ? ['Serieller Bootloader im ROM über USART1 (PA9/PA10), dafür BOOT0 auf High legen'] : ['Serieller Bootloader im ROM, dafür BOOT0 (PB8) beim Reset auf High legen'], risks: ['Nicht jedes ST-LINK-Kabel hat diese Reihenfolge: nach Aufdruck verdrahten.']
    })
    else if (spec!.prog === 'isp') decisions.push({
      topic: 'Programmieranschluss', choice: 'ISP-Stecker 2 × 3 (MISO, VCC, SCK, MOSI, RESET, GND) im Baustein des Controllers',
      why: `Der ${MC} wird über SPI programmiert (ISP); darüber lassen sich auch die Fuses und ein Bootloader setzen.`,
      alternatives: ['Bootloader einmal über ISP brennen, danach seriell über PD0/PD1 laden (solange diese Pins frei sind)'], risks: ['Programmiergerät auf 3,3 V stellen.']
    })
    if (f.has('usb-serial') && !bridge) decisions.push(usbMcu || moduleMcu ? {
      topic: 'USB-Seriell', choice: usbMcu ? `Kein CH340 – Programmieren und serielle Ausgabe über das eingebaute ${req.mcu === 'rp2040' ? 'USB' : 'USB-Serial/JTAG'} des ${MC}` : `Kein CH340 – die USB-Buchse des ${MC} ist zugleich serielle Schnittstelle`,
      why: `Der ${MC} meldet sich am PC selbst als serielle Schnittstelle (CDC) und kann darüber geflasht werden; ein zweiter Chip brächte nur Kosten und Fläche.`,
      alternatives: usbMcu ? ['CH340C an UART0, wenn die Firmware die USB-Pins anders nutzt oder ein automatischer Reset ohne Treiberwechsel nötig ist'] : [],
      risks: [usbMcu ? 'Hängt die Firmware oder ist USB umkonfiguriert, hilft nur der BOOT-Taster (am RP2040 BOOTSEL): halten, RESET drücken.' : 'Hängt die Firmware, hilft BOOTSEL beim Einstecken.']
    } : {
      topic: 'USB-Seriell', choice: 'Kein USB-Seriell-Wandler auf der Platine – nicht eingesetzt',
      why: `Der ${MC} hat nur eine serielle Schnittstelle, und die braucht hier RS-485. Programmiert wird über den ISP-Stecker.`,
      alternatives: ['Externer USB-Seriell-Adapter mit 3,3-V-Pegel', ...availableControllers().filter(c => c.usb).length ? [`Controller mit eingebautem USB: ${availableControllers().filter(c => c.usb).map(c => c.short).join(', ')}`] : []],
      risks: ['Der Wunsch „USB-Seriell auf der Platine“ ist damit nicht erfüllt.']
    })
    if (f.has('crystal')) decisions.push(isS3
      ? { topic: 'Takt', choice: 'Kein zusätzlicher Quarz', why: 'Das Modul enthält den 40-MHz-Quarz bereits.', alternatives: ['32,768-kHz-Uhrenquarz an IO15/IO16 (XTAL_32K_P/N, fest vorgegeben), wenn eine genaue Echtzeituhr im Tiefschlaf gebraucht wird – beide Pins müssen dafür aus der GPIO-Vergabe genommen werden'], risks: [] }
      : { topic: 'Takt', choice: 'Kein zusätzlicher Quarz', why: req.mcu === 'rp2040' ? 'Der 12-MHz-Quarz gehört schon zur Grundbeschaltung des RP2040.' : /^(atmega328|stm32f103|stm32g431)$/.test(req.mcu) ? `Der 8-MHz-Quarz gehört schon zur Grundbeschaltung des ${MC}.` : 'Das Modul enthält seinen Quarz bereits.', alternatives: [], risks: [] })
  } else {
    if (f.has('usb-serial')) {
      if (usbData) {
        add(blk('usbuart'), 'USB auf UART für ein angeschlossenes Gerät')
        add(connectorBlock('j_uart', 'UART-Anschluss', 'header', ['GND', 'MCU_RX', 'MCU_TX', 'DTR', 'RTS']), 'Serielle Leitungen nach außen')
        decisions.push({
          topic: 'USB-Seriell', choice: 'CH340C (eingebauter Takt) mit Stiftleiste GND/RX/TX/DTR/RTS',
          why: 'Ohne eigenen Mikrocontroller braucht die USB-Seite einen Wandler; der CH340C kommt ohne Quarz aus und ist günstig.',
          alternatives: ['CP2102N für bessere Treiberunterstützung', 'FT232RL für industrielle Umgebungen'],
          risks: ['Aus 5 V versorgt haben TXD/RXD 5-V-Pegel – für 3,3-V-Geräte den CH340C aus 3,3 V versorgen (V3 an VCC).']
        })
      } else stop('USB-Seriell braucht eine USB-Buchse – bei diesem Eingang nicht eingesetzt.')
    }
    if (f.has('crystal')) warnings.push('Ein Quarz ist nur mit einem Mikrocontroller ohne eingebauten Takt sinnvoll – nicht eingesetzt.')
  }

  // ----- Funktionen -----
  for (let k = 1; k <= (f.has('led') ? req.counts.led : 0); k++) {
    add(blk('led'), `Anzeige-LED ${k}`, { LED: `LED${k}` })
    signals.push({ signal: `LED${k}`, why: `LED ${k} über 1 kΩ gegen Masse, leuchtet bei High (rund 1,3 mA)`, need: 'out' })
  }
  if (f.has('led') && req.counts.led > 0) decisions.push({
    topic: 'LEDs', choice: `${req.counts.led} × LED 0603 mit 1-kΩ-Vorwiderstand, je ein GPIO`,
    why: 'Bei 3,3 V und rund 2 V Flussspannung fließen etwa 1,3 mA – für eine Anzeige hell genug, weit unter den 20 mA, die ein GPIO liefern darf.',
    alternatives: ['330 Ω für hellere Anzeige (≈ 4 mA)', 'Adressierbare LEDs (WS2812) an einem einzigen GPIO, wenn viele Farben gebraucht werden'],
    risks: ['Grüne und blaue LEDs haben 2,8–3,2 V Flussspannung und leuchten an 3,3 V mit 1 kΩ nur schwach.']
  })
  if (f.has('can')) {
    // liegen die CAN-Pins im Chip fest (STM32), sonst frei über die GPIO-Matrix (ESP32)
    const canPins = !!spec?.free.some(p => p.caps.includes('cantx'))
    add(blk('can'), canPins ? 'CAN-Transceiver am CAN-Controller' : 'CAN-Transceiver am TWAI-Controller')
    add(connectorBlock('j_can', 'CAN-Anschluss', 'terminal', ['CANH', 'CANL', 'GND']), 'Busanschluss CANH/CANL/GND')
    signals.push({ signal: 'CAN_TX', why: canPins ? 'Sender des CAN-Controllers → D des SN65HVD230' : 'TWAI-Sender → D des SN65HVD230 (frei über die GPIO-Matrix)', need: canPins ? 'cantx' : 'out' }, { signal: 'CAN_RX', why: canPins ? 'R des SN65HVD230 → Empfänger des CAN-Controllers' : 'R des SN65HVD230 → TWAI-Empfänger', need: canPins ? 'canrx' : 'in' })
    decisions.push({
      topic: 'CAN-Bus', choice: `SN65HVD230 (3,3 V)${canPins ? ' am CAN-Controller' : spec?.can ? ' am TWAI-Controller' : ''}, Klemme CANH/CANL/GND, 120-Ω-Abschluss über eine Lötbrücke`,
      why: (!spec?.can ? `${mcu ? `Der ${MC}` : 'Die Platine'} hat keinen CAN-Controller, hier entsteht nur der Transceiver.` : `Der ${MC} hat einen CAN-2.0-Controller${canPins ? '' : ' (TWAI)'} eingebaut, es fehlt nur der Transceiver.`) + ' Der SN65HVD230 läuft direkt an 3,3 V – kein Pegelwandler, bis 1 Mbit/s.',
      alternatives: ['TJA1051T/3 für robustere Busseite (5 V Versorgung, 3,3-V-Logik)', 'Isolierter Transceiver (ISO1050), wenn die Geräte unterschiedliche Massen haben'],
      risks: ['Die Lötbrücke „120R" ist ab Werk offen: Sitzt die Platine an einem der beiden Busenden, muss sie geschlossen werden.',
        // Busschutz wird unten für CAN immer eingesetzt, wenn er gewählt ist
        x.has('busprotect') ? 'TVS PSM712 an CANH/CANL vorgesehen (siehe Busschutz): Sie fängt ESD und Schaltspitzen, aber keinen dauerhaften Kurzschluss nach 24 V – dafür NUP2105L.' : 'Kein Überspannungsschutz auf CANH/CANL: bei Leitungen nach außen eine TVS (z. B. PESD2CAN) an die Klemme setzen.',
        'Gleichtaktbereich −2 bis +7 V: großer Masseversatz zwischen Geräten stört die Übertragung.']
    })
  }
  if (f.has('rs485')) {
    add(blk('rs485'), 'RS-485-Transceiver an einem UART')
    add(connectorBlock('j_rs485', 'RS-485-Anschluss', 'terminal', ['RS485_A', 'RS485_B', 'GND']), 'Busanschluss A/B/GND')
    signals.push({ signal: 'RS485_TX', why: 'UART-TX → DI', need: 'tx' }, { signal: 'RS485_RX', why: 'RO → UART-RX', need: 'rx' }, { signal: 'RS485_DE', why: 'Senderichtung: High = senden (DE und /RE gemeinsam)', need: 'out' })
    decisions.push({
      topic: 'RS-485', choice: 'SP3485 (3,3 V, Halbduplex) mit Richtungsumschaltung über RS485_DE, Klemme A/B/GND',
      why: 'Für Modbus RTU über Leitungen bis rund 1200 m; der 3,3-V-Typ hängt direkt am UART des ' + (mcu && !isS3 ? MC : 'ESP32-S3') + ', die Richtung schaltet die Firmware' + (!mcu || req.mcu.startsWith('esp32') ? ' (RTS-Modus des UART).' : ' über einen eigenen Pin.'),
      alternatives: ['Transceiver mit automatischer Richtungsumschaltung (z. B. MAX13487E)', 'Isolierter Transceiver (ADM2587E) bei getrennten Massen'],
      risks: ['Ruhepegel-Widerstände (680 Ω, A nach 3,3 V, B nach Masse) sind nicht bestückt: Sie gehören an genau eine Stelle des Busses, meist an den Master.', 'Der 120-Ω-Abschluss hängt an der Lötbrücke „120R" (ab Werk offen) – nur an den beiden Busenden schließen.',
        x.has('busprotect') ? 'TVS PSM712 an A/B vorgesehen (siehe Busschutz): Sie fängt ESD und Schaltspitzen; verlassen die Leitungen das Gebäude, zusätzlich einen Grobschutz gegen Blitzeinkopplung oder einen isolierten Transceiver vorsehen.' : 'Kein Überspannungsschutz – SM712 an die Klemme, wenn Leitungen das Gebäude verlassen.']
    })
  }
  if (f.has('i2c')) {
    add(blk('i2c'), 'Pull-ups für den I²C-Bus')
    const plug = x.has('env') || x.has('imu') || x.has('oled') || /qwiic|stemma/i.test(req.summary)
    if (plug) add(qwiicBlock(), 'Steckanschluss für weitere I²C-Module')
    else add(connectorBlock('j_i2c', 'I²C-Anschluss', 'header', ['+3V3', 'GND', 'SDA', 'SCL'], ['Reihenfolge 3V3, GND, SDA, SCL – vor dem Stecken gegen das Sensormodul prüfen.']), 'Stiftleiste für einen I²C-Sensor')
    signals.push({ signal: 'SDA', why: 'I²C-Daten, Pull-up 4,7 kΩ auf der Platine', need: 'sda' }, { signal: 'SCL', why: 'I²C-Takt, Pull-up 4,7 kΩ auf der Platine', need: 'scl' })
    decisions.push({
      topic: 'I²C', choice: plug ? 'Pull-ups 4,7 kΩ nach 3,3 V und Stecker JST SH 4-polig (GND, 3V3, SDA, SCL)' : 'Pull-ups 4,7 kΩ nach 3,3 V und Stiftleiste 4-polig (3V3, GND, SDA, SCL)',
      why: 'I²C braucht genau ein Paar Pull-ups je Bus; 4,7 kΩ passen für 100–400 kHz bei kurzen Leitungen. 3,3-V-Pegel passen ohne Wandler zum ' + (mcu && !isS3 ? MC : 'ESP32-S3') + '.',
      alternatives: [plug ? 'Stiftleiste 2,54 mm für Module ohne diesen Stecker' : 'JST-SH 4-polig (Qwiic/STEMMA QT) für steckbare Sensoren', 'Sensor direkt auf die Platine setzen'],
      risks: ['Viele Sensormodule haben eigene Pull-ups – parallel werden die Widerstände zu klein.', 'Die Pinreihenfolge von Modulen ist nicht einheitlich (manche: VCC, GND, SCL, SDA).', 'Ab etwa 30 cm Leitung auf 2,2 kΩ und 100 kHz gehen.']
    })
  }
  if (x.has('env')) {
    add(bme280Block(), 'Temperatur, Luftfeuchte und Luftdruck auf der Platine')
    decisions.push({ topic: 'Klimasensor', choice: 'BME280 (Temperatur, Feuchte, Luftdruck) am I²C-Bus, Adresse 0x76', why: 'Ein Baustein misst alle drei Größen; fertige Firmware-Bibliotheken gibt es für jeden Controller des Baukastens.', alternatives: ['SHT40 für genauere Feuchte, ohne Luftdruck', 'Fühler abgesetzt am I²C-Stecker, wenn es auf die Lufttemperatur ankommt'], risks: ['Regler und Funkmodul erwärmen die Platine: Auf der Platine misst der Sensor zu warm und zu trocken. An den Rand setzen, Schlitz im Umriss dazwischen, selten messen.'] })
  }
  if (x.has('imu')) {
    add(imuBlock(), 'Beschleunigung und Drehrate')
    signals.push({ signal: 'IMU_INT', why: 'Lagesensor meldet neue Messwerte (High)', need: 'in' })
    decisions.push({ topic: 'Lagesensor', choice: 'LSM6DS3TR-C (sechs Achsen) am I²C-Bus, Adresse 0x6A, Interrupt an einem eigenen Pin', why: 'Beschleunigung und Drehrate in einem Gehäuse, 1,71–3,6 V, gut verfügbar.', alternatives: ['Gleicher Sensor an SPI, wenn die Regelschleife über 1 kHz laufen soll'], risks: ['Achsrichtung in der Firmware nach dem Aufdruck einstellen; möglichst in die Mitte der Platine setzen.', 'Mit I²C bei 400 kHz sind etwa 1–2 kHz Abtastrate möglich (Richtwert).'] })
  }
  if (x.has('oled')) {
    add(oledBlock(), 'Anschluss für die Anzeige')
    decisions.push({ topic: 'Anzeige', choice: 'Buchsenleiste für ein OLED-Modul 0,96 Zoll (SSD1306, I²C, Adresse 0x3C): GND, VCC, SCL, SDA', why: 'Vier Kontakte, kein weiterer Pin am Controller, das Modul bringt seine Beschaltung mit.', alternatives: ['Farbdisplay mit SPI über eine eigene Stiftleiste'], risks: ['Die Reihenfolge der Anschlüsse ist nicht genormt: Es gibt Module mit vertauschtem GND und VCC. Aufdruck vergleichen, bevor es gesteckt wird.'] })
  }
  if (x.has('sd')) {
    add(sdBlock(), 'Speicherkarte für Messwerte')
    signals.push({ signal: 'SD_CS', why: 'SPI: Auswahl der Karte', need: 'out' }, { signal: 'SD_MOSI', why: 'SPI: Daten zur Karte', need: 'out' }, { signal: 'SD_SCK', why: 'SPI: Takt', need: 'out' }, { signal: 'SD_MISO', why: 'SPI: Daten von der Karte', need: 'in' })
    decisions.push({ topic: 'Speicherkarte', choice: 'Halter für microSD-Karten (Molex 104031-0811) an SPI, Pull-ups 10 kΩ', why: `SPI braucht vier Pins und läuft am ${MC || 'Controller'} auf beliebigen freien Pins${moduleMcu ? ' (über PIO oder in Software)' : ''}.`, alternatives: ['4-Bit-SDIO für höhere Datenrate (nur mit festen Pins)'], risks: ['Karten ziehen beim Schreiben bis 0,2 A (Richtwert).', 'Ohne Kartenerkennung: Die Firmware merkt erst beim Zugriff, ob eine Karte steckt.'] })
  }
  if (x.has('rfid')) {
    add(rfidBlock(req.rfidPins), 'Anschluss für das Lesemodul')
    signals.push({ signal: 'RFID_NSS', why: 'SPI: Auswahl des Lesemoduls', need: 'out' }, { signal: 'RFID_SCK', why: 'SPI: Takt', need: 'out' }, { signal: 'RFID_MOSI', why: 'SPI: Daten zum Lesemodul', need: 'out' }, { signal: 'RFID_MISO', why: 'SPI: Daten vom Lesemodul', need: 'in' }, { signal: 'RFID_RST', why: 'setzt das Lesemodul zurück (Low)', need: 'out' })
    decisions.push({ topic: 'RFID/NFC', choice: 'Stiftleiste 8-polig für ein Lesemodul mit MFRC522 (RC522) an SPI, 3,3 V', why: 'Das fertige Modul bringt Antenne und Abgleich mit; es sitzt abgesetzt an einer Stelle ohne Metall. Es liest 13,56-MHz-Karten nach ISO 14443 A.', alternatives: ['PN532-Modul am I²C-Stecker, wenn auch NFC mit dem Handy gebraucht wird', 'Leser-IC mit eigener Leiterplattenantenne – braucht Abgleich am Muster, nicht im Baukasten'], risks: ['Die Reihenfolge der Stifte ist je nach Modul verschieden: nach Aufdruck verdrahten.', 'Die Kennung einer einfachen Karte lässt sich kopieren – für eine Haustür allein kein sicherer Schlüssel.'] })
  }
  if (x.has('pixel')) {
    if (five) {
      const n = req.counts.pixel, leds = ledsFor(req.counts), outs = Math.min(req.counts.strip ?? 1, STRIP_MAX), cap = source === 'dc' && five === IN ? PIXEL_DIRECT_A : source === 'dc' && five === '+5V' ? BUCK_HV.amps - (moduleMcu ? 1 : 0) : PIXEL_A, need = req.pixelCurrent ?? leds * PIXEL_MA / 1000, amps = Math.min(need, cap)
      if (req.pixelCurrent && need > cap) stop(`LED-Streifen: ${de(need)} A bei 5 V liefert die Platine ${five !== IN ? 'über ihren Regler' : source === 'usb' ? 'aus USB' : 'über ihre Klemme'} nicht (höchstens ${de(cap)} A).`)
      // je Streifen ein eigener Datenpin, Pegelwandler, Serienwiderstand und eine eigene Klemme; der Strom teilt sich gleich auf
      for (let k = 1; k <= outs; k++) {
        const i = outs > 1 ? String(k) : '', data = `LED_DATA${i}`
        add(ledStripBlock(), `Pegelwandler für das Datensignal${i && ` von Streifen ${i}`}`, { '+5V': five, PIX_IN: `PIXEL${i}`, ...(i ? { LED_DATA: data } : {}) })
        add(connectorBlock(`j_pixel${i}`, `LED-Streifen${i && ` ${i}`}`, 'terminal', [five, data, 'GND'], ['Pin 1 = 5 V, Pin 2 = Daten (DIN des Streifens), Pin 3 = Masse.'], amps / outs), `Anschluss des Streifens${i && ` ${i}`}`)
      }
      const buffer = bulkFor(5.5, five)
      if (buffer) add(loadCapBlock(buffer), 'Puffer für die Stromsprünge des Streifens', { V_LOAD: five })
      for (let k = 1; k <= outs; k++) signals.push({ signal: outs > 1 ? `PIXEL${k}` : 'PIXEL', why: `Datensignal für ${outs > 1 ? `Streifen ${k}` : 'die adressierbaren LEDs'}`, need: 'out' })
      // die 0,5 A der Schiene sind nur eine Reserve für ungenannte Verbraucher: Sie weicht, wenn der genannte Streifen den Regler ausfüllt
      const base = currents[five] ?? 0
      if (five === IN) pixelIn = amps; else currents[five] = base <= 0.5 ? Math.max(amps, Math.min(BUCK_HV.amps, base + amps)) : base + amps
      decisions.push({ topic: 'LED-Streifen', choice: outs > 1 ? `${outs} Datenausgänge, jeder mit eigenem Pin, Pegelwandler SN74AHCT1G125, 330 Ω und Klemme 5 V / Daten / Masse, zusammen ausgelegt für ${de(amps)} A (je Klemme ${de(amps / outs)} A)` : `Datenausgang mit Pegelwandler SN74AHCT1G125 und 330 Ω, Klemme 5 V / Daten / Masse, ausgelegt für ${de(amps)} A`, why: `WS2812B verlangt an 5 V mindestens 3,5 V für High; 3,3 V reichen nicht sicher. ${req.pixelCurrent ? `${outs > 1 ? 'Die Streifen ziehen' : 'Der Streifen zieht'} laut Wunsch ${de(need)} A.` : `${n ? `${n} LEDs${outs > 1 ? ' an allen Streifen' : ''}` : `Ohne Angabe gerechnet mit ${leds} LEDs (geschätzt), sie`} ziehen bei vollem Weiß rund ${de(need)} A (${PIXEL_MA} mA je LED, Richtwert).`}${cap === PIXEL_DIRECT_A ? ' Der Strom kommt ohne Regler direkt aus dem 5-V-Netzteil.' : ''}`, alternatives: ['LEDs mit eigener 5-V-Einspeisung, von der Platine nur Daten und Masse'], risks: [...(outs > 1 ? ['Der Strom ist zu gleichen Teilen auf die Klemmen gerechnet: Hängt deutlich mehr an einem Streifen, diesen selbst einspeisen.'] : []), ...(outs > 2 && (req.mcu === 'esp32c3' || req.mcu === 'esp32c6') ? [`Der ${MC} hat nur zwei RMT-Sendekanäle (Espressif ESP-IDF, soc_caps.h): Ab dem dritten Streifen gibt die Firmware die Daten nacheinander oder über SPI aus.`] : []), ...(source === 'usb' && five === IN ? ['Kein großer Elko an der USB-Buchse: Erlaubt sind beim Einstecken höchstens 10 µF (USB 2.0, 7.2.4.1). Einen Elko am Streifen erst mit eigenem 5-V-Netzteil setzen, sonst kann die USB-Quelle abschalten.'] : []), ...(need > cap ? [`${de(need)} A trägt die 5-V-Versorgung der Platine nicht: Helligkeit in der Firmware auf rund ${Math.floor(cap / need * 100)} % begrenzen oder den Streifen selbst einspeisen und die Klemme nur für Daten und Masse nutzen.`] : []), ...(source === 'usb' ? ['Der USB-Anschluss muss den Strom liefern: Ein PC gibt oft nur 0,5 A.'] : [])] })
      if (need > cap && !req.pixelCurrent) warnings.push(`LED-Streifen: ${leds} LEDs ziehen bei vollem Weiß rund ${de(need)} A, die Platine liefert ${de(cap)} A – Helligkeit begrenzen${cap < PIXEL_DIRECT_A ? ', ein 5-V-Netzteil an der Klemme nehmen (bis ' + de(PIXEL_DIRECT_A) + ' A)' : ''} oder den Streifen selbst einspeisen.`)
    } else stop('Adressierbare LEDs brauchen 5 V – aus dieser Versorgung gibt es im Baukasten keine.')
  }
  const [drvMin, drvMax] = LIMITS.drv8833
  const inDrv = (lo: number, hi: number) => !!motorDriver(lo, hi, source === 'dc')
  const mvReq = req.motorVoltage
  if (f.has('motor') && req.counts.motor > 0 && mvReq !== undefined && !motorDriver(mvReq, mvReq, true)) {
    // Der DRV8833 verträgt an VM höchstens 10,8 V (absolut 11,8 V). Eine passende Versorgung lässt sich hier nicht ehrlich
    // erzeugen (der Baukasten hat keinen einstellbaren Regler; 5 V aus dem AP63205 wären nicht die gewünschte Spannung) –
    // also kein Treiber, keine Motorklemmen, keine Steuerpins. Der Nutzer entscheidet über Treiber oder Spannung.
    const why = mvReq > drvMax ? `über den ${LIMITS.motorVmax} V, für die der Baukasten den DRV8871 auslegt` : `unter den ${de(drvMin)} V, die der DRV8833 braucht`
    stop(`Motortreiber nicht eingesetzt: ${de(mvReq)} V Motorspannung liegen ${why} – es wird keiner eingesetzt. Einen externen Treiber wählen oder die Motorspannung auf ${de(drvMin)}–${LIMITS.motorVmax} V ändern.`)
    decisions.push({
      topic: 'Motoren', choice: `Kein Motortreiber eingesetzt – ${de(mvReq)} V passen zu keinem Treiber im Baukasten (${de(drvMin)}–${LIMITS.motorVmax} V)`,
      why: `Im Baukasten sind DRV8833 (bis ${de(drvMax)} V) und DRV8871 (ausgelegt bis ${LIMITS.motorVmax} V, weil die TVS der Klemme sonst über seinen 50 V klemmt). Lieber keine Motorstufe als eine, die beim ersten Einschalten ausfällt.`,
      alternatives: ['Externer Motortreiber für diese Spannung, angesteuert über freie Pins', `Motoren für ${de(drvMin)}–${LIMITS.motorVmax} V wählen`],
      risks: [`Ohne Entscheidung fehlt die Motorstufe ganz – ${req.counts.motor} Motor${req.counts.motor > 1 ? 'en' : ''} gewünscht, keiner angeschlossen.`]
    })
  } else if (f.has('motor') && req.counts.motor > 0) {
    const n = Math.min(req.counts.motor, 4), mv = mvReq
    // Motorspannung: aus dem Eingang, wenn er passt; 5 V von der 5-V-Schiene; sonst eigene Klemme. In jedem Zweig liegt
    // VM nachweislich im Bereich eines Treibers – der Eingang wird nur genommen, wenn sein ganzer Bereich hineinpasst.
    let vmot = 'VMOT', vmotWhy = '', mLo = inMin, mHi = inMax, atTerm = source === 'dc'
    const single = req.motorDrive === 'single', mAmps = Math.max(req.motorCurrent ?? 0, single ? 1 : 1.5), run = motorRunAmps(req)
    if (onCell && (mv === undefined || mv <= 4.5)) { vmot = 'VBAT'; mLo = LIMITS.cell[0]; mHi = LIMITS.cell[1]; vmotWhy = 'direkt aus der Zelle, hinter dem Verpolschutz (VBAT, 3,0–4,2 V)' }
    else if ((mv === undefined || (mv >= inMin - 0.5 && mv <= inMax + 0.5)) && inDrv(inMin, inMax)) { vmot = IN; vmotWhy = `aus ${IN} hinter dem Verpolschutz (${de(inMin)}–${de(inMax)} V)` }
    else if (mv !== undefined && Math.abs(mv - 5) < 0.3 && five && (five === IN || mAmps * n + (currents[five] ?? 0) + (moduleMcu ? 1 : 0) <= BUCK_HV.amps)) {   // ein Steckmodul hängt mit bis zu 1 A an derselben Schiene; reicht der Regler nicht, bekommen die Motoren ihre eigene Klemme
      vmot = five; mLo = mHi = 5; atTerm = false; vmotWhy = `aus der 5-V-Schiene ${five}` }
    else {
      // geregeltes Netzteil ±5 %; ohne Angabe nur ein Platzhalter – der Plan hält dann unten an. Eigene Klemme heißt eigener Schutz:
      // Verpolt oder mit Spitzen auf der Leitung wären sonst die Treiber hin
      const u = mv ?? 6; mLo = u * 0.95; mHi = u * 1.05; atTerm = true
      const mRev = revpolDesign(mLo, mHi, mAmps * n)
      add(connectorBlock('j_vmot', 'Motorversorgung', 'terminal', ['VMOT_RAW', 'GND'], [`Eigene Motorversorgung ${de(u)} V; Masse gemeinsam mit der Schaltung.`], mAmps * n), 'Getrennte Motorversorgung')
      if (pickTvs(mHi)) add(tvsBlock(mHi), 'TVS-Diode an der Klemme der Motorversorgung', { VIN_RAW: 'VMOT_RAW' })
      add(revpolBlock(mRev), 'Verpolschutz der Motorversorgung', { VIN_RAW: 'VMOT_RAW', VIN: 'VMOT' })
      if (mRev.problem) stop('Motorversorgung: ' + mRev.problem)
      currents.VMOT_RAW = mAmps * n
      vmotWhy = 'über eine eigene Klemme (VMOT) mit TVS und Verpolschutz, weil der Eingang nicht zur Motorspannung passt'
      const text = `Die Motoren brauchen eine eigene Versorgung an der Klemme VMOT${mv !== undefined ? ` (${de(mv)} V)` : ''}.`
      // ohne Angabe der Motorspannung ist die Versorgung an der Klemme eine offene Entscheidung
      if (mv === undefined) stop(text + ' Die Motorspannung ist nicht angegeben.'); else warnings.push(text)
    }
    const drv = motorDriver(mLo, mHi, atTerm, single ? 0 : mAmps, run) ?? motorDriver(mLo, mHi, atTerm) ?? 'drv8833'
    // Zwei Motoren teilen sich einen DRV8833 nur, solange er mit beiden Dauerströmen unter 130 °C bleibt
    const perChip = driverTemp('drv8833', run, 2) <= T_JUNCTION ? 2 : 1, chips = Math.ceil(n / perChip)
    if (single) for (let m = 1; m <= n; m++) {
      add(brushedBlock(mAmps, mHi), `Schalter für Motor ${m}`, { SW_IN: `M${m}_PWM`, LOAD_N: `M${m}_N`, V_LOAD: vmot })
      add(connectorBlock(`j_m${m}`, `Motor ${m}`, 'header', [vmot, `M${m}_N`], ['Pin 1 = Plus des Motors, Pin 2 = geschaltetes Minus.']), `Anschluss Motor ${m}`)
      signals.push({ signal: `M${m}_PWM`, why: `Motor ${m}: PWM regelt die Drehzahl, Low = aus`, need: 'pwm' })
      currents[`M${m}_N`] = mAmps
    } else if (drv === 'vnh5019') {
      for (let m = 1; m <= n; m++) {
        add(motorBigBlock(), `H-Brücke für Motor ${m}`, { VMOT: vmot, IN1: `M${m}_IN1`, IN2: `M${m}_IN2`, PWM: `M${m}_PWM`, FAULT: 'MOT_FAULT', OUT1: `M${m}_OUT1`, OUT2: `M${m}_OUT2` })
        add(connectorBlock(`j_m${m}`, `Motor ${m}`, 'terminal', [`M${m}_OUT1`, `M${m}_OUT2`], [], mAmps), `Anschluss Motor ${m}`)
        signals.push({ signal: `M${m}_PWM`, why: `Motor ${m}: PWM regelt die Drehzahl (bis 20 kHz), Low = aus`, need: 'pwm' }, { signal: `M${m}_IN1`, why: `Motor ${m}: Richtung, Eingang 1`, need: 'out' }, { signal: `M${m}_IN2`, why: `Motor ${m}: Richtung, Eingang 2`, need: 'out' })
        currents[`M${m}_OUT1`] = mAmps; currents[`M${m}_OUT2`] = mAmps
      }
      signals.push({ signal: 'MOT_FAULT', why: 'Fehlermeldung der Motortreiber, Low = Fehler (Pull-up auf der Platine)', need: 'in' })
    } else if (drv === 'drv8871') for (let m = 1; m <= n; m++) {
      add(motorHvBlock(), `H-Brücke für Motor ${m}`, { VMOT: vmot, IN1: `M${m}_IN1`, IN2: `M${m}_IN2`, OUT1: `M${m}_OUT1`, OUT2: `M${m}_OUT2` })
      add(connectorBlock(`j_m${m}`, `Motor ${m}`, 'terminal', [`M${m}_OUT1`, `M${m}_OUT2`]), `Anschluss Motor ${m}`)
      signals.push({ signal: `M${m}_IN1`, why: `Motor ${m} Eingang 1 (PWM: Drehzahl, mit IN2 die Richtung)`, need: 'pwm' }, { signal: `M${m}_IN2`, why: `Motor ${m} Eingang 2`, need: 'pwm' })
      currents[`M${m}_OUT1`] = 2.2; currents[`M${m}_OUT2`] = 2.2 // bis zur Strombegrenzung des Treibers (64 kV / 30 kΩ)
    } else for (let a = 1; a <= n; a += perChip) {
      const b = a + 1, two = perChip === 2 && b <= n
      // SLEEP und FAULT teilen sich alle Treiber: ein Freigabe-Pin, Open-Drain-Fehler verdrahtet-ODER – spart GPIOs
      const rename: Record<string, string> = { VMOT: vmot, AIN1: `M${a}_IN1`, AIN2: `M${a}_IN2`, AOUT1: `M${a}_OUT1`, AOUT2: `M${a}_OUT2` }
      // Die Ausgänge liegen am DRV8833 in der Folge AO1, AO2, BO2, BO1: Beim zweiten Motor sind Ein- und Ausgang gemeinsam
      // getauscht. Die Brücke ist symmetrisch, also bleiben Klemme und Drehrichtung gleich, nur kreuzen sich die Leitungen nicht.
      if (two) Object.assign(rename, { BIN1: `M${b}_IN2`, BIN2: `M${b}_IN1`, BOUT1: `M${b}_OUT2`, BOUT2: `M${b}_OUT1` })
      add(two ? blk('motor') : motorSingle(), two ? `H-Brücken für Motor ${a} und ${b}` : `H-Brücke für Motor ${a}`, rename)
      for (const m of two ? [a, b] : [a]) {
        add(connectorBlock(`j_m${m}`, `Motor ${m}`, 'terminal', [`M${m}_OUT1`, `M${m}_OUT2`]), `Anschluss Motor ${m}`)
        signals.push({ signal: `M${m}_IN1`, why: `Motor ${m} Eingang 1 (PWM: Drehzahl, mit IN2 die Richtung)`, need: 'pwm' }, { signal: `M${m}_IN2`, why: `Motor ${m} Eingang 2`, need: 'pwm' })
        currents[`M${m}_OUT1`] = 1.5; currents[`M${m}_OUT2`] = 1.5
      }
    }
    const mcap = single || drv !== 'drv8833' ? bulkFor(mHi, vmot) : undefined
    if (mcap) add(loadCapBlock(mcap), `Pufferkondensator der Motorversorgung ${vmot}`, { V_LOAD: vmot })
    if (!single && drv === 'drv8833') {
      if (want3) add(faultPullBlock(), 'Hält die Fehlermeldung der Motortreiber auf High')
      signals.push({ signal: 'MOT_SLEEP', why: 'High schaltet die Motortreiber ein (intern nach Masse gezogen = aus beim Start)', need: 'out' }, { signal: 'MOT_FAULT', why: `Fehlermeldung Open-Drain, Low = Fehler${want3 ? ' (Pull-up auf der Platine)' : '; internen Pull-up des GPIO einschalten'}`, need: want3 ? 'in' : 'inpu' })
    }
    if (vmot === 'VBAT') motorOnCell = mAmps * n; else if (vmot === IN) motorOnIn = mAmps * n; else currents[vmot] = (vmot === 'VMOT' ? 0 : currents[vmot] ?? 0) + mAmps * n
    const meant = !req.motorCurrent || single ? '' : req.motorRun !== undefined ? ` Gerechnet mit ${de(run)} A Dauerstrom${req.motorPeak ? ` und ${de(req.motorPeak)} A beim Anlaufen` : ''}.` : req.motorPeak !== undefined ? ` Die ${de(req.motorPeak)} A gelten als Anlaufstrom, dauernd sind höchstens ${de(run)} A angenommen.` : ` Ob ${de(req.motorCurrent)} A dauernd oder nur beim Anlaufen fließen, sagt der Wunsch nicht: gerechnet als Dauerstrom.`
    decisions.push(single ? {
      topic: 'Motoren', choice: `${n} × N-MOSFET mit Freilaufdiode für ${n} kleine Bürstenmotoren in einer Drehrichtung, bis ${de(mAmps)} A je Motor, ${vmotWhy}`,
      why: `Propeller laufen nur in einer Richtung: Ein Schalter je Motor genügt, verliert weniger als eine H-Brücke und braucht einen PWM-Pin. Motoren, Freilaufdioden und Schalter liegen hinter dem Verpolschutz – davor wäre ein verpolter Akku über Freilauf- und Body-Dioden kurzgeschlossen. 4,7 kΩ an jedem Gate halten die Motoren beim Start aus.`,
      alternatives: ['Bürstenlose Motoren mit fertigen Reglern (ESC): von der Platine nur Steuersignale'],
      risks: ['Anlauf- und Blockierstrom des Motors am Datenblatt prüfen: Ein blockierter Propeller zieht ein Vielfaches des Laufstroms; die Firmware muss dann abschalten.', 'Ob der Schub zum Fliegen reicht, prüft BoardLab nicht.', 'Je Motor 100 nF direkt an die Bürsten.']
    } : drv === 'vnh5019' ? {
      topic: 'Motoren', choice: `${n} × VNH5019A (H-Brücke für 12 V, ausgelegt für ${de(mAmps)} A je Motor), Motorspannung ${vmotWhy}`,
      why: `${run > DRV8871.amps ? `${de(run)} A dauernd machen DRV8833 und DRV8871 zu heiß (DRV8871 gerechnet ${driverTemp('drv8871', run)} °C)` : 'Über 2 A beim Anlaufen reichen DRV8833 und DRV8871 nicht'}.${meant} Der VNH5019A hat zusammen höchstens ${de((VNH5019.rdsHigh + VNH5019.rdsLow) * 1000, 0)} mΩ (heiß) und verliert bei ${de(mAmps)} A rund ${de((VNH5019.rdsHigh + VNH5019.rdsLow) * mAmps * mAmps)} W; er schützt sich bei Übertemperatur, Kurzschluss sowie Unter- und Überspannung. Gerechnet ${driverTemp('vnh5019', run)} °C bei 40 °C Umgebung.`,
      alternatives: ['MOSFET-Brücke mit Gate-Treiber für 24 V oder mehr Strom – nicht im Baukasten', 'Fertiges Motortreiber-Modul an den Steuersignalen'],
      risks: [`Mehr als ${VNH5019.amps} A dauernd nur mit Kühlung; jede Kühlfläche braucht rund 4 cm² Kupfer.`, 'Keine einstellbare Strombegrenzung: Der Treiber begrenzt erst ab 30–70 A. Sicherung passend zum Motor vorsehen.', 'Bremst der Motor, speist er zurück: Das Netzteil muss das vertragen, sonst schaltet der Treiber bei 24–30 V ab.', 'Bürstenmotoren stören: 100 nF direkt an die Motorklemmen.']
    } : drv === 'drv8871' ? {
      topic: 'Motoren', choice: `${n} × DRV8871 (H-Brücke 6,5–45 V, ${de(DRV8871.amps)} A dauernd, Begrenzung bei 2,1 A), Motorspannung ${vmotWhy}`,
      why: `Je Motor eine H-Brücke: Drehrichtung über IN1/IN2, Drehzahl per PWM. Die TVS an der Klemme klemmt erst bei rund ${de(surgeVolts(mHi), 0)} V – der kleinere DRV8833 verträgt nur 10,8 V. Der DRV8871 begrenzt den Anlaufstrom selbst und schaltet bei Kurzschluss, Übertemperatur und Unterspannung ab.${meant}${run ? ` Gerechnet ${driverTemp('drv8871', run)} °C bei ${de(run)} A dauernd und 40 °C Umgebung.` : ''}`,
      alternatives: ['DRV8833 (zwei Motoren je Baustein) an einer geregelten 5-V-Schiene', 'VNH5019A bis 8 A, nur für 12-V-Motoren (Strom je Motor angeben)'],
      risks: [...(mAmps > DRV8871.amps ? [`${de(mAmps)} A nur beim Anlaufen: Die Begrenzung greift bei rund 2 A. Zieht der Motor mehr als ${de(DRV8871.amps)} A dauernd, wird der Treiber zu heiß – dann den Dauerstrom angeben (VNH5019A, nur 12 V).`] : []), `Dauerstrom ${de(DRV8871.amps)} A bei gut angebundenem Wärmepad (Vias zur Unterseite); mehr Strom schaltet thermisch ab.`, 'Beim Start stehen beide Eingänge auf Low (interne Pull-downs): Motor im Leerlauf.', 'Bürstenmotoren stören: 100 nF direkt an die Motorklemmen.']
    } : {
      topic: 'Motoren', choice: `${chips} × DRV8833 (zwei H-Brücken, 1,5 A je Kanal, 2,7–10,8 V) für ${n} DC-Motor${n > 1 ? 'en' : ''}, Motorspannung ${vmotWhy}`,
      why: `Je Motor eine H-Brücke: Drehrichtung über IN1/IN2, Drehzahl per PWM. Der DRV8833 schützt sich selbst bei Unterspannung, Übertemperatur und Überstrom und meldet das über nFAULT.${meant}${run ? ` Gerechnet ${driverTemp('drv8833', run, perChip)} °C bei 40 °C Umgebung${perChip === 1 && n > 1 ? '; zu zweit an einem Baustein wäre er zu heiß' : ''}.` : ''}`,
      alternatives: ['DRV8871 (bis 45 V, 3,6 A, ein Motor) für 12/24-V-Motoren', 'TB6612FNG (bis 15 V, 1,2 A je Kanal)'],
      risks: ['Ohne Messwiderstände an AISEN/BISEN gibt es keine einstellbare Strombegrenzung – Anlauf- und Blockierstrom des Motors gegen 2 A Spitze prüfen.', 'Das Wärmepad flächig an Masse mit Vias zur Unterseite, sonst schaltet der Treiber thermisch ab.', 'Bürstenmotoren stören: 100 nF direkt an die Motorklemmen.']
    })
  }
  if (req.esc) {
    for (let k = 1; k <= req.esc; k++) {
      if (!blocks.some(b => b.block.id === `j_esc${k}`)) add(escPlugBlock(k), `Anschluss für Regler ${k}`)
      signals.push({ signal: `ESC${k}`, why: `Regler ${k}: Steuersignal (PWM 1–2 ms oder DShot), beim Start Low`, need: 'pwm' })
    }
    add(escPullBlock(req.esc), 'Halten die Regler still, solange der Controller startet')
    if (req.board.frame) warnings.push('Der Rahmen mit Armen entsteht nur mit Bürstenmotoren und Schaltern auf der Platine – mit fertigen Reglern wird die Platine rechteckig.')
    decisions.push({
      topic: 'Bürstenlose Motoren', choice: `${req.esc} Anschlüsse für fertige Regler (ESC), je 3-polig: Signal, +5 V ${req.escBec ? '(nur an ESC 1 verbunden: Sein BEC speist die Platine)' : '(nicht verbunden)'}, Masse`,
      why: 'Ein fertiger Regler übernimmt Leistungsstufe, Kommutierung und Schutz. Die Platine gibt das Steuersignal mit 3,3 V aus; 10 kΩ nach Masse halten es beim Start ruhig. Üblich sind Impulse von 1 bis 2 ms (50–490 Hz) oder digital DShot 150/300/600 (Richtwerte, die Firmware legt das Protokoll fest).',
      alternatives: ['4-in-1-ESC mit Sammelstecker: Belegung nach dessen Blatt auf die vier Signale verdrahten'],
      risks: ['Der Akku wird nicht über die Platine verteilt: Strom und Kabelquerschnitt hängen von Motor, Propeller und Regler ab und sind nicht genannt. Die ESC direkt oder über eine Verteilerplatine an den Akku anschließen, Sicherung oder Stecker dafür auslegen.', 'Ob der Regler 3,3 V sicher als High erkennt, steht im Blatt des gewählten Typs; sonst einen Pegelwandler (74AHCT1G125) dazwischensetzen.', 'Signalleitung und Masse zusammen führen, nicht neben den Motorleitungen.']
    })
  }
  if (relay && req.counts.load > 0) {
    const n = req.counts.load, t = relay.type, rail = relay.rail === 'in' ? IN : relay.rail === '5V' ? five || '+5V' : '+3V3', amps = req.relayAmps!
    for (let k = 1; k <= n; k++) {
      add(relayBlock(relay), `Relais ${k} auf der Platine`, { REL_IN: `RELAY${k}`, V_COIL: rail, REL_COM: `REL${k}_COM`, REL_NO: `REL${k}_NO`, REL_NC: `REL${k}_NC` })
      add(connectorBlock(`j_rel${k}`, `Relaiskontakt ${k}`, 'terminal', t.type === 'signal' ? [`REL${k}_COM`, `REL${k}_NO`, `REL${k}_NC`] : [`REL${k}_NO`, `REL${k}_COM`, `REL${k}_NC`], [`Potentialfreier Wechsler: NO schließt, NC öffnet, wenn das Relais anzieht. Nur Kleinspannung bis ${CONTACT_VMAX} V.`], amps), `Kontakte von Relais ${k}`)
      signals.push({ signal: `RELAY${k}`, why: `Relais ${k}: High = angezogen; 4,7 kΩ halten es beim Start aus`, need: 'out' })
    }
    if (rail === '+5V') currents['+5V'] = (currents['+5V'] ?? 0) + iRelay
    decisions.push({
      topic: 'Relais', choice: `${n} × ${relay.coil.value} (Wechsler, ausgelegt für ${de(amps, 2)} A bei höchstens ${CONTACT_VMAX} V Gleichspannung), Spule ${relay.coil.v} V an ${rail}, je eine 3-polige Klemme (NO, COM, NC)`,
      why: `Der Kontakt ist potentialfrei: Er hat keine Verbindung zur Schaltung und kann einen Tastereingang oder einen fremden Stromkreis schließen. ${t.type === 'signal' ? 'Das Signalrelais hat Goldkontakte und schaltet auch die wenigen Milliampere eines Tastereingangs sicher.' : `Das Leistungsrelais schaltet ohmsch bis ${de(t.amps)} A, Spulen und Motoren bis ${de(t.inductive)} A.`} Je Spule ${de(relay.amps * 1000, 0)} mA mit Anzeige; ein N-MOSFET mit Freilaufdiode treibt sie vom 3,3-V-Pin.`,
      alternatives: ['Lastausgang mit externem Relais auf der Hutschiene – nötig, sobald Netzspannung geschaltet wird', 'Halbleiterrelais (Photo-MOS) für viele Schaltspiele – nicht im Baukasten'],
      risks: [`Keine Netzspannung an diese Klemmen: Abstände (${de(RELAY_GAP)} mm) und Relais sind nur für Kleinspannung ausgelegt.`, 'Eine geschaltete Spule oder ein Motor braucht eine Freilaufdiode direkt an der Last, sonst brennt der Kontakt ab.', ...(t.type === 'power' ? ['Leistungskontakte brauchen etwas Strom: Unter rund 100 mA (Richtwert) kann der Kontakt mit der Zeit unsicher werden – für Tastereingänge das Signalrelais wählen (Kontaktstrom bis 1 A angeben).'] : []), 'Kontakte sind nicht abgesichert: Sicherung im geschalteten Stromkreis vorsehen.', `Werte: ${t.source}.`]
    })
  }
  if (f.has('load') && !relay && req.counts.load > 0) {
    const lc = req.loadCurrent ?? 0.5
    const count = req.counts.load, high = req.switchSide === 'high' && LOAD_SWITCH.high, pwm = !!req.pwm
    const kind = loadKind(req.summary), relay = /relais|relay/i.test(req.summary)
    // PWM an ohmscher Last: Die Zuleitung zur Last hat Induktivität – beim schnellen Abschalten entsteht daran eine
    // Spitze. Deshalb bekommt auch die ohmsche Last eine Freilaufdiode, sobald getaktet wird.
    const lead = kind === 'resistive' && pwm
    const dkind = lead ? 'unknown' as const : kind
    const diode = dkind === 'resistive' ? undefined : flybackDiode(lc, surge, pwm)
    // Alle Lasten hängen hinter dem Verpolschutz: Davor wären Body- und Freilaufdioden bei verpolter Zuleitung ein Kurzschluss
    const SRC = onCell ? 'VBAT' : IN
    const term = terminalFor(lc)
    const lowFet = lowsideFet(inMax, lc, inMin)
    const hs = high ? highSideDesign(inMin, inMax, lc, pwm) : undefined
    for (let k = 1; k <= count; k++) {
      if (hs) {
        add(highsideBlock(hs, lc, dkind), `Lastausgang ${k} (Plus geschaltet, bis ${de(lc)} A)`, { SW_IN: `LOAD${k}`, LOAD_P: `LOAD${k}_P`, V_LOAD: SRC })
        add(connectorBlock(`j_load${k}`, `Last ${k}`, 'terminal', [`LOAD${k}_P`, 'GND'], ['Pin 1 = geschaltetes Plus der Last, Pin 2 = Masse (gemeinsam für alle Lasten).'], lc), `Anschluss Last ${k}`)
        signals.push({ signal: `LOAD${k}`, why: `Lastausgang ${k}: High = ein${pwm ? ' (PWM)' : ''}; 4,7 kΩ am Eingang halten den Ausgang beim Start aus`, need: pwm ? 'pwm' : 'out' })
        currents[`LOAD${k}_P`] = lc
      } else {
        add(lowsideBlock(lc, dkind, inMax, pwm, inMin), `Lastausgang ${k} (bis ${de(lc)} A)`, { SW_IN: `LOAD${k}`, LOAD_N: `LOAD${k}_N`, V_LOAD: SRC })
        add(connectorBlock(`j_load${k}`, `Last ${k}`, 'terminal', [SRC, `LOAD${k}_N`], ['Pin 1 = Plus der Last (Eingangsspannung), Pin 2 = geschaltetes Minus.'], lc), `Anschluss Last ${k}`)
        signals.push({ signal: `LOAD${k}`, why: `Lastausgang ${k}: High = ein; 4,7 kΩ halten den MOSFET beim Start aus`, need: pwm ? 'pwm' : 'out' })
        currents[`LOAD${k}_N`] = lc
      }
    }
    // PWM: Pufferkondensator an der Lastversorgung dicht am Leistungsteil – sonst muss die Zuleitung jeden Stromsprung
    // liefern (Spannungseinbrüche, Störungen). Elko 6,3 × 7,7 mm, Nennspannung mit mindestens 25 % Reserve.
    const cap = pwm ? bulkFor(inMax, SRC) : undefined
    if (cap) add(loadCapBlock(cap), `Pufferkondensator für die getakteten Lasten an ${SRC}`, { V_LOAD: SRC })
    const capRisk = !pwm ? [] : cap
      ? [`Pufferkondensator ${cap.value} (Elko ${cap.size}) an ${SRC}: Richtwert, nicht aus Leitungslänge und Laststrom gerechnet – bei langer Zuleitung oder mehr als rund ${de(Math.max(1, Math.round(cap.uf / 100)))} A getaktetem Strom einen größeren Elko mit kleinem ESR an die Eingangsklemme setzen. Pluspol = Pad 1 (Markierung im Bestückungsdruck).`]
      : source === 'usb' ? [`Kein Pufferkondensator an ${SRC}: USB erlaubt beim Einstecken höchstens 10 µF. Für getaktete Lasten ist ein eigenes Netzteil an der Klemme besser.`]
      : [`Kein Pufferkondensator an ${SRC}: Für ${de(inMax)} V gibt es im Baukasten keinen Elko mit genug Spannungsreserve – bei PWM einen Elko (Nennspannung mindestens ${de(Math.ceil(inMax * 1.25))} V, kleiner ESR) dicht an die Eingangsklemme setzen.`]
    const diodeRisk = diode ? [`Die ${diode.type} sperrt bis ${diode.vrrm} V – bei ${de(inMax)} V Lastspannung ${inMax <= diode.vrrm * 0.75 ? 'ausreichend' : 'zu knapp'}.`] : ['Ohne Freilaufdiode: nur für ohmsche Lasten (LED-Streifen, Lampen, Heizung). Kommt eine Spule (Relais, Ventil, Motor) an einen Ausgang, gehört eine Diode direkt an die Last.']
    const diodeHigh = diode && lc > diode.amps ? [lead ? `Die Freilaufdiode ${diode.type} (${diode.amps} A) fängt hier nur die Abschaltspitze der Zuleitung ab (ohmsche Last mit PWM) – dafür genügt sie. Hängt doch eine Spule mit ${de(lc)} A am Ausgang, gehört eine größere Diode direkt an die Last.` : `Induktive Last mit ${de(lc)} A: Die größte Freilaufdiode im Baukasten (${diode.type}) trägt ${diode.amps} A – bei Spulen mit mehr Strom eine größere Diode direkt an die Last setzen.`] : []
    const termText = term.series === TERMINALS[0].series ? '' : ` Klemmen ${term.name} (bis ${de(term.amps)} A je Pol, Leiter bis ${term.wire}).`
    // der Hinweis „ungesichert" wird unten ersetzt, wenn eine PTC im Eingangsschutz die Lasten mit absichert
    if (hs) {
      const vgs = Math.abs(hs.vgsMin - hs.vgsMax) < 0.05 ? de(hs.vgsMin) : `${de(hs.vgsMin)}–${de(hs.vgsMax)}`
      const us = (t: number) => de(t * 1e6, t < 1e-5 ? 1 : 0)
      loadDec = {
        topic: 'Lastausgänge',
        choice: `${count} × High-Side-Schalter mit P-Kanal-MOSFET ${hs.fet.type} (TO-252) ${hs.kind === 'driver' ? `und Gate-Treiber ${GATE_DRIVER.type} für PWM` : `und NPN-Pegelwandler MMBT3904${hs.clamp ? ' mit 10-V-Z-Diode am Gate' : ''}`}${diode ? `, Freilaufdiode ${diode.type}${lead ? ' (wegen PWM, gegen die Abschaltspitze der Zuleitung)' : ''}` : ', ohne Freilaufdiode (ohmsche Last)'}${cap ? `, Pufferkondensator ${cap.value} an ${SRC}` : ''}, je eine 2-polige Klemme (geschaltetes Plus / Masse)`,
        why: `Die Lasten hängen mit Minus an der gemeinsamen Masse, geschaltet wird der Plus aus ${SRC} (${de(inMin)}–${de(inMax)} V). Ein 3,3-V-Pin kann ein Gate auf Eingangsspannung nicht selbst schalten, deshalb sitzt ${hs.kind === 'driver' ? `der invertierende Gate-Treiber ${GATE_DRIVER.type} dazwischen (High am Pin = ein)` : 'ein NPN-Transistor als Pegelwandler dazwischen (High am Pin = ein)'}. ` +
          `Der ${hs.fet.type} (${hs.fet.vds} V) bekommt ${vgs} V zwischen Gate und Source; dafür nennt das Datenblatt höchstens ${de(hs.rds * 1000, 1)} mΩ. ` +
          `Rechnung je Ausgang bei ${de(lc)} A: ${de(lc)}² A² × ${de(hs.rds * 1000, 1)} mΩ × ${de(RDS_HOT)} (Annahme für die heiße Sperrschicht) = ${de(hs.pCond, 2)} W Leitverlust` +
          (pwm ? `, dazu im ungünstigsten Fall ${de(hs.pSw, 2)} W Schaltverlust bei ${F_PWM} Hz (Flanken: ein ${us(hs.tOn)} µs, aus ${us(hs.tOff)} µs)` : '') +
          `${pwm ? `, zusammen ${de(hs.pTot, 2)} W` : ''}. Mit rund ${pfetRth()} K/W (Annahme für rund ${de(COOL_CM2)} cm² Kupfer an der Kühlfahne, so viel legt das automatische Layout etwa an; das Datenblatt nennt ${hs.fet.rthJA} K/W auf 6,5 cm²) erwärmt sich der MOSFET um rund ${de(hs.dT, 0)} K über die Umgebung; zugelassen sind hier ${DT_MAX} K.` +
          (pwm ? ` Die PWM-Frequenz ist mit dieser Beschaltung bis rund ${de(hs.fMax, 0)} Hz sinnvoll (darüber überwiegen die Schaltverluste).${spec?.pwm ? ` ${MC}: ${spec.pwm}` : ''}` : ` Nur zum Ein- und Ausschalten: Das Ausschalten über den Pull-up dauert bis rund ${us(hs.tOff)} µs – für PWM setzt der Plan stattdessen einen Gate-Treiber ein.`) +
          termText,
        alternatives: [`Minus schalten (Low-Side, N-MOSFET): weniger Bauteile, bis ${de(LIMITS.lowsideA)} A je Ausgang, und die Lasten hängen dann gemeinsam an Plus`, 'Fertiger High-Side-Schalter-Baustein mit Strombegrenzung und Diagnose (geschützter High-Side-Schalter) – nicht im Baukasten', 'Relais, wenn Wechselspannung oder potentialfrei geschaltet werden muss (kein PWM)'],
        risks: [
          `Leiterbahnen und Kupferflächen für ${SRC}, LOADn_P und Masse nach ${de(lc)} A je Ausgang auslegen (zusammen bis ${de(lc * count)} A); die Kühlfahne jedes MOSFETs braucht mindestens rund ${de(COOL_CM2)} cm² Kupfer (damit ist gerechnet; nach dem Layout rechnet BoardLab mit der wirklich angelegten Fläche nach), mehr Kupfer bis 6,5 cm² kühlt besser.`,
          ...diodeRisk, ...diodeHigh, ...capRisk,
          `MOSFET-Werte: ${hs.fet.source}.${hs.kind === 'driver' ? ` Gate-Treiber: ${GATE_DRIVER.source}.` : ''}`,
          LOAD_UNFUSED
        ]
      }
    } else {
      loadDec = {
        topic: 'Lastausgänge', choice: `${count} × Low-Side-Schalter ${lowFet.n > 1 ? '2 × ' : ''}${lowFet.type}${lowFet === NFETS.big ? ' (TO-252) mit Gate-Treiber' : ''} ${diode ? `mit Freilaufdiode ${diode.type}${lead ? ' (wegen PWM, gegen die Abschaltspitze der Zuleitung)' : ''}` : 'ohne Freilaufdiode (ohmsche Last)'}${cap ? `, Pufferkondensator ${cap.value} an ${SRC}` : ''}, je eine 2-polige Klemme (${SRC} / geschaltetes Minus)`,
        why: `Die Last${relay ? ' (Relaisspule)' : ''} liegt mit Plus an ${SRC} und wird gegen Masse geschaltet. ${lowFet === NFETS.big ? `Der ${lowFet.type} (${lowFet.vds} V) bekommt seine Gate-Spannung vom Treiber MCP1416, den der 3,3-V-Pin ansteuert (${de(lowFet.rds * 1000)} mΩ).` : `Der ${lowFet.type} (${lowFet.vds} V) schaltet schon mit 2,5 V am Gate durch (höchstens ${de(lowFet.rds * 1000, 0)} mΩ), 3,3 V vom GPIO genügen.`} Bei ${de(lc)} A entstehen höchstens ${de(lc * lc * lowFet.rds * RDS_HOT * 1000, 0)} mW Leitverlust; der Schalter trägt dauernd bis ${de(lowFet.amps)} A (höchstens 130 °C bei 40 °C Umgebung, gerechnet). ${diode ? (lead ? `Die Last ist ohmsch, wird aber mit PWM getaktet: Die ${diode.type} fängt die Abschaltspitze der Zuleitung ab.` : `Die ${diode.type} fängt die Abschaltspitze induktiver Lasten ab.`) : 'Die Last ist ohmsch (keine Spule) – eine Freilaufdiode ist nicht nötig und entfällt.'}` + termText,
        alternatives: [relay ? 'Relais direkt auf die Platine (z. B. HF46F) – bei Netzspannung Kriech- und Luftstrecken einhalten' : 'Relais statt MOSFET, wenn Wechselspannung oder potentialfrei geschaltet werden muss', LOAD_SWITCH.high ? `High-Side-Schalter (P-Kanal-MOSFET ${PFET.type}), wenn die Lasten an gemeinsamer Masse hängen sollen oder mehr als ${de(LIMITS.lowsideA)} A je Ausgang fließen` : 'High-Side-Schalter (P-MOSFET), wenn die Last einseitig an Masse liegen muss – dafür gibt es im Baukasten noch keinen Baustein'],
        risks: [`Leiterbahnen für LOADn_N und ${SRC} nach ${de(lc)} A je Ausgang auslegen.`, ...diodeRisk, ...diodeHigh, ...capRisk, LOAD_UNFUSED]
      }
    }
    decisions.push(loadDec)
  }

  // ----- Ergänzungen -----
  if (x.has('busprotect') && (f.has('can') || f.has('rs485'))) {
    if (f.has('can')) add(busProtectBlock(), 'TVS an CANH/CANL', { L1: 'CANH', L2: 'CANL' })
    if (f.has('rs485')) add(busProtectBlock(), 'TVS an A/B', { L1: 'RS485_A', L2: 'RS485_B' })
    decisions.push({
      topic: 'Busschutz', choice: `TVS-Doppeldiode PSM712 an ${[f.has('can') ? 'CANH/CANL' : '', f.has('rs485') ? 'RS485_A/RS485_B' : ''].filter(Boolean).join(' und ')}`,
      why: 'Busleitungen verlassen das Gehäuse: ESD beim Stecken, Einkopplung von Schaltspitzen auf langen Leitungen. Die PSM712 klemmt asymmetrisch (−7/+12 V) und deckt damit den Gleichtaktbereich von RS-485 ab; sie ist ein JLC-Basic-Teil.',
      alternatives: ['NUP2105L (±24 V) für CAN in 24-V-Fahrzeugen, wo ein Kurzschluss nach Plus möglich ist', 'Isolierter Transceiver (ISO1050, ADM2587E) bei getrennten Massen'],
      risks: ['Die TVS ersetzt keinen Abschluss und keine Gleichtaktdrossel; bei sehr langen Leitungen zusätzlich eine Drossel vorsehen.']
    })
  }
  if (x.has('pwrled') && want3) {
    add(pwrledBlock(), 'Zeigt an, dass die 3,3-V-Versorgung steht')
    decisions.push({ topic: 'Betriebs-LED', choice: 'Rote LED 0603 mit 1 kΩ an +3V3', why: 'Auf einen Blick sehen, ob die Platine versorgt ist – hilft bei der Inbetriebnahme und Fehlersuche vor Ort. Rund 1,3 mA.', alternatives: ['Über einen GPIO schalten, um im Akkubetrieb Strom zu sparen'], risks: ['Dauerstrom 1,3 mA – im Tiefschlafbetrieb mit Akku merklich.'] })
  }
  if (x.has('vsense')) {
    const VM = onCell ? 'VBAT' : IN, vm = onCell ? LIMITS.cell[1] : inMax, name = onCell ? 'VBAT_SENSE' : IN === 'VBUS' ? 'VBUS_SENSE' : 'VIN_SENSE'
    // Der Teiler richtet sich nach dem Analogeingang des gewählten Controllers (ESP8266: nur 0–1,0 V), höchstens 2,5 V am Pin
    const other = mcu && !isS3, vAdc = other ? Math.min(2.5, spec!.adc.vMax) : 2.5
    const dv = pickDivider(vm * 1.15, vAdc)
    add(vsenseBlock(vm, other ? { vAdc, name: MC, range: spec!.adc.text } : undefined), `Misst ${VM} über einen Spannungsteiler`, { VMEAS: VM, SENSE: name })
    signals.push({ signal: name, why: `Spannung von ${VM} geteilt durch ${de(1 / dv.ratio, 2)} (${other ? spec!.adc.text : 'ADC1, 12 dB Dämpfung'})`, adc: true, need: 'adc' })
    // Woher die gemessene Spannung kommt und wie der Teiler daraus entsteht – mit den Zahlen dieses Entwurfs
    const vLo = onCell ? LIMITS.cell[0] : inMin
    const origin = onCell ? 'die Zellspannung der Li-Ion-Zelle an der Akkuklemme' : IN === 'VBUS' ? 'die 5 V der USB-Versorgung' : `die Gleichspannung von der Schraubklemme, hinter ${x.has('protect') ? 'Sicherung/TVS und ' : ''}Verpolschutz`
    const r2Text = dv.r2 >= 1000 ? de(dv.r2 / 1000, 1) + ' kΩ' : dv.r2 + ' Ω'
    const calc = `Gemessen wird ${VM} – ${origin}, im Betrieb ${de(vLo)}–${de(vm)} V. Ausgelegt ist der Teiler auf ${de(vm * 1.15)} V (höchste Spannung + 15 % Reserve); der Analogeingang ${other ? `des ${MC}` : 'des ESP32-S3 (ADC1, 12 dB Dämpfung)'} soll dabei höchstens ${de(vAdc)} V sehen${other ? ` (sein Messbereich: ${spec!.adc.text})` : ''}. ` +
      `R1 = ${de(dv.r1 / 1000, 0)} kΩ (oben, an ${VM}), R2 = ${r2Text} (unten, an Masse): Faktor ${de(dv.ratio, 4)}. Am Pin liegen damit ${de(vLo * dv.ratio, 2)} V bei ${de(vLo)} V, ${de(vm * dv.ratio, 2)} V bei ${de(vm)} V und ${de(vm * 1.15 * dv.ratio, 2)} V bei ${de(vm * 1.15)} V. Die Firmware rechnet zurück mit U = U_Pin × ${de(1 / dv.ratio, 2)}.`
    decisions.push({
      topic: 'Spannungsmessung', choice: `Teiler ${de(dv.r1 / 1000, 0)} kΩ / ${r2Text} mit 100 nF an ${other ? 'einem Analogeingang' : 'einem ADC1-Pin'}, misst ${VM}` + (other ? ` (${de(vm)} V ergeben ${de(vm * dv.ratio, 2)} V am Pin)` : ''),
      why: calc + ' ' + (onCell ? 'Akkustand anzeigen und rechtzeitig abschalten, bevor die Zelle tiefentladen wird oder der ESP32 im Brownout hängt.' : 'Die Firmware erkennt Unterspannung, ein schwaches Netzteil oder Spannungseinbrüche beim Schalten von Lasten und kann warnen oder sicher abschalten.'),
      alternatives: ['Strom- und Spannungsmessung mit INA219/INA226 über I²C (genauer, misst auch den Strom)', 'Externer ADC (ADS1115, 16 Bit), wenn ±1 % nicht reichen'],
      risks: [other ? `Analogeingang des ${MC}: ${spec!.adc.text}. Der Teiler ist auf höchstens ${de(vAdc)} V am Pin bei ${de(vm * 1.15)} V ausgelegt.` : 'ADC1 nutzen – ADC2 ist bei aktivem WLAN nicht verfügbar.', `Der Teiler zieht dauerhaft rund ${de(vm / (dv.r1 + dv.r2) * 1e6, 0)} µA.`]
    })
  }
  const keys = buttonWords(req.summary, x.has('button') ? req.counts.button ?? 1 : 0)
  for (let k = 1; k <= keys.length; k++) {
    add(buttonBlock(keys[k - 1]), `Taster ${k}`, { BTN: `BTN${k}` })
    signals.push({ signal: `BTN${k}`, why: `Taster ${keys[k - 1] === `T${k}` ? k : `${k} (${keys[k - 1]})`}: gedrückt = Low (10 kΩ nach 3,3 V)`, need: 'in' })
  }
  if (x.has('button')) decisions.push({ topic: 'Taster', choice: `${req.counts.button ?? 1} × Taster B3U-1000P gegen Masse mit 10 kΩ und 100 nF`, why: 'Bedienung vor Ort ohne App (Modus wechseln, quittieren, WLAN-Einrichtung starten). Der externe Pull-up hält den Pegel auch, wenn die Firmware den internen nicht einschaltet.', alternatives: ['Ohne Bauteile: interner Pull-up des ESP32 und Entprellung nur in Software', 'Drehgeber mit Taster für Menüs'], risks: ['Taster an die Platinenkante setzen, damit sie im Gehäuse erreichbar sind.'] })
  if (x.has('signal')) {
    const pre = x.has('preamp')
    if (x.has('sma')) add(smaBlock('SIG_IN'), 'Koaxbuchse für das Messsignal')
    else add(connectorBlock('j_sig', 'Signaleingang', 'header', ['SIG_IN', 'GND'], ['Pin 1 = Signal, Pin 2 = Masse.']), 'Anschluss für das Messsignal')
    // Empfindlichkeit und Verstärkung aus denselben Bauteilwerten wie die Bausteine (extras.ts)
    const gain = preampGain(), s1 = signalSensitivity(), sPre = signalSensitivity(gain.loaded)
    if (pre) add(preampBlock(), `Verstärkt kleine Signale rund ${de(gain.loaded, 0)}-fach vor dem Schmitt-Trigger`)
    add(signalBlock(), 'Formt das Signal zu einem sauberen Rechteck für den Impulszähler', pre ? { SIG_IN: 'AMP_OUT' } : {})
    const hwCount = !spec || spec.free.some(p => p.caps.includes('cnt'))
    signals.push({ signal: 'FREQ_IN', why: mcu && !isS3 ? `Rechteck vom Schmitt-Trigger → Zähleingang (${spec!.count})` : 'Rechteck vom Schmitt-Trigger → Impulszähler PCNT (Frequenz = Impulse je Torzeit)', need: hwCount ? 'cnt' : 'in' })
    if (mcu && !req.mcu.startsWith('esp32s3') && !/PCNT/.test(spec!.count)) warnings.push(`Signaleingang am ${MC}: ${spec!.count}. Die Texte zum Signaleingang nennen den Impulszähler (PCNT) des ESP32 – für diesen Controller gilt die genannte Grenze.`)
    decisions.push({
      topic: 'Signaleingang', choice: `${x.has('sma') ? 'SMA-Buchse' : 'Stiftleiste'}${pre ? ', Vorverstärker MMBT3904 (≈ 20 dB)' : ''}, Koppelkondensator, Klemmdioden BAV99 und Schmitt-Trigger 74LVC1G14 an einen Zähleingang (PCNT)`,
      why: `Der ESP32 braucht für sichere Zählung steile Flanken; ein Sinus oder verrauschte Impulse direkt am GPIO würden an der Schaltschwelle mehrfach zählen. Der Schmitt-Trigger hat bei 3,3 V eine Hysterese von rund ${de(s1.hyst, 1)} V und macht daraus ein sauberes Rechteck; die Vorspannung von ${de(s1.bias, 2)} V liegt in der Mitte seines Schaltfensters, damit schaltet er ab etwa ${de(s1.stated, 2)} V Spitze-Spitze.${pre ? ` Der Vorverstärker (rund ${de(gain.loaded, 0)}-fach) senkt die nötige Signalgröße von etwa ${de(s1.stated, 2)} V auf rund ${de(sPre.stated, 2)} V Spitze-Spitze.` : ''} Der Impulszähler (PCNT) zählt in Hardware, die Torzeit liefert ein Timer.`,
      alternatives: ['Schneller Komparator (z. B. TLV3501) mit einstellbarer Schwelle für sehr kleine oder unsymmetrische Signale', 'Vorteiler (z. B. 74LVC1G74 ÷2 oder ein ÷64-Teiler) für Frequenzen über 20 MHz', 'Für hohe Genauigkeit einen TCXO als Zeitbasis an einen zweiten Zähleingang (reziprokes Zählen)'],
      risks: ['Die Genauigkeit hängt am Quarz des Moduls (±10 ppm, temperaturabhängig) – für Messgeräte abgleichen oder TCXO verwenden.', `Untere Grenzfrequenz rund ${de(s1.fLow, 0)} Hz` + (pre ? `, mit Vorverstärker etwa ${de(gain.fLowStated, 0)} Hz (gesetzt vom Kondensator am Emitter)` : '') + ' – für langsame Impulse den Koppelkondensator überbrücken' + (pre ? ' und den Vorverstärker umgehen.' : '.'), 'Eingangsspannung begrenzt (' + (pre ? '±5 V' : '±10 V') + ' Spitze); für Netzspannung oder hohe Pegel einen Abschwächer vorschalten.']
    })
  }
  if (x.has('inputs') && req.inputKind === 'dry') {
    // Trockene Kontakte: Speisung und Masse liegen mit an der Klemme – zwei Drähte je Kontakt, dafür keine galvanische Trennung
    const n = Math.min(req.counts.input ?? 4, 8), from = source === 'battery' ? '+3V3' : IN, hi = source === 'battery' ? 3.3 : inMax, volts = hi <= 6 ? 5 : hi <= 16 ? 12 : 24
    add(inputFeedBlock(hi), 'Speisung der Kontakte', { V_FEED: from })
    for (let k = 1; k <= n; k++) {
      add(inputBlock(volts, true), `Eingang ${k} (trockener Kontakt)`, { DI_IN: `DI${k}_IN`, DI: `DI${k}` })
      signals.push({ signal: `DI${k}`, why: `Eingang ${k}: geschlossener Kontakt = Low`, need: 'in' })
    }
    const per = n > 7 ? 4 : n
    for (let a = 0, j = 1; a < n; a += per, j++) add(connectorBlock(j > 1 ? `j_di${j}` : 'j_di', 'Eingänge', 'terminal', ['DI_FUSED', ...Array.from({ length: Math.min(per, n - a) }, (_, i) => `DI${a + i + 1}_IN`), 'GND'], ['Pin 1 = Speisung, letzter Pin = Masse. Kontakt zwischen Pin 1 und dem Eingang anschließen.']), 'Klemme für die Kontakte')
    currents.DI_FUSED = 0.01 * n
    decisions.push({
      topic: 'Eingänge', choice: `${n} Eingänge für trockene Kontakte (Endschalter, Taster, Reed), gespeist aus ${from} über eine PTC; Speisung und Masse an der Klemme`,
      why: 'Ein Endschalter hat keine eigene Spannung. Mit der Speisung an der Klemme genügen zwei Drähte je Kontakt, ohne Brücken. Die Optokoppler bleiben als Schutz vor Störungen auf langen Leitungen; galvanisch getrennt sind die Eingänge dabei bewusst nicht.',
      alternatives: ['Getrennte Eingänge mit eigenem Bezug (inputKind "signal") für SPS-Ausgänge oder Sensoren mit eigener Versorgung'],
      risks: ['Keine galvanische Trennung: Fremde Spannungen dürfen nicht an diese Eingänge.', ...(from !== '+3V3' && hi > 6 ? ['Bei verschmutzten Kontakten im Freien: rund 5 mA Kontaktstrom reichen für übliche Endschalter, für Goldkontakte ist er unkritisch.'] : [])]
    })
  } else if (x.has('inputs')) {
    const n = Math.min(req.counts.input ?? 4, 8), volts: 12 | 24 = source === 'dc' && inMax <= 16 ? 12 : 24
    for (let k = 1; k <= n; k++) {
      add(inputBlock(volts), `Eingang ${k} (${volts} V)`, { DI_IN: `DI${k}_IN`, DI: `DI${k}` })
      signals.push({ signal: `DI${k}`, why: `Eingang ${k} über Optokoppler: aktiv = Low`, need: 'in' })
    }
    add(connectorBlock('j_di', 'Eingänge', 'terminal', [...Array.from({ length: n }, (_, i) => `DI${i + 1}_IN`), 'DI_COM'], [`Pins 1–${n} = Eingänge ${volts} V, Pin ${n + 1} = Bezug (0 V der Signalquelle).`]), `Klemme für ${n} Eingänge`)
    currents.DI_COM = 0.007 * n
    decisions.push({
      topic: 'Eingänge', choice: `${n} × Optokoppler LTV-817S für ${volts}-V-Signale, Klemme mit gemeinsamem Bezug DI_COM`,
      why: `Schalter, Endschalter, Näherungsschalter oder SPS-Ausgänge arbeiten meist mit ${volts} V – direkt am 3,3-V-Pin würden sie ihn zerstören. Der Optokoppler trennt galvanisch; ein Widerstand parallel zur LED setzt eine saubere Schaltschwelle${volts === 24 ? ' wie EN 61131-2 Typ 1 (aus unter 5 V, ein ab 15 V)' : ''}. Eine 1N4148W schützt bei Verpolung.`,
      alternatives: ['Mehrkanal-Optokoppler (LTV-847) spart Fläche ab 4 Eingängen', 'ISO1212/ISO1228 (Digitaleingang-IC mit Strombegrenzung) für Typ 3 und gleiche Schwellen über den ganzen Spannungsbereich'],
      risks: ['Getrennt nur, solange DI_COM nicht mit GND verbunden wird – das Layout hält als Netzklasse 2 mm Kupferabstand zwischen beiden Seiten. Das genügt für Kleinspannung und Störungen, nicht als Schutztrennung gegen Netzspannung.', 'Schaltzeit einige 10 µs: nicht für schnelle Zählimpulse (dafür den Signaleingang).', 'Bei 2-Draht-Näherungsschaltern mit Reststrom ggf. einen Grundlastwiderstand vorsehen.']
    })
  }

  const ioIn = planIo({
    req, spec, mc: MC, source, IN, inMin, inMax, add, connector: connectorBlock, signals: signals as IoCtx['signals'], currents, has: id => blocks.some(b => b.block.id === id), decide: d => decisions.push(d), warn: t => warnings.push(t), stop
  })

  // ----- GPIO-Belegung -----
  const gpio: DesignPlan['gpio'] = []
  if (mcu) {
    // Jedes Signal bekommt den ersten freien Pin des Controllers, der kann, was es braucht (Katalog: Analogeingang, PWM,
    // I²C, UART, Zähler, reiner Eingang …). Zuerst die Signale mit der kleinsten Auswahl (beim ESP32-S3 sind das nur die
    // Analogsignale auf ADC1), danach alles in der Reihenfolge der Bausteine. Strapping-, Flash- und USB-Pins stehen gar
    // nicht in der Liste – sie werden nie vergeben.
    const free = spec!.free, can = (caps: PinCap[], need: PinCap | 'inpu') => need === 'inpu' ? caps.includes('in') && caps.includes('pu') : caps.includes(need)
    const needOf = (s: typeof signals[number]): PinCap | 'inpu' => s.adc ? 'adc' : s.need ?? 'out'
    const choice = (s: typeof signals[number]) => free.filter(p => can(p.caps, needOf(s))).length
    const taken = new Set<string>(), pinOf = new Map<string, string>()
    const switches = (s: typeof signals[number]) => /^(LOAD\d|M\d+_(IN|PWM)|RS485_DE|MOT_|HB_|PWR_|ST_EN)/.test(s.signal)
    // Zusammengehöriges (TX/RX, SDA/SCL, SPI, Motorbrücke) nur gemeinsam auf eine Einheit des Controllers (pinUnits.ts)
    const id = ctl!.id, uses = (): PinUse[] => signals.flatMap(s => pinOf.has(s.signal) ? [{ signal: s.signal, pin: pinOf.get(s.signal)!, need: needOf(s) }] : [])
    const byName = new Map(signals.map(s => [s.signal, s])), capOf = new Map(free.map(p => [p.pin, p.caps])), rank = new Map(free.map((p, i) => [p.pin, i]))
    // UART/I²C/CAN: der Katalog nennt nur die vorgesehenen Pins; SPI und PWM nach der Fähigkeit
    const fits = (n: string, p: string) => capOf.has(p) && can(capOf.get(p)!, needOf(byName.get(n)!)) && !(switches(byName.get(n)!) && free[rank.get(p)!].boot)
    const groups = signalGroups(signals.map(s => s.signal)).map(gr => ({ gr, list: (groupChoices(id, gr, fits) ?? []).sort((a, b) => Math.max(...[...a.pins.values()].map(p => rank.get(p)!)) - Math.max(...[...b.pins.values()].map(p => rank.get(p)!))) })).filter(x => x.list.length)
    const groupOf = new Map(groups.flatMap(x => [...x.gr.roles.keys()].map(s => [s, x] as const)))
    /** Pin für s, ohne dass zwei Signale um einen Kanal oder Zeitgeber streiten */
    const clash = (add: [string, string][]) => { const now = unitProblems(id, uses()).filter(p => p.strict).length; for (const [s, p] of add) pinOf.set(s, p); const n = unitProblems(id, uses()).filter(p => p.strict).length; for (const [s] of add) pinOf.delete(s); return n > now }
    for (const s of signals) { const p = free.find(q => q.pin === pins[s.signal]); if (p && !taken.has(p.pin) && can(p.caps, needOf(s))) { taken.add(p.pin); pinOf.set(s.signal, p.pin) } }
    for (const p of pinOf.size ? unitProblems(id, uses()) : []) for (const n of p.signals) if (pinOf.has(n)) { taken.delete(pinOf.get(n)!); pinOf.delete(n) }
    const swapped = pinOf.size > 0
    // Schaltausgänge auf Pins, die beim Start nicht High werden; hat der Controller viele solche Pins (ESP8266), wählen sie zuerst
    const first = free.filter(p => p.boot).length >= 3
    for (const s of signals.map((s, i) => ({ s, i, n: groupOf.has(s.signal) ? Math.min(choice(s), groupOf.get(s.signal)!.list.length) : choice(s), w: first && switches(s) ? 0 : 1 })).sort((a, b) => a.w - b.w || a.n - b.n || a.i - b.i).map(q => q.s)) {
      if (pinOf.has(s.signal)) continue
      const grp = groupOf.get(s.signal)
      if (grp && [...grp.gr.roles.keys()].every(n => !pinOf.has(n))) {
        const hit = grp.list.find(c => [...c.pins.values()].every(p => !taken.has(p)) && !clash([...c.pins]))
        if (hit) { for (const [n, p] of hit.pins) { taken.add(p); pinOf.set(n, p) } continue }
      }
      const open = free.filter(q => !taken.has(q.pin) && can(q.caps, needOf(s))), calm = open.filter(q => !clash([[s.signal, q.pin]])), fit = calm.length || grp?.gr.strict ? calm : open, p = (switches(s) ? fit.find(q => !q.boot) : undefined) ?? fit[0]
      if (p) { taken.add(p.pin); pinOf.set(s.signal, p.pin) }
    }
    for (const s of signals) { const pin = pinOf.get(s.signal); if (pin) gpio.push({ signal: s.signal, pin, why: s.why, need: needOf(s), allowed: free.filter(q => can(q.caps, needOf(s)) && (q.pin === pin || !switches(s) || !q.boot)).map(q => q.pin) }) }
    const lost = signals.filter(s => !pinOf.has(s.signal))
    for (const p of unitProblems(id, uses())) warnings.push(`${p.text}${p.strict ? '. Mit diesem Controller nicht gleichzeitig nutzbar – Signal weglassen oder einen Controller mit mehr Einheiten wählen.' : /SPI/.test(p.text) ? ': Die SPI-Schnittstelle läuft hier nur in Software (langsamer, übliche Bibliotheken brauchen dafür eine Software-SPI).' : ': Die Firmware muss zwei Zeitgeber gleich einstellen.'}`)
    const NEED_TEXT: Record<string, string> = { adc: 'Analogeingang', pwm: 'PWM-Ausgang', sda: 'I²C SDA', scl: 'I²C SCL', tx: 'freier UART TX', rx: 'freier UART RX', cnt: 'Zähleingang', inpu: 'Eingang mit Pull-up', in: 'Eingang', out: 'Ausgang' }
    if (lost.length) stop(isS3
      ? `${signals.length} Signale, aber nur ${free.length} sichere GPIOs – ohne Pin: ${lost.map(s => s.signal).join(', ')}.`
      : `${signals.length} Signale, aber der ${MC} hat nur ${free.length} frei vergebbare Pins – ohne passenden Pin: ${lost.map(s => `${s.signal} (braucht ${NEED_TEXT[needOf(s)]}, davon gibt es ${choice(s)})`).join(', ')}. Weniger Funktionen wählen oder einen Controller mit mehr Pins nehmen.`)
    // Das Modul steht vor den Peripherie-Bausteinen, aber nach der Versorgung – so liest sich der Schaltplan von links nach rechts
    const at = blocks.findIndex(b => !/^(usbc|pwr_in|protect|tvs|revpol|revpol_z|isense|lipo|bat_guard|bat_rev|bat_fuse|bat_watch|j_bat|buck5v|buck3v3|ldo3v3|ldo3v3_lp|buckboost3v3|vsys_feed)$/.test(b.block.id))
    // Steckmodul: Es speist entweder über seine USB-Buchse (VBUS-Pin liefert 5 V, VSYS bleibt offen) oder wird über VSYS
    // gespeist (VBUS bleibt offen). VBUS bleibt auch offen, wenn sonst nichts an diesem Netz hängt.
    const vbusUsed = blocks.some(b => b.block.nets.some(n => (b.rename[n.name] ?? n.name) === 'VBUS'))
    const v3Used = blocks.some(b => b.block.nets.some(n => (b.rename[n.name] ?? n.name) === '+3V3'))
    const drop = !moduleMcu ? [] : [...(source === 'usb' ? ['VSYS', ...(vbusUsed ? [] : ['VBUS'])] : ['VBUS', ...(blocks.some(b => b.block.id === 'vsys_feed') ? [] : ['VSYS'])]), ...(v3Used ? [] : ['+3V3'])]
    const esp: PlannedBlock = { block: mcuWithPorts(ctl!, gpio, drop), rename: {}, why: isS3 ? `Steuerung mit WLAN/Bluetooth; ${gpio.length} GPIOs belegt` : `Steuerung${ctl!.radio ? ' mit ' + ctl!.radio : ''}; ${gpio.length} Pins belegt` }
    blocks.splice(at < 0 ? blocks.length : at, 0, esp)
    const early = gpio.filter(g => /^(LOAD\d|M\d+_(IN|PWM)|RS485_DE)/.test(g.signal) && free.find(p => p.pin === g.pin)?.boot)
    const straps = spec!.fixed.filter(p => p.role === 'strap').map(p => p.pin)
    if (gpio.length) decisions.push(isS3 ? {
      topic: 'GPIO-Belegung', choice: gpio.map(g => `${g.signal} → ${g.pin}`).join(', '),
      why: `Vergeben aus der sicheren Liste IO4–IO18, IO21, IO38–IO42, IO1, IO2 ${swapped ? 'nach der Lage der Bauteile (weniger Kreuzungen)' : 'in der Reihenfolge der Bausteine'}. Über die GPIO-Matrix sind UART, I²C, TWAI und PWM an jeden dieser Pins legbar.`,
      alternatives: ['Pins nach dem Platzieren tauschen, damit sich die Leitungen nicht kreuzen'],
      risks: ['IO0, IO3, IO45, IO46 (Startart) und IO19/IO20 (USB) bleiben frei; IO35–IO37 sind bei Modulen mit Octal-PSRAM belegt.', 'IO1–IO10 sind die ADC1-Eingänge – wird später ein Analogeingang gebraucht, dort einen frei lassen.']
    } : {
      topic: 'GPIO-Belegung', choice: gpio.map(g => `${g.signal} → ${g.pin}`).join(', '),
      why: `Vergeben aus den ${free.length} frei nutzbaren Pins des ${MC} (${free.map(p => p.pin).join(', ')}). Jedes Signal liegt auf einem Pin, der kann, was es braucht (Analogeingang, PWM, I²C, UART, Zähler); ${swapped ? 'danach nach der Lage der Bauteile getauscht, damit sich weniger Leitungen kreuzen' : 'Signale mit kleiner Auswahl zuerst, der Rest in der Reihenfolge der Bausteine'}.`,
      alternatives: ['Pins nach dem Platzieren tauschen, damit sich die Leitungen nicht kreuzen – dabei die Fähigkeiten der Pins beachten (GPIO-Tabelle des Controllers)'],
      risks: [
        ...(early.length ? [`${listDe(early.map(g => `${g.signal} (${g.pin})`))}: Der Controller zieht ${early.length > 1 ? 'diese Pins' : 'diesen Pin'} beim Start über einen internen Widerstand (30–100 kΩ) hoch. ${early.some(g => /^M/.test(g.signal)) ? 'Ein Motor kann dabei kurz anlaufen – mechanisch absichern oder einen Controller mit mehr Pins nehmen.' : 'Die 4,7 kΩ am Eingang des Schalters halten ihn trotzdem unter 0,5 V, die Last bleibt aus.'}`] : []),
        ...(straps.length ? [`${listDe(straps)} ${straps.length > 1 ? 'legen' : 'legt'} die Startart fest und ${straps.length > 1 ? 'bleiben' : 'bleibt'} frei.`] : []),
        ...(spec!.pwm && signals.some(s => s.need === 'pwm') ? [spec!.pwm] : []),
        ...gpio.flatMap(g => { const n = free.find(p => p.pin === g.pin)?.note; return n ? [`${g.pin} (${g.signal}): ${n}.`] : [] }),
        `Analogeingang: ${spec!.adc.text}.`
      ]
    })
    currents['+3V3'] = i3
    // Uhrenquarz-Alternative: IO15/IO16 sind dafür fest – sagen, ob sie gerade belegt sind
    const xtal = isS3 ? decisions.find(d => d.topic === 'Takt') : undefined, busy = gpio.filter(g => g.pin === 'IO15' || g.pin === 'IO16')
    if (xtal && busy.length) xtal.risks.push(`IO15/IO16 sind im Plan belegt (${busy.map(g => `${g.signal} → ${g.pin}`).join(', ')}) – für einen Uhrenquarz diese Signale auf andere Pins verlegen.`)
  } else if (signals.length) {
    // ohne Mikrocontroller: Steuersignale auf eine Stiftleiste, damit nichts offen in der Luft hängt
    for (let i = 0; i < signals.length; i += 7) {
      const part = signals.slice(i, i + 7)
      add(connectorBlock(`j_ctrl${i / 7 + 1}`, 'Steuereingänge', 'header', [...part.map(s => s.signal), ...(want3 ? ['+3V3'] : []), 'GND']), 'Steuersignale nach außen (kein Mikrocontroller)')
    }
  }
  // ohne Mikrocontroller: die geregelten Spannungen auf eine Klemme – sonst endete der Regler ohne Anschluss. Gibt es
  // Steuersignale, liegen die 3,3 V schon auf der Stiftleiste; die +5 V des Reglers kommen trotzdem heraus.
  if (!mcu) {
    const outs = [...(five === '+5V' ? ['+5V'] : []), ...(want3 && !signals.length ? ['+3V3'] : [])]
    if (outs.length && !f.has('usb-serial')) add(connectorBlock('j_out', 'Ausgang', 'terminal', [...outs, 'GND'], [`Pin${outs.length > 1 ? 's' : ''} ${outs.map((_, i) => i + 1).join(', ')} = ${outs.join(', ')}, letzter Pin = Masse.`]), `Geregelte Spannung${outs.length > 1 ? 'en' : ''} (${outs.join(', ')}) nach außen`)
  } else if (req.railCurrent && (five === '+5V' || want3 && !five)) {
    // „5-V-Ausgang 3 A" neben dem Controller: Ohne Klemme käme die Spannung nirgends heraus
    const out = five === '+5V' ? '+5V' : '+3V3'
    add(connectorBlock('j_out', 'Ausgang', 'terminal', [out, 'GND'], [`Pin 1 = ${out}, Pin 2 = Masse. Zusammen mit der Schaltung höchstens ${de(req.railCurrent)} A; der Ausgang ist nicht einzeln abgesichert, bei Überlast begrenzt der Regler.`], req.railCurrent), `Geregelte Spannung ${out} nach außen, bis ${de(req.railCurrent)} A`)
  }
  // Regler ohne Verbraucher und ohne Anschluss nach außen (USB-Seriell-Wandler allein läuft an 5 V): weglassen
  const REG3 = /^(ldo3v3|buck3v3|ldo3v3_lp|buckboost3v3)$/, idle3 = want3 && !mcu && !blocks.some(b => !REG3.test(b.block.id) && b.block.nets.some(n => (b.rename[n.name] ?? n.name) === '+3V3'))
  if (idle3) {
    const i = blocks.findIndex(b => REG3.test(b.block.id)), d = decisions.findIndex(q => q.topic === '3,3-V-Versorgung')
    if (i >= 0) blocks.splice(i, 1)
    if (d >= 0) decisions.splice(d, 1)
    if (!onCell && !five) logicIn = 0
  }
  if (want3 && !mcu && !idle3) currents['+3V3'] = i3
  // genannter Strom der Schiene nach außen: bestimmt Leiterbahnen, Klemme und Eingang
  if (req.railCurrent) { const n = five === '+5V' ? '+5V' : want3 && !five ? '+3V3' : ''; if (n) currents[n] = Math.max(currents[n] ?? 0, req.railCurrent) }
  // Eingang: Lastausgänge + Motoren am Eingang + was der 5-V-Regler (Wirkungsgrad 85 %, beim kleinsten Eingang) und die
  // 3,3-V-Erzeugung ziehen + Ladestrom. Mindestens 0,5 A, damit die Eingangsleitung den Einschaltstrom trägt.
  const loadSum = Object.entries(currents).filter(([k]) => /^LOAD\d+_[NP]$/.test(k)).reduce((s, [, v]) => s + v, 0)
  // Strommessung ohne Ausgang am gemessenen Netz: Die Last kommt an eine eigene Klemme hinter dem Messwiderstand – sonst
  // mäße der Baustein nur die Platine selbst. Der genannte Strom gilt für den ganzen Weg: Klemmen, Verpolschutz, Kupfer.
  let senseOut = 0
  if (source === 'dc' && x.has('isense') && !(loadSum || motorOnIn)) {
    senseOut = req.senseCurrent ?? SENSE_FREE_A
    const at = blocks.findIndex(b => b.block.id === 'isense')
    if (at >= 0) blocks.splice(at + 1, 0, { block: named('LAST/GND', connectorBlock('j_sense', 'Last hinter der Strommessung', 'terminal', [IN, 'GND'], ['Pin 1 = Plus zur Last (gemessen), Pin 2 = Masse. Die Last ist hier nicht einzeln abgesichert.'], senseOut)), rename: {}, why: `Hier wird die gemessene Last angeschlossen (bis ${de(senseOut)} A)` })
    const d = decisions.find(q => q.topic === 'Strommessung')
    if (d) { d.choice += `, Last an eigener Klemme (bis ${de(senseOut)} A)`; if (!req.senseCurrent) d.risks.unshift(`Kein Strom genannt: Der Weg zur Last ist für ${de(senseOut)} A ausgelegt.`) }
  }
  let fiveIn = 0
  if (five === '+5V') fiveIn = 5 * (currents['+5V'] ?? 0) / (0.85 * Math.max(inMin, 1))
  else if (five && five === IN) fiveIn = 0.5   // 5-V-Verbraucher direkt am Eingang (angenommen wie beim Regler)
  currents[IN] = Math.max((onCell ? 0 : loadSum) + (relay?.rail === 'in' ? iRelay : 0) + motorOnIn + pixelIn + ioIn + fiveIn + logicIn + chargeIn, 0.5)
  // Mit Last an der Klemme kommt die Platine selbst dazu; der genannte Messbereich enthält sie (Messgröße ist der ganze Strom)
  if (senseOut) currents[IN] = Math.max(currents[IN], senseOut)
  else if (source === 'dc' && x.has('isense') && req.senseCurrent) currents[IN] = Math.max(currents[IN], req.senseCurrent)
  if (iSd && currents['+3V3']) currents['+3V3'] += iSd
  // Zelle: alles hinter dem Lastpfad, dazu Lasten und Motoren direkt an VBAT
  if (source === 'battery') currents.VBAT = currents[IN] + loadSum + motorOnCell
  if (cellDec) {
    const a = currents.VBAT, guard = a <= GUARD_A, plug = a <= JST_PH_MAX, fet = batFetFor(a), gi = blocks.findIndex(b => b.block.id === 'bat_guard'), ji = blocks.findIndex(b => b.block.id === 'j_bat')
    currents.V_BAT_RAW = a; if (guard) currents.BAT_N = a
    // Über dem Strom des DW01A: Spannungswächter am Regler (Steuerung und damit Motoren aus) und Schmelzsicherung in der Plusleitung.
    // Im Drohnenrahmen legt der Rahmen den Akkuweg fest; dort gehört die Sicherung in die Akkuleitung.
    const bb = blocks.findIndex(b => b.block.id === 'buckboost3v3'), fuse = guard ? undefined : batFuseFor(a), onFrame = !!req.board.frame, onBoard = !!fuse && !onFrame
    if (onBoard) currents.V_BAT_IN = a
    blocks[gi] = { ...blocks[gi], block: batteryGuardBlock(a) }
    blocks[ji] = { ...blocks[ji], block: plug ? batteryPlugBlock(guard ? 'BAT_N' : 'GND') : connectorBlock('j_bat', 'Akkuanschluss', 'terminal', ['V_BAT_RAW', guard ? 'BAT_N' : 'GND'], ['Pin 1 = Pluspol, Pin 2 = Minuspol der Zelle.'], a), rename: onBoard ? { V_BAT_RAW: 'V_BAT_IN' } : {} }
    if (!guard && bb >= 0) { blocks[bb] = { ...blocks[bb], block: buckBoostBlock(true) }; blocks.splice(bb + 1, 0, { block: batteryWatchBlock(), rename: { ...blocks[bb].rename }, why: 'Schaltet Regler, Controller und Motoren bei leerer Zelle ab' }) }
    if (!guard && bb >= 0) warnings.push(`Akku: Unter ${de(UVLO.typ, 2)} V schaltet die Platine ab und startet erst wieder über rund ${de(uvloOn(), 2)} V oder am Ladegerät – auch beim ersten Anstecken braucht sie eine Zelle über dieser Spannung (gerechnet, am Muster prüfen).`)
    if (onBoard) blocks.splice(gi, 0, { block: batteryFuseBlock(a), rename: {}, why: 'Öffnet bei Kurzschluss auf der Platine; der DW01A trägt diesen Strom nicht' })
    if (!fet) stop(`Akku: ${de(a)} A liegen über dem, was der Verpolschutz vor der Zelle trägt (${BAT_FETS[1].type}, ${de(BAT_MAX_A)} A) – weniger Strom je Motor oder Last einplanen.`)
    cellDec.choice = `Eine Li-Ion-/LiPo-Zelle (3,0–4,2 V) an ${plug ? 'einem Stecker JST PH' : 'einer Schraubklemme'}, Verpolschutz ${(fet ?? BAT_FETS[1]).type}${guard ? ', Schutz gegen Tiefentladung und Kurzschluss (DW01A)' : ''}, Laden mit Lastpfad über BQ24074 (0,49 A)`
    cellDec.risks.unshift(guard ? `Der DW01A trennt bei Überstrom warm schon ab rund ${de(GUARD_A)} A und nach dem ersten Anstecken oft, bis einmal geladen wird.` : `Kein Zellenschutz auf der Platine: Für ${de(a)} A ist der DW01A mit seinen MOSFETs zu klein.${bb >= 0 ? ` Unter ${de(UVLO.typ, 2)} V schaltet ein Spannungswächter Regler und Steuerung ab, die Motoren gehen mit aus, und erst über rund ${de(uvloOn(), 2)} V wieder ein – auch im Betrieb, wenn die Zelle unter Last so weit einbricht; die Firmware soll vorher warnen.` : ' Die Zellspannung überwacht nur die Firmware.'} Gegen Überladen schützt der Laderegler, die Zelle selbst wird nicht getrennt.`)
    if (!guard && !onBoard) { const t = `Akkuleitung absichern: ${fuse ? `Schmelzsicherung ${fuse.amps} A flink (z. B. Littelfuse ${fuse.mpn})` : 'Schmelzsicherung'} nahe am Akku einschleifen, auf der Platine sitzt keine – bei einem Kurzschluss brennt sonst Leitung oder Zelle.`; cellDec.risks.unshift(t); warnings.push(t) }
    else if (onBoard) cellDec.choice += `, Sicherung ${fuse!.amps} A`
  }
  if (source === 'dc') currents.VIN_RAW = currents[IN]
  if (source === 'dc' && x.has('isense')) { currents.VIN_S = currents[IN]; if (currents[IN] > SENSE_MAX_A) stop(`Strommessung: ${de(currents[IN])} A am Eingang, der Messwiderstand trägt dauerhaft ${SENSE_MAX_A} A – weniger Strom einplanen oder die Strommessung weglassen.`) }
  // Masse führt alles zurück: Eingang, eigene Motorversorgung und – bei Akkubetrieb – den Ladestrom aus VBUS
  currents.GND = (onCell ? currents.VBAT : currents[IN]) + (currents.VMOT ?? 0) + (IN !== 'VBUS' ? currents.VBUS ?? 0 : 0)
  // Eingangsklemme nach dem ganzen Strom: MKDS 1,5 bis 13,5 A, MKDS 3 bis 24 A; darüber Plus und Masse doppelt (4-polig),
  // jede Ader trägt die Hälfte. Mehr als das Doppelte geht mit Klemmen des Baukastens nicht.
  if (source === 'dc') {
    const iTerm = currents.VIN_RAW, big = TERMINALS[TERMINALS.length - 1], ci = blocks.findIndex(b => b.block.id === 'pwr_in')
    if (ci >= 0 && iTerm > TERMINALS[0].amps * TERMINAL_SHARE) {
      const first = blocks[ci].block.nets[0].name, double = iTerm > big.amps * TERMINAL_SHARE
      const t = double ? big : terminalFor(iTerm)
      blocks[ci] = {
        ...blocks[ci],
        block: connectorBlock('pwr_in', 'Versorgungseingang', 'terminal', double ? [first, first, 'GND', 'GND'] : [first, 'GND'], [double ? 'Pins 1 und 2 = Plus, Pins 3 und 4 = Masse – Plus und Masse mit je zwei Adern anschließen, auf dem Bestückungsdruck kennzeichnen.' : 'Pin 1 = Plus, Pin 2 = Masse – auf dem Bestückungsdruck kennzeichnen.'], double ? big.amps : iTerm),
        why: blocks[ci].why + ` (${t.name}${double ? ', Plus und Masse doppelt' : ''}: ${de(iTerm, 2)} A Eingangsstrom)`
      }
      if (supplyDec) {
        supplyDec.choice = supplyDec.choice.replace('Schraubklemme 2-polig (5,08 mm)', double ? `Schraubklemme 4-polig ${t.name} (5,08 mm; Plus und Masse je doppelt)` : `Schraubklemme 2-polig ${t.name} (5,08 mm)`)
        supplyDec.why = supplyDec.why.replace('Eine Klemme nimmt Litzen bis 1,5 mm² sicher auf.', double
          ? `Bis ${de(iTerm, 2)} A Eingangsstrom: Eine Klemme ${big.name} trägt laut Hersteller ${de(big.amps)} A je Pol – deshalb sind Plus und Masse je doppelt geführt (zwei Adern bis ${t.wire} je Pol, jede trägt die Hälfte, also ${de(iTerm / 2, 2)} A).`
          : `Bis ${de(iTerm, 2)} A Eingangsstrom: Die Klemme ${t.name} trägt laut Hersteller ${de(t.amps)} A je Pol und nimmt Leiter bis ${t.wire} auf (die kleinere ${TERMINALS[0].name} nur ${de(TERMINALS[0].amps)} A).`)
        supplyDec.risks.push(`Nennstrom der Klemmen (${TERMINALS.map(k => `${k.name}: ${de(k.amps)} A`).join(', ')}) nach Herstellerangabe Phoenix Contact – vor der Bestellung im Datenblatt der gewählten Klemme prüfen; Zuleitung nach ${de(iTerm, 2)} A bemessen und absichern.`)
      }
      if (iTerm > 2 * big.amps) warnings.push(`Eingangsstrom bis ${de(iTerm, 2)} A: Mehr als ${de(2 * big.amps)} A (zwei Pole ${big.name} je ${de(big.amps)} A) tragen die Klemmen des Baukastens nicht – die Lasten auf mehrere Platinen oder Einspeisungen aufteilen.`)
    }
  }
  // Grenzen der Bauteile im Strompfad (Dauerstrom, Annahme: alles gleichzeitig an)
  const iIn = currents[IN]
  // Verpolschutz erst jetzt auslegen: Er trägt den ganzen Eingangsstrom samt Lasten und sperrt Klemm- plus Betriebsspannung
  const rev = source === 'dc' ? revpolDesign(vMin, vMax, iIn) : undefined
  if (rev) {
    const ri = blocks.findIndex(b => /^revpol/.test(b.block.id))
    if (ri >= 0) blocks[ri] = { ...blocks[ri], block: revpolBlock(rev) }
    if (rev.problem && !blocking.some(t => /^(Laststrom|Eingang bis) /.test(t))) stop(rev.problem)
    if (supplyDec) {
      supplyDec.choice += ` ${rev.n > 1 ? rev.n + ' × ' : ''}${rev.fet.type} (${rev.fet.vds} V)` + (rev.clamp ? ' und 10-V-Z-Diode am Gate' : '')
      supplyDec.why += ` Der MOSFET sitzt in der Plusleitung vor allen Verbrauchern, auch vor den Lastausgängen: Bei verpolter Zuleitung bleibt alles stromlos. Er trägt den ganzen Eingangsstrom (${de(iIn, 2)} A${rev.n > 1 ? `, aufgeteilt auf ${rev.n} Stück` : ''}): ${de(rev.each, 2)}² A² × ${de(rev.rds * 1000)} mΩ × ${de(RDS_HOT)} = ${de(rev.loss, 2)} W${rev.n > 1 ? ' je Stück' : ''}, rund ${de(rev.dT, 0)} K über der Umgebung (zugelassen ${DT_MAX} K).`
        + ` Seine Sperrspannung richtet sich nach dem ungünstigsten Stoß: Klemmspannung der TVS ${de(rev.surge)} V plus ${de(vMax)} V Betriebsspannung = ${de(rev.vds)} V.`
        + (rev.clamp ? ' Die Z-Diode begrenzt die Spannung zwischen Gate und Source auf 10 V.' : '')
    }
  }
  // Schaltregler nach Stoßspannung und Strom: über 32 V beim Stoß oder über 2 A der Typ mit 60 V und 3,5 A
  for (const [id, net, v] of [['buck5v', '+5V', 5], ['buck3v3', '+3V3', 3.3]] as const) {
    const bi = blocks.findIndex(b => b.block.id === id), a = currents[net] ?? 0
    if (bi < 0) continue
    const old = v === 5 ? 'AP63205' : 'AP63200', dec = decisions.find(d => d.topic === `${de(v)}-V-Versorgung`)
    const why = surge > BUCK_VMAX ? `Beim Stoß klemmt die TVS erst bei ${de(surge)} V – der kleinere ${old} verträgt nur ${BUCK_VMAX} V.` : a > LIMITS.buckA ? `${de(a, 2)} A an ${net}: Der kleinere ${old} liefert nur ${de(LIMITS.buckA)} A.` : ''
    // Der kleine Regler reicht elektrisch, wird aber warm: vor dem Bau sagen, nicht erst in der Belastungsprobe
    const hot = why ? 0 : buckTemp(inMax, v, a, req.ambient)
    if (hot >= BUCK_WARM) {
      const text = `${old}: ${de(a, 2)} A dauernd aus ${de(inMax)} V erwärmen den Baustein bei ${req.ambient ?? 40} °C Umgebung auf rund ${hot} °C (Grenze 125 °C, Rechnung ± 30 K), im geschlossenen Gehäuse mehr. Abhilfe: größere Platine mit durchgehender Massefläche unter dem Regler, 4 Lagen, weniger Dauerstrom oder Luft. Am Muster messen.`
      warnings.push(text); dec?.risks.push(text)
    }
    if (!why) continue
    if (a > BUCK_HV.amps) stop(`${net} bis ${de(a, 2)} A: Der größte Schaltregler im Baukasten (TPS54360B) liefert ${de(BUCK_HV.amps)} A – Verbraucher aus einer eigenen Versorgung speisen oder weniger gleichzeitig laufen lassen.`)
    blocks[bi] = { ...blocks[bi], block: buckHvBlock(v) }
    if (dec) {
      dec.choice = `Abwärtsregler TPS54360B (4,5–60 V → ${de(v)} V, 3,5 A) aus ${IN}`; dec.why += ' ' + why
      dec.risks = [...dec.risks.filter(t => !/^Eingangskondensator mit Spannungsreserve/.test(t)), 'Mehr Bauteile als beim kleinen Regler (Schottky-Diode, Regelkreis); die Diode führt den Strom, solange der Schalter sperrt, und braucht Kupferfläche.']
    }
  }
  // Schaltknoten der Regler führen den Spulenstrom: ohne Angabe liefen sie als Signalbahn mit 0,2 mm. insertBlock hängt beim zweiten gleichnamigen Netz _2 an
  const bucks = blocks.filter(b => /^buck[35]v/.test(b.block.id) && b.block.nets.some(n => n.name === 'SW'))
  bucks.forEach((b, i) => { currents[i ? `SW_${i + 1}` : 'SW'] = currents[b.block.id === 'buck5v' ? '+5V' : '+3V3'] ?? 0.5 })
  if (blocks.some(b => b.block.id === 'buckboost3v3')) currents.BB_L1 = currents.BB_L2 = (currents['+3V3'] ?? i3) * 3.3 / (0.85 * LIMITS.cell[0])
  if (IN === 'VBUS' && iIn > LIMITS.usbA) warnings.push(`Strom aus USB bis ${de(iIn, 2)} A: USB-C liefert ohne Power Delivery höchstens ${de(LIMITS.usbA)} A – Netzteil an einer Klemme vorsehen oder Verbraucher reduzieren.`)

  // Eingangsschutz erst jetzt auslegen: Die Sicherung richtet sich nach dem ganzen Eingangsstrom
  // (über die Kennung suchen – seit dem Platzhalter sind Bausteine davor eingefügt worden, z. B. das Modul)
  const pi = protect ? blocks.findIndex(b => b.block.id === 'protect') : -1
  if (pi >= 0) {
    // Passt keine PTC (1,25 × Strom über der größten 1812-Stufe), bleibt sie weg statt zu klein eingesetzt zu werden:
    // Sie löste sonst schon im Normalbetrieb aus. Die TVS bleibt; die Klemme geht dann direkt auf VIN_RAW.
    const iTot = currents[IN], tvs = pickTvs(vMax), amb = req.ambient, margin = ptcMargin(amb), ptc = pickPtc(vMax, iTot, amb), tvsType = tvs?.type ?? 'SMAJ36CA'
    blocks[pi] = { ...blocks[pi], block: protectBlock(vMax, iTot, amb), why: ptc ? blocks[pi].why : 'TVS-Diode direkt hinter der Klemme; für eine PTC ist der Eingangsstrom zu groß (Schmelzsicherung im Halter vorsehen)' }
    currents.VIN_RAW = iTot
    if (ptc) currents.VIN_EXT = iTot
    else {
      const ci = blocks.findIndex(b => b.block.id === 'pwr_in' || req.escBec && b.block.id === 'j_esc1')
      if (ci >= 0) blocks[ci] = { ...blocks[ci], rename: { ...blocks[ci].rename, VIN_EXT: 'VIN_RAW' } }
    }
    if (!tvs) stop(`Eingangsschutz: Für ${de(vMax)} V gibt es keine passende TVS im Sortiment (bis 36 V).`)
    const fuse = pickFuse(iTot)
    const fuseText = `eine Schmelzsicherung im Halter in die Zuleitung setzen${fuse ? ` (z. B. ${de(fuse, 2)} A träge, 5 × 20 mm)` : ''}`
    // Warnung, keine Sperre: Die Schaltung funktioniert, die Sicherung kommt von außen
    if (!ptc) warnings.push(`Eingangsschutz ohne PTC: ${de(iTot, 2)} A Eingangsstrom bräuchten mindestens ${de(iTot * margin, 2)} A Haltestrom, PTC-Sicherungen im 1812-Gehäuse gibt es für ${de(vMax)} V bis ${de(ptcMax(vMax))} A – die PTC ist weggelassen, ${fuseText}.`)
    const tvsWhy = `Die TVS (${de(tvs?.vrwm ?? 36)} V Sperrspannung, knapp über den ${de(vMax)} V Höchstspannung) fängt Spitzen beim Stecken und Schalten. Bidirektional, damit sie bei Verpolung nicht leitet – das übernimmt der MOSFET.`
    const tvsRisk = `Die TVS klemmt beim vollen Spitzenstrom erst bei rund ${de(tvs?.vc ?? 36 * 1.62, 0)} V – sie schützt vor kurzen Spitzen, nicht vor dauerhafter Überspannung.`
    decisions.push(ptc ? {
      topic: 'Eingangsschutz', choice: `PTC-Sicherung ${de(ptc.hold, 2)} A (1812, ≥ ${ptc.volts} V) und bidirektionale TVS ${tvsType} zwischen Klemme und Verpolschutz`,
      why: `Die Sicherung begrenzt den Strom bei Kurzschluss hinter der Klemme und setzt sich danach selbst zurück; ausgelegt auf ${de(margin, 2)} × ${de(iTot, 2)} A Eingangsstrom${amb && amb > 40 ? `, weil sie bei ${amb} °C Umgebung weniger Strom hält` : ''}. ${tvsWhy}`,
      alternatives: ['Schmelzsicherung im Halter (5 × 20 mm) bei höheren Strömen oder wenn ein Auslösen auffallen soll', 'SMBJ/SMCJ (600–1500 W) im Fahrzeug, wo Load-Dump-Impulse auftreten'],
      risks: [tvsRisk, `Vorgesehen ist die PTC ${ptc.type} (${ptc.lcsc}); bei 60 °C hält sie nur noch rund 70 % ihres Nennstroms (Richtwert).`]
    } : {
      topic: 'Eingangsschutz', choice: `Bidirektionale TVS ${tvsType} an der Klemme, ohne PTC-Sicherung – Schmelzsicherung im Halter nötig`,
      why: `Eine PTC bräuchte bei ${de(iTot, 2)} A Eingangsstrom mindestens ${de(iTot * margin, 2)} A Haltestrom (${de(margin, 2)}-fach, warm lösen PTCs früher aus); im 1812-Gehäuse gibt es für ${de(vMax)} V höchstens ${de(ptcMax(vMax))} A. Eine kleinere löste schon im Normalbetrieb aus – deshalb bleibt sie weg, und die Klemme geht direkt auf den Verpolschutz. ${tvsWhy}`,
      alternatives: ['Schmelzsicherung im Halter (5 × 20 mm) auf der Platine zwischen Klemme und Verpolschutz', 'Kfz-Flachsicherung im fliegenden Halter in der Zuleitung', 'SMBJ/SMCJ (600–1500 W) im Fahrzeug, wo Load-Dump-Impulse auftreten'],
      risks: [`Keine Sicherung auf der Platine: ${fuseText} – sonst verbrennt bei einem Kurzschluss oder einer durchlegierten TVS die Leitung.`, tvsRisk]
    })
    // Frühere Entscheidungen an die tatsächliche Sicherung anpassen
    if (!ptc) supplyDec?.risks.push(`Keine Sicherung auf der Platine (für ${de(iTot, 2)} A passt keine PTC, siehe Eingangsschutz) – ${fuseText}.`)
    if (ptc && loadDec) loadDec.risks = loadDec.risks.map(t => t === LOAD_UNFUSED ? `Die Lasten sichert nur die PTC ${de(ptc.hold, 2)} A des Eingangsschutzes gemeinsam ab, nicht jeder Ausgang einzeln – bei externen Geräten je Ausgang eine Sicherung vorsehen.` : t)
  }
  const tvs = source === 'dc' ? pickTvs(vMax) : undefined
  if (tvs) {
    // Spitzen bis zur Klemmspannung der TVS: Erst jetzt stehen alle Bausteine am Eingang fest – als erstes Risiko der Versorgung
    if (supplyDec) supplyDec.risks.unshift(inputSpikeRisk(tvs, IN, blocks, rev!))
    // Dieselbe Spitze bei den Lastausgängen: Deren Sätze zur Dauerspannung („ausreichend") gelten nicht für sie – die
    // betroffenen Bauteile des Lastschalters dort nennen, gleich hinter dem Satz zur Freilaufdiode
    const lowHit = loadDec ? overClamp(tvs.vc, IN, blocks.filter(b => b.block.id === 'lowside' || b.block.id === 'highside')) : []
    if (loadDec && lowHit.length) {
      const at = loadDec.risks.findIndex(t => /^Die SS\d\d sperrt/.test(t)) + 1 || loadDec.risks.length
      loadDec.risks.splice(at, 0, `Eingangsspitzen bis rund ${de(tvs.vc, 0)} V (Klemmspannung der TVS ${tvs.type}) liegen über ${lowHit.length > 1 ? 'den Spannungsgrenzen' : 'der Spannungsgrenze'} von ${listDe(ratingNames(lowHit).map((n, i) => `${n} (${de(lowHit[i].vmax)} V)`))} – Abhilfe siehe Versorgung.`)
    }
  }

  // ----- Größe und Lagen -----
  const parts = blocks.flatMap(b => b.block.parts)
  const area = parts.reduce((s, p) => s + fpArea(p.footprint), 0)
  const A = area * AREA_X, aspect = 1.4
  const up5 = (v: number) => Math.ceil(v / 5) * 5
  let w = Math.max(30, up5(Math.sqrt(A * aspect) + 6)), h = Math.max(25, up5(A / Math.sqrt(A * aspect) + 6))
  // Viele Lastausgänge: Ihre Klemmen stehen in einer Reihe an einer Kante, sie bestimmt die Breite – nicht die Fläche der Teile
  const row = rowWidth(blocks), byRow = !req.board.w && row > w
  if (byRow) w = up5(row)
  if (req.board.w) w = req.board.w
  if (req.board.h) h = req.board.h
  // Lastschalter und Verpolschutz sind Leistungsteile mit eigener Zone und kurzen Leitungen – sie zählen nicht zur Verdrahtungsdichte
  const dense = blocks.filter(b => !/^(lowside|highside|revpol|revpol_z|loadcap|motor_ls|bat_rev|relay)$/.test(b.block.id)).reduce((n, b) => n + b.block.parts.length, 0)
  const layers: 2 | 4 = req.board.layers ?? (dense > 60 ? 4 : 2)
  decisions.push({
    topic: 'Platine', choice: `Startgröße ${de(w)} × ${de(h)} mm, ${layers} Lagen`,
    why: `${parts.length} Bauteile mit rund ${Math.round(area)} mm² Fläche; × ${de(AREA_X)} für Abstände und Leitungen, Seitenverhältnis 1,4, auf 5 mm gerundet.` + (byRow ? ` Die Breite gibt die Reihe der ${blocks.filter(b => /^(lowside|highside)$/.test(b.block.id)).length} Lastklemmen vor.` : '') + (req.board.layers ? ' Lagenzahl wie gewünscht.' : layers === 2 ? ' Bis 60 Bauteile (ohne Lastschalter und Verpolschutz, die in einer eigenen Zone liegen) reichen 2 Lagen mit Massefläche unten.' : ' Über 60 Bauteile: 4 Lagen mit innerer Massefläche.'),
    alternatives: [layers === 2 ? '4 Lagen mit durchgehender Masselage – bessere EMV, bei Prototypen etwa doppelter Preis' : '2 Lagen, wenn die Platine größer werden darf'],
    risks: ['Die Größe ist eine Schätzung; die automatische Platzierung passt sie an.']
  })

  const netCurrents = Object.fromEntries(Object.entries(currents).map(([k, v]) => [k, Math.round(v * 100) / 100]))
  // Sehr große Ströme: ehrlich sagen, was die Leiterbahn bräuchte (IPC-2221, 35 µm außen, 10 K) – als Bahn ist das nicht mehr
  // zu verlegen, es braucht Kupferflächen oder dickeres Kupfer. Masse zählt nicht (sie liegt ohnehin als Fläche).
  const wide = Object.entries(netCurrents).filter(([n, a]) => n !== 'GND' && ipc2221Width(a, 0.035) > WIDE_TRACK).sort((a, b) => b[1] - a[1])
  if (wide.length) {
    const text = `Große Ströme: ${wide.map(([n, a]) => `${n} bis ${de(a, 2)} A bräuchte als Leiterbahn ${de(ipc2221Width(a, 0.035))} mm (mit 70 µm Kupfer ${de(ipc2221Width(a, 0.07))} mm)`).join('; ')} – gerechnet nach IPC-2221 für 10 K Erwärmung, 35 µm Kupfer außen. Das geht nur als Kupferfläche: Der Leistungsteil (Einspeiseklemme, Schalter, Lastklemmen) wird als eigene Zone an eine Kante gesetzt, mit der Einspeisung in der Mitte der Reihe (nach jeder Seite fließt nur der halbe Strom), Stromschiene und Ausgänge als Flächen, die Zuleitung auf beiden Lagen mit Vias. Bräuchte die Schiene mit 35 µm mehr als 12 mm, wird mit 70 µm Kupfer (2 oz) gebaut – beim Bestellen so angeben. Nach dem Verlegen misst BoardLab die freie Kupferbreite jedes Strompfads nach (Bewertung: „Leistungsflächen tragen den Strom"); reicht sie nicht, gilt die Platine als nicht fertig. Klemmen, Zuleitung und Sicherung müssen den Strom ebenfalls tragen (Datenblatt).`
    warnings.push(text)
    if (loadDec) loadDec.risks.push(text)
  }
  return { req, blocks, gpio, decisions, board: { w, h, layers }, netCurrents, warnings: [...new Set(warnings)], blocking: [...new Set(blocking)], supply: supplyTree(req, blocks, netCurrents) }
}

/**
 * Auslegung der Spannungsmessung allein aus den Anforderungen – dieselbe Rechnung wie im Plan, für die Vorschlagskarte:
 * welches Netz gemessen wird, sein Bereich, die Grenze am Analogeingang des gewählten Controllers und der Teiler dazu.
 */
export function vsenseDesign(req: Requirements): { net: string; vLo: number; vHi: number; vAdc: number; r1: number; r2: number; ratio: number; mcu: string; text: string } {
  const { source, vMin, vMax } = req.power
  const ctl = controllerById(req.mcu), spec = ctl?.available && ctl.block ? ctl.spec : undefined
  const net = source === 'battery' ? 'VBAT' : source === 'usb' ? 'VBUS' : 'VIN'
  const vLo = source === 'battery' ? LIMITS.cell[0] : vMin, vHi = source === 'battery' ? LIMITS.cell[1] : vMax
  const vAdc = spec && req.mcu !== 'esp32s3' ? Math.min(2.5, spec.adc.vMax) : 2.5
  const dv = pickDivider(vHi * 1.15, vAdc), mcu = ctl?.short ?? 'ESP32-S3'
  const from = source === 'battery' ? 'die Zellspannung des Akkus' : source === 'usb' ? 'die 5 V vom USB' : 'die Gleichspannung von der Schraubklemme (hinter dem Verpolschutz)'
  const text = `Gemessen wird ${net} – ${from}, ${de(vLo)}–${de(vHi)} V. Teiler ${de(dv.r1 / 1000, 0)} kΩ / ${dv.r2 >= 1000 ? de(dv.r2 / 1000, 1) + ' kΩ' : dv.r2 + ' Ω'}, ausgelegt auf ${de(vHi * 1.15)} V (15 % Reserve) und höchstens ${de(vAdc)} V am Analogeingang des ${mcu}: ${de(vHi)} V ergeben ${de(vHi * dv.ratio, 2)} V am Pin.`
  return { net, vLo, vHi, vAdc, r1: dv.r1, r2: dv.r2, ratio: dv.ratio, mcu, text }
}

/** Entscheidung im Entscheidungsformat (Empfehlung / Warum / Alternativen / Risiken), für Bericht und Assistent. */
export function decisionText(d: Decision): string {
  const list = (a: string[]) => a.length ? a.map(x => '\n- ' + x).join('') : ' –'
  return `**${d.topic}**\n**Empfehlung:** ${d.choice}\n**Warum:** ${d.why}\n**Alternativen:**${list(d.alternatives)}\n**Risiken:**${list(d.risks)}`
}
