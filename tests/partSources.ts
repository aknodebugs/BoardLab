// Herkunft der Bauteildaten: Jede Zeile trägt einen Vermerk, und „Datenblatt“ steht nur mit Dokument und Lesetag da.
import { readFileSync } from 'node:fs'
import { findSeed, pinoutFor, seedOrigin, seedTypes, withOwn } from '../src/core/parts/db'
import { EVIDENCE } from '../src/core/parts/evidence'
import { hasMark, isRead, NOT_READ } from '../src/core/parts/origin'
import { batteryModel, bjtModel, diodeModel, icLoad, ledModel, mosfetModel, opModel, optoModel, parText, regRow, relayModel, tvsModel, vrefOf, zenerModel, type Par } from '../src/core/sim/models'
import { inputFamily } from '../src/core/review/physics'
import { gateLimit } from '../src/core/review/limits'

let bad = 0
const ok = (c: boolean, t: string) => { if (!c) bad++; console.log(`${c ? '  ok  ' : ' FEHLER'} ${t}`) }

console.log('Vermerk an jeder Zeile der Bauteildatenbank')
/** Zeilen, deren Name eine ganze Reihe meint: ein echter Typ daraus */
const REAL: Record<string, string> = { 'K78xx-1000R3': 'K7805-1000R3', 'K78xx-500R3': 'K7805-500R3', TPS6303x: 'TPS63031', 'IRM-30': 'IRM-30-24', 'IRM-20': 'IRM-20-24', 'IRM-10': 'IRM-10-24', 'IRM-05': 'IRM-05-24', STM32: 'STM32F103C8T6', ATtiny: 'ATTINY85', nRF52: 'NRF52832', GD32: 'GD32F103', PIC: 'PIC16F877A', SHT4x: 'SHT40', 'CH32V2/V3': 'CH32V203', PIC18FxxJ: 'PIC18F46J50', AT24C: 'AT24C256', 'W25Q (1,8 V)': 'W25Q128JW', W25Q: 'W25Q128JV' }
const rows = seedTypes.map(s => ({ s, d: findSeed(REAL[s.mpn] ?? s.mpn) }))
ok(rows.every(r => r.d?.mpn === r.s.mpn), `alle ${rows.length} Typen werden unter ihrem Namen gefunden (${rows.filter(r => r.d?.mpn !== r.s.mpn).map(r => r.s.mpn).join(', ') || 'keiner fehlt'})`)
const no = rows.filter(r => !hasMark(r.d?.src)); ok(!no.length, `jede Zeile trägt einen Vermerk (${no.map(r => r.s.mpn).join(', ') || 'keine Lücke'})`)
const pins = rows.flatMap(r => (r.d?.pinout ?? []).map(p => ({ mpn: r.s.mpn, ...p }))); ok(pins.length > 60 && pins.every(p => hasMark(p.src)), `jede der ${pins.length} Belegungen trägt einen Vermerk`)
ok(EVIDENCE.every(([, , src]) => hasMark(src)) && EVIDENCE.every(([, f, src]) => isRead(src) === (f !== '')), 'Fundstellen: Felder nur bei gelesenem Dokument')
const known = new Set(rows.flatMap(r => Object.keys(r.d ?? {}))), odd = EVIDENCE.flatMap(([re, f]) => f ? f.split(' ').filter(k => !known.has(k)).map(k => `${re.source}: ${k}`) : [])
ok(!odd.length, `Feldnamen der Fundstellen gibt es (${odd.join(', ') || 'alle bekannt'})`)
ok(rows.every(r => !r.d?.read?.length || isRead(r.d!.src)), 'ohne gelesenes Dokument gilt kein Feld als nachgelesen')

console.log('Der Vermerk gilt nur für das gelesene Feld und den gelesenen Typ')
const o = (t: string, k: 'vinMax' | 'rthJA' | 'idMax' | 'efficiency') => seedOrigin(findSeed(t)!, k)
ok(o('TLV1117LV33DCYR', 'vinMax').trust === 'datenblatt' && /SBVS160C.*nachgelesen \d{4}/.test(o('TLV1117LV33DCYR', 'vinMax').source), 'TLV1117LV: Eingangsspannung mit Dokument und Tag')
ok(o('LM2576', 'efficiency').trust === 'richtwert' && o('LM2576', 'efficiency').source.includes(NOT_READ), 'LM2576: Wirkungsgrad steht nicht im Dokument → Richtwert')
ok(o('NCP1117', 'vinMax').trust === 'richtwert' && o('AMS1117-3.3', 'vinMax').trust === 'datenblatt', 'NCP1117 erbt den Beleg des AMS1117 nicht')
ok(o('RT9013-33', 'vinMax').trust === 'richtwert' && /nicht nachgelesen/.test(o('RT9013-33', 'vinMax').source), 'RT9013: ehrlich als nicht nachgelesen')
const mine = withOwn(findSeed('IRFZ44N'), { idMax: 20 })!
ok(seedOrigin(mine, 'idMax').trust === 'eingabe' && seedOrigin(mine, 'vdsMax').trust === 'datenblatt', 'eigener Wert: Eingabe; die übrigen Felder behalten ihren Beleg')

console.log('Berichtigte Werte')
const f = (t: string) => findSeed(t)!
ok(f('IRLR7843').idMax === 30 && f('IRF3205').idMax === 75, 'IRLR7843 30 A, IRF3205 75 A: Grenze des Gehäuses (Infineon, Fußnote zum Dauerstrom)')
ok(f('2N7002').idMax === 0.115 && f('2N7002K').idMax === 0.3, '2N7002: 115 mA (onsemi, S. 2); 2N7002K bleibt ein eigener Typ')
ok(f('LM7905CT').vinMax === 25 && f('LM7912CT').vinMax === 35 && f('L7905CV').vinMax === 35, 'LM7905 von TI: 25 V, LM7912 35 V (SNOSBQ7C)')
ok(f('MCP1703-3302').dropout === 0.725 && f('MCP1702-3302').vinMax === 13.2 && f('MCP1700-3302').dropout === 0.18, 'MCP1702/1703: Abfall bis 0,725 V statt 0,18 V (DS22049F)')
ok(f('SPX3819M5-L-3-3').vinMax === 16 && f('LM358DR').vccMax === 30, 'SPX3819 bis 16 V; LM358 Betrieb bis 30 V (32 V ist zerstörend)')
ok(f('BSS84').vgsDrive === 5 && f('IRF520N').rthJC === 3.1 && f('TIP41C').rthJC === 1.67, 'BSS84: 10 Ω bei 5 V; IRF520N 3,1 K/W; TIP41C 1,67 K/W')
ok(f('UF4004').vf === 1 && f('UF4007').vf === 1.7 && f('SS16').vf === 0.75 && f('1N5817').vf === 0.45, 'Durchlassspannung folgt dem Typ innerhalb der Reihe')
const pin = (t: string, g: string) => pinoutFor(findSeed(t), g)?.pins.join(' ')
ok(pin('P2N2222A', 'TO-92') === 'C B E' && pin('PN2222A', 'TO-92') === 'E B C', 'P2N2222A ist gegenüber PN2222A gespiegelt')
ok(pin('TLV62568DBVR', 'SOT-23-5') === 'EN GND SW IN FB' && pin('AP63203WU', 'TSOT-23-6') === 'FB EN IN GND SW BOOT', 'TLV62568 und AP63203: Anschlussfolge aus dem Datenblatt')

console.log('Kennwerte der Simulation')
const src = readFileSync(new URL('../src/core/sim/models.ts', import.meta.url), 'utf8')
const types = [...rows.map(r => r.s.mpn), ...['BAT43', 'US1M', 'BAS70', '1N4148W', 'BC847C', 'BC547B', '2N3055', 'MCP6002', 'MCP6004', 'LM324', 'LM393', 'LM339', 'TL072', 'LM317', 'LM1117', 'AP2112', 'TPS54331', 'TPS54360', 'MT3608', 'SX1308', 'PC817B', 'BZX84C5V1', '1N4733A', 'SMAJ24A', 'SMBJ24A', 'SRD-05VDC-SL-C', 'G5LA-14 12VDC', 'CR2032', '18650']]
const pars: { t: string; p: Par }[] = types.flatMap(t => {
  const r = regRow(t), v = vrefOf(t), all: Record<string, Par>[] = [diodeModel(t).par, zenerModel(t)?.par ?? {}, tvsModel(t)?.par ?? {}, mosfetModel(t).par, bjtModel(t).par, opModel(t)?.par ?? {}, optoModel(t)?.par ?? {}, relayModel(t)?.par ?? {}, batteryModel(t)?.par ?? {}]
  const l = icLoad(t, undefined, undefined); if (l) all.push({ i: l.i })
  return [...all.flatMap(x => Object.values(x)), ...[r && { typ: 0, unit: '', trust: r.trust ?? 'datenblatt', src: r.src }, v && { typ: v.typ, unit: 'V', trust: v.trust, src: v.src }].filter((x): x is Par => !!x)].map(p => ({ t, p }))
})
for (const c of ['rot', 'grün', 'blau', '150060RS75000', '150060BS75000', 'weiß', '150060YS75000', '150060VS75000', '150060GS75000']) pars.push(...Object.values(ledModel(c).par).map(p => ({ t: c, p })))
const lie = pars.filter(x => x.p.trust === 'datenblatt' && !isRead(x.p.src)); ok(!lie.length, `${pars.length} Kennwerte: „datenblatt“ nur mit Dokument und Lesetag (${[...new Set(lie.map(x => `${x.t}: ${x.p.src.slice(0, 60)}`))].slice(0, 5).join(' | ') || 'keine Lücke'})`)
const lines = src.split('\n').filter(l => /trust: 'datenblatt'|, 'datenblatt'[,)]/.test(l) && !/GEL|nachgelesen|^\s*(\/\/|par:|Vz|Rz|Vbr|Vc)|BC_SRC|TI358|TI393/.test(l)); ok(!lines.length, `keine Tabellenzeile „datenblatt“ ohne Vermerk (${lines[0]?.slice(0, 90) ?? 'keine'})`)
const sink = opModel('LM393')!.par.Isink; ok(sink.trust === 'richtwert' && sink.min === 6 && /^16 mA/.test(parText(sink)), 'LM393: 16 mA ist ein Richtwert, garantiert sind 6 mA')
ok(['AO3400', 'AO3401', 'SI2301', 'SI2302', 'IRLML2502', 'IRLML6402', 'IRLML6344', 'IRLZ34N', 'IRLZ44N'].every(t => isRead(gateLimit(t)?.from)), 'Gate-Grenzen des Prüfstands mit Fundstelle')

const fams = [['74AHCT125', 5], ['74HCT125', 5], ['74AHC125', 5], ['74HC595', 5], ['74LVC245', 3.3], ['74LVC1G125', 5], ['CD4017', 5], ['ATMEGA328P', 5]].map(([t, v]) => inputFamily(t as string, v as number))
ok(fams.every(x => x && hasMark(x.src)), 'Eingangsschwellen der Logikfamilien mit Vermerk')
const mcu = /const MCU: [\s\S]*?\n\]/.exec(readFileSync(new URL('../src/core/review/power.ts', import.meta.url), 'utf8'))![0].match(/src: '[^']*'/g)!
ok(mcu.length >= 7 && mcu.every(hasMark), `Mindestspannungen von ${mcu.length} Controllern mit Vermerk`)

console.log(bad ? `\n${bad} FEHLER` : '\nalles in Ordnung')
if (bad) process.exit(1)
