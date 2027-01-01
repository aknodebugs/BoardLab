// Musterplatinen, alle selbst gebaut. Jede ist sauber: Es dürfen genau die unter „hinweise" genannten Punkte kommen, sonst nichts.
import type { Board } from '../../src/core/model'
import { Bau } from './kit'
import type { Muster } from './check'

const rand = (b: Bau, net: string, pts: string) => b.via(net, ...pts.split(' '))

/** 1 · Zweilagige LED-Platine: 5 V an der Stiftleiste, drei LEDs mit Vorwiderstand, Masse beidseitig */
function led(): Bau {
  const b = new Bau('Muster LED', 40, 30)
  b.put('ST2', 'J1', 5, 15, '+5V GND', { rot: 90 })
  for (let i = 0; i < 3; i++) {
    const y = 7 + i * 8
    b.put('R=1k', `R${i + 1}`, 18, y, `+5V LED_${i + 1}`).put('LED=rot', `D${i + 1}`, 28, y, `GND LED_${i + 1}`, { rot: 180 })
    b.way('F.Cu', 0.3, `R${i + 1}.2 D${i + 1}.2`).tap(0.4, [`D${i + 1}.1`, 2, 0])
  }
  b.way('F.Cu', 0.8, 'R1.1 14,7 _14,23 R3.1', '+5V').way('F.Cu', 0.8, 'R2.1 14,15').way('F.Cu', 0.8, 'J1.1 ~14,15')
  rand(b, 'GND', '3,3 37,3 3,27 37,27 22,11 22,19')
  return b.pour('F.Cu', 'GND').pour('B.Cu', 'GND')
}
/** 2 · Vier Lagen mit durchgehenden Flächen: Regler, Mikrocontroller mit Quarz, I²C-Stecker, LED */
function lagen4(): Bau {
  const b = new Bau('Muster 4 Lagen', 60, 45, 4)
  b.put('ST2', 'J1', 7, 12, '+5V GND', { rot: 90 }).put('LDO', 'U1', 19, 14, 'GND +3V3 +5V').put('C0805=10uF 25V', 'C1', 13.4, 18, '+5V GND', { rot: 270 }).put('C0805=22uF 10V', 'C2', 26, 15, '+3V3 GND', { rot: 270 })
  b.put('MCU', 'U2', 38, 22, '- - GND +3V3 GND +3V3 XTAL1 XTAL2 - - - - - - - - LED +3V3 - AREF GND - - - - - SDA SCL RESET - - -')
  b.put('C=100nF 16V', 'C3', 30, 21.2, '+3V3 GND', { rot: 90 }).put('C=100nF 16V', 'C4', 46.5, 21.3, 'AREF GND', { rot: 90 }).put('C=100nF 16V', 'C5', 46.5, 24.8, '+3V3 GND', { rot: 270 })
  b.put('QUARZ=8MHz', 'Y1', 28.5, 27, 'XTAL1 GND XTAL2 GND').put('C=22pF 50V', 'C6', 27.4, 31, 'XTAL1 GND', { rot: 270 }).put('C=22pF 50V', 'C7', 31.6, 27.5, 'XTAL2 GND', { rot: 270 })
  b.put('R=10k', 'R1', 34.5, 15.5, '+3V3 RESET').put('R=4k7', 'R2', 35.5, 12, 'SCL +3V3', { rot: 90 }).put('R=4k7', 'R3', 43, 12.8, 'SDA +3V3').put('ST4', 'J2', 45, 4, 'SCL SDA +3V3 GND')
  b.put('R=1k', 'R4', 50, 27.5, 'LED LED_A').put('LED=grün', 'D1', 55, 27.5, 'GND LED_A', { rot: 180 })
  b.way('F.Cu', 0.8, 'J1.1 C1.1 U1.3').way('F.Cu', 1, 'U1.2 U1.2#1 ~C2.1 28.5,14.05').via('+3V3', '28.5,14.05', '28.5,13.2', '28.5,14.9').way('F.Cu', 0.6, '28.5,13.2 28.5,14.9', '+3V3')
  b.way('F.Cu', 0.35, 'U2.4 ~C3.1').way('F.Cu', 0.35, 'U2.3 ~C3.2').tap(0.35, ['U2.6', 1.6, 0], ['U2.5', 1.6, 0], ['C3.1', -1.2, 0], ['C3.2', -1.2, 0], ['C5.1', 1.2, 0], ['R1.1', -1.2, 0], ['R2.2', 0, -1.2], ['R3.2', 1.2, 0])
  b.way('F.Cu', 0.25, 'U2.7 25.5,24 25.5,27.85 Y1.1 C6.1').way('F.Cu', 0.25, 'U2.8 ~Y1.3 ~C7.1')
  b.way('F.Cu', 0.35, 'U2.18 C5.1').way('F.Cu', 0.3, 'U2.20 ~C4.1').way('F.Cu', 0.25, 'U2.17 R4.1').way('F.Cu', 0.25, 'R4.2 D1.2')
  b.way('F.Cu', 0.25, 'U2.28 38.4,9.5 J2.1').way('F.Cu', 0.25, 'U2.27 39.2,9.5 J2.2').way('F.Cu', 0.25, '38.4,12.825 R2.1').way('F.Cu', 0.25, '39.2,12.8 R3.1').way('F.Cu', 0.25, 'U2.29 |R1.2')
  rand(b, 'GND', '3,3 57,3 3,42 57,42 30,38 57.5,27.5 24,17.5 14,10 30,30 48.5,26 48.5,20')
  return b.pour('F.Cu', 'GND').pour('In1.Cu', 'GND').pour('In2.Cu', '+3V3').pour('B.Cu', 'GND')
}
const eeprom = (b: Bau, o: { side?: 'bottom' } = {}) => b.put('ST4', 'J1', 5, 12, 'SDA SCL +3V3 GND', { rot: 90 }).put('EEP', 'U1', 18, 12, 'GND GND GND GND SDA SCL GND +3V3')
  .put('R=4k7', 'R1', 11, 17.6, 'SDA +3V3', { rot: 270, ...o }).put('R=4k7', 'R2', 25.5, 13.9, 'SCL +3V3', { rot: 270, ...o }).put('C=100nF 16V', 'C1', 23.5, 9.5, '+3V3 GND', { rot: 90, ...o })
/** 3 · Sacklöcher: Speicher auf vier Lagen, Masse über Vias nur bis zur ersten Innenlage */
function blind(): Bau {
  const b = eeprom(new Bau('Muster Sackloch', 30, 24, 4))
  b.way('F.Cu', 0.25, 'J1.1 ~20.475,15.81 U1.5').way('F.Cu', 0.25, '11,15.81 R1.1').way('B.Cu', 0.25, 'J1.2 23,12.635').via('SCL', '23,12.635').way('F.Cu', 0.25, 'U1.6 23,12.635 R2.1').way('F.Cu', 0.4, 'U1.8 C1.1')
  b.tap(0.35, ['R1.2', 1.3, 0], ['R2.2', 0, 1.3], ['C1.1', 1.5, 0])
  for (const [x, y] of [[13.4, 10.1], [13.4, 13.9], [23.5, 7.2]]) b.b.vias.push({ at: { x, y }, d: 0.6, drill: 0.3, net: b.net('GND'), span: ['F.Cu', 'In1.Cu'] })
  rand(b, 'GND', '2,2 28,2 2,22 28,22')
  return b.pour('F.Cu', 'GND').pour('In1.Cu', 'GND').pour('In2.Cu', '+3V3').pour('B.Cu', 'GND')
}
/** 4 · Schaltregler 12 V → 5 V mit Freilaufdiode, Drossel und Elkos */
function buck(): Bau {
  const b = new Bau('Muster Schaltregler', 70, 40)
  b.put('KL', 'J1', 5.5, 14, '+12V GND', { rot: 90 }).put('BUCK', 'U1', 25, 20, '+12V SW GND +5V GND').put('C1206=10uF 50V', 'C2', 12.3, 18, '+12V GND', { rot: 270 }).put('ELKO=220uF 35V', 'C1', 11, 30.5, '+12V GND')
  b.put('SMA=SS34', 'D1', 24.5, 10, 'SW GND', { rot: 270 }).put('L=33uH', 'L1', 40, 9, 'SW +5V').put('ELKO=470uF 16V', 'C3', 51.3, 20, '+5V GND', { rot: 270 }).put('KL', 'J2', 63, 14, '+5V GND', { rot: 90 })
  b.way('F.Cu', 1.2, 'J1.1 C2.1 U1.1').way('F.Cu', 1.5, 'J1.1 5.5,28.25 C1.1').way('F.Cu', 1, 'C2.2 U1.3')
  b.way('F.Cu', 1.1, 'U1.2 21.3,18.3').way('F.Cu', 1.5, '21.3,18.3 21.3,8 D1.1', 'SW').way('F.Cu', 1.5, 'D1.1 ~L1.1').way('F.Cu', 2, 'D1.2 24.5,17')
  b.way('F.Cu', 2, 'L1.2 C3.1 ~J2.1').way('F.Cu', 0.35, 'U1.4 13.9,21.7 13.9,25.5 14.9,26.5 52.6,26.5 53.6,25.5 53.6,16.75 C3.1')
  rand(b, 'GND', '3,3 67,3 3,37 67,37 26,15.5 30,15.5 26,24.5 30,24.5 28,20 26,20 30,20 14.6,19.5 14.3,20.4 30,33 48.5,29 22,34')
  return b.pour('F.Cu', 'GND', { connect: 'solid' }).pour('B.Cu', 'GND').regeln({ classes: [{ name: 'Leistung', nets: ['+12V', 'SW'], current: 2 }] })
}
/** 5 · Netzspannung: Klemme, Sicherung, Netzteilmodul, Relais; Kleinspannung mit Abstand auf der rechten Seite */
function netz(): Bau {
  const b = new Bau('Muster Netzspannung', 95, 60)
  b.put('NKL=230V AC', 'J1', 8, 14, 'L N', { rot: 90 }).put('NKL=230V AC', 'J2', 8, 48, 'L_OUT N', { rot: 90 }).put('HALTER=T2A 250V', 'F1', 19, 30, 'L_F L', { rot: 90 })
  b.put('NETZTEIL', 'PS1', 40, 14, 'N L_F GND +5V').put('RELAIS', 'K1', 40, 42, 'COIL +5V L_OUT L_F', { rot: 180 })
  b.put('SOD=1N4148W', 'D1', 56, 42, '+5V COIL', { rot: 270 }).put('NMOS=AO3400A', 'Q1', 64, 42, 'GATE GND COIL', { rot: 180 }).put('R=100R', 'R1', 70, 42.95, 'GATE REL_EIN').put('R=10k', 'R2', 67, 46, 'GATE GND', { rot: 270 })
  b.put('ELKO=100uF 16V', 'C1', 66, 14, '+5V GND').put('ST3', 'J3', 88, 38, 'REL_EIN GND +5V', { rot: 90 }).loch('H1', 90, 5).loch('H2', 90, 55)
  b.way('F.Cu', 2, 'J1.2 ~PS1.1').way('F.Cu', 2, 'J1.2 2.6,10.19 2.6,44.19 J2.2').way('F.Cu', 2, 'J1.1 F1.2').way('F.Cu', 2, 'F1.1 25.3,41.25 PS1.2').way('F.Cu', 2, '25.3,38.25 K1.4').way('F.Cu', 2, 'K1.3 J2.1')
  b.way('F.Cu', 0.8, 'PS1.4 54.7,33.55 K1.2 ~D1.1').way('F.Cu', 0.8, 'K1.1 ~D1.2 ~Q1.3').way('F.Cu', 0.8, 'PS1.4 ~J3.3').way('F.Cu', 0.8, '62.75,21.7 C1.1')
  b.way('F.Cu', 0.3, 'Q1.1 R1.1').way('F.Cu', 0.3, '67,42.95 R2.1').way('F.Cu', 0.3, 'R1.2 ~J3.1')
  rand(b, 'GND', '60,4 80,4 60,56 80,56 92,30 74,14 74,30 64.94,39 67,49')
  return b.pour('F.Cu', 'GND', { x0: 46 }).pour('B.Cu', 'GND', { x0: 46 }).regeln({ classes: [{ name: 'Netz', nets: ['L', 'N', 'L_F', 'L_OUT'], clearance: 2.5, inner: 2.5, current: 1.5 }] })
}
/** 6 · USB-C-Gerät: CC-Abschluss, Sicherung, Regler 3,3 V, Datenpaar zur Stiftleiste */
function usbc(): Bau {
  const b = new Bau('Muster USB-C', 45, 30)
  b.put('USBC', 'J1', 4.2, 15, 'GND VBUS CC1 USB_DP USB_DN - VBUS GND CC2 USB_DP USB_DN - GND', { rot: 270 }).put('R=5k1', 'R1', 14, 12.6, 'CC1 GND').put('R=5k1', 'R2', 14, 17.6, 'CC2 GND')
  b.put('SI=500mA 16V', 'F1', 15, 9, 'VBUS +5V').put('C0805=10uF 25V', 'C1', 19, 8.2, '+5V GND', { rot: 90 }).put('LDO', 'U1', 25, 9, 'GND +3V3 +5V').put('C0805=22uF 10V', 'C2', 33, 10, '+3V3 GND', { rot: 270 }).put('ST4', 'J2', 40, 15, 'GND USB_DP USB_DN +3V3', { rot: 90 })
  b.way('F.Cu', 0.2, 'J1.B7 7.1,14.25 7.1,15.25 J1.A7').way('F.Cu', 0.2, 'J1.A6 9.5,14.75 9.5,15.75 J1.B6').way('F.Cu', 0.2, 'J1.B7 36,14.25 ~J2.3').way('F.Cu', 0.2, '9.5,14.75 36,14.75 ~J2.2', 'USB_DP')
  b.way('F.Cu', 0.2, 'J1.A5 ~R1.1').way('F.Cu', 0.2, 'J1.B5 ~R2.1').way('F.Cu', 0.5, 'J1.A4 10.5,12.55 F1.1').way('F.Cu', 0.5, 'J1.A9 10.5,17.45').via('VBUS', '10.5,12.55', '10.5,17.45').way('B.Cu', 0.8, '10.5,12.55 10.5,17.45', 'VBUS')
  b.way('F.Cu', 0.8, 'F1.2 C1.1 U1.3').way('F.Cu', 1, 'U1.2 U1.2#1 C2.1').way('F.Cu', 0.8, 'C2.1 ~J2.4')
  rand(b, 'GND', '2,2 43,2 2,28 43,28 16.5,12.6 16.5,17.6 19,5.5 20.5,4.5 33,12.8 25,17 25,12.8 12,20')
  b.marke('FID1', 5, 26.5).marke('FID2', 41.5, 5).marke('FID3', 38, 26)
  return b.pour('F.Cu', 'GND').pour('B.Cu', 'GND')
}
/** 7 · Funkmodul mit Antennenfeld am Platinenrand, Regler, UART-Leiste */
function funk(): Bau {
  const b = new Bau('Muster Funk', 46, 46)
  b.put('WROOM', 'U1', 22, 10, '+3V3 EN - - - - IO8 IO9 GND - RXD TXD - - - IO2 - - GND')
  b.put('C=100nF 16V', 'C2', 9.2, 6.8, '+3V3 GND', { rot: 270 }).put('C0805=10uF 10V', 'C1', 5.4, 6.95, '+3V3 GND', { rot: 270 }).put('R=10k', 'R1', 9.5, 11, '+3V3 EN').put('C=1uF 16V', 'C3', 9.5, 13.1, 'EN GND', { rot: 180 })
  b.put('R=10k', 'R2', 9.5, 15.2, '+3V3 IO8').put('R=10k', 'R3', 9.5, 17.3, '+3V3 IO9').put('ST2', 'J3', 12.67, 25.5, 'IO9 GND').put('R=10k', 'R4', 35, 9, 'IO2 +3V3').put('ST4', 'J2', 39, 14, 'GND RXD TXD +3V3', { rot: 90 })
  b.put('LDO', 'U2', 16, 33, 'GND +3V3 +5V').put('C0805=22uF 10V', 'C5', 5, 34, '+3V3 GND', { rot: 270 }).put('C0805=10uF 25V', 'C4', 9.5, 38, '+5V GND', { rot: 180 }).put('ST2', 'J1', 36, 40, '+5V GND')
  b.way('F.Cu', 0.6, 'C1.1 7.2,6 7.2,33 U2.2', '+3V3').way('F.Cu', 0.6, '7.2,6 U1.1').way('F.Cu', 0.6, '7.2,33.05 C5.1').way('F.Cu', 1, 'U2.2 U2.2#1')
  for (const r of ['R1.1', 'R2.1', 'R3.1']) b.way('F.Cu', 0.35, `7.2,${b.pad(r).at.y} ${r}`)
  b.way('F.Cu', 0.25, 'U1.2 11.4,7.5 11.4,11 R1.2').way('F.Cu', 0.25, '11.4,11 ~C3.1').way('F.Cu', 0.25, 'U1.7 R2.2').way('F.Cu', 0.25, 'U1.8 ~R3.2 11.4,18.375 J3.1')
  b.way('F.Cu', 0.8, 'U2.3 C4.1 ~J1.1').way('F.Cu', 0.5, 'U2.2#1 43.5,33 43.5,10.19 J2.4').way('F.Cu', 0.35, 'R4.2 ~J2.4').way('F.Cu', 0.25, 'U1.16 R4.1').way('F.Cu', 0.25, 'U1.11 ~J2.2').way('F.Cu', 0.25, 'U1.12 ~J2.3')
  b.b.pourCutouts = [{ layer: '*', poly: [{ x: 11, y: 0 }, { x: 33, y: 0 }, { x: 33, y: 4.5 }, { x: 11, y: 4.5 }], bans: ['track', 'via', 'pour', 'part'], part: 'U1' }]
  rand(b, 'GND', '2,2 44,2 2,44 44,44 21,10.5 23,10.5 21,12.5 23,12.5 22,25 28,22 22,19 9.2,9.2 3.4,7.9 7,38 3,35 24,40 30,28 36,20')
  return b.pour('F.Cu', 'GND').pour('B.Cu', 'GND')
}
/** 8 · Motortreiber 12 V / 2 A */
function motor(): Bau {
  const b = new Bau('Muster Motor', 56, 36)
  b.put('MOT', 'U1', 25, 18, 'GND IN2 IN1 ILIM +12V OUT1 GND OUT2 GND').put('KL', 'J1', 18, 29, '+12V GND', { rot: 180 }).put('KL', 'J2', 49, 17.5, 'OUT1 OUT2', { rot: 90 }).put('ST4', 'J3', 6, 17, 'GND IN1 IN2 GND', { rot: 90 })
  b.put('C=100nF 50V', 'C2', 30.5, 22.6, '+12V GND', { rot: 270 }).put('ELKO=470uF 35V', 'C1', 37, 28, '+12V GND').put('R=33k', 'R1', 17.5, 20.3, 'ILIM GND', { rot: 180 })
  b.way('F.Cu', 1, 'U1.6 38,18.635 ~J2.1').way('F.Cu', 0.8, 'U1.8 29.5,16.095').way('F.Cu', 1.2, '29.5,16.095 J2.2', 'OUT2').way('F.Cu', 0.8, 'U1.5 28.6,19.905 C2.1').way('F.Cu', 1, 'U1.5 27.475,28').way('F.Cu', 1.2, '27.475,28 C1.1').way('F.Cu', 2, 'J1.1 ~27.475,28')
  b.way('F.Cu', 0.25, 'U1.4 R1.1').way('F.Cu', 0.25, 'J3.2 U1.3').way('F.Cu', 0.25, 'J3.3 U1.2')
  rand(b, 'GND', '2,2 54,2 2,34 54,34 24.4,17.4 25.6,17.4 24.4,18.6 25.6,18.6 25,14 20.5,14.5 30.5,25 43,30 15,22 28,13 40,23 12,12')
  return b.pour('F.Cu', 'GND', { connect: 'solid' }).pour('B.Cu', 'GND').regeln({ classes: [{ name: 'Leistung', nets: ['+12V', 'OUT1', 'OUT2'], current: 2 }] })
}
/** 9 · Nutzen: zwei gleiche Platinen, Frässchlitz mit Steg und Perforation, Ränder mit Passermarken */
function nutzen(): Bau {
  const b = new Bau('Muster Nutzen', 56, 34)
  for (const [k, x, s] of [[0, 0, ''], [100, 30, '_2']] as const) {
    b.put('ST2', `J${k + 1}`, x + 4, 17, `+5V${s} GND${s}`, { rot: 90 }).put('R=1k', `R${k + 1}`, x + 11, 18.27, `+5V${s} LED${s}`).put('LED=rot', `D${k + 1}`, x + 18, 18.27, `GND${s} LED${s}`, { rot: 180 })
    b.way('F.Cu', 0.5, `J${k + 1}.1 R${k + 1}.1`).way('F.Cu', 0.3, `R${k + 1}.2 D${k + 1}.2`)
    rand(b, `GND${s}`, `${x + 3},9 ${x + 22},9 ${x + 3},25 ${x + 22},25 ${x + 21},18.27`)
    for (const l of ['F.Cu', 'B.Cu']) b.pour(l, `GND${s}`, { x0: x + 1, x1: x + 25, y0: 7, y1: 27 })
  }
  const box = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
  b.b.outline.push(box(27, 6, 29, 14.5), box(27, 19.5, 29, 28))
  for (let i = 0; i < 4; i++) b.loch(`MB${i + 1}`, 27, 15.5 + i, 0.5)
  return b.marke('FID1', 3, 3).marke('FID2', 53, 3).marke('FID3', 3, 31)
}
/** 10 · Bauteile auf der Unterseite */
function unten(): Bau {
  const b = eeprom(new Bau('Muster Unterseite', 30, 24), { side: 'bottom' })
  b.way('F.Cu', 0.25, 'J1.1 ~20.475,15.81 U1.5').via('SDA', '9.5,15.81').way('B.Cu', 0.25, '9.5,15.81 R1.1').way('F.Cu', 0.25, 'U1.6 23,12.635').via('SCL', '23,12.635').way('B.Cu', 0.25, 'J1.2 23,12.635 R2.1')
  b.way('F.Cu', 0.5, 'J1.3 8.23,7.5 20.475,7.5 U1.8').way('F.Cu', 0.5, 'U1.8 22,10.095').via('+3V3', '22,10.095').way('B.Cu', 0.5, '22,10.095 C1.1').way('B.Cu', 0.5, 'C1.1 27.5,10.275 27.5,14.725 R2.2').way('B.Cu', 0.5, 'R2.2 25.5,20.5 _11,20.5 R1.2')
  rand(b, 'GND', '2,2 28,2 2,22 28,22 13.4,12 18,12 23.5,6.5')
  return b.pour('F.Cu', 'GND').pour('B.Cu', 'GND')
}
/** 11 · Aufsteckmodul mit halben Randkontakten und Langloch-Ausschnitt */
function kante(): Bau {
  const b = new Bau('Muster Randkontakte', 24, 18)
  b.put('RAND', 'J1', 0, 9, '+3V3 IN OUT GND', { rot: 90 }).put('RAND', 'J2', 24, 9, 'GND LED - +3V3', { rot: 90 })
  b.put('R=1k', 'R1', 8, 10, 'IN OUT').put('C=100nF 16V', 'C1', 8, 6.2, 'OUT GND', { rot: 180 }).put('R=1k', 'R2', 17.5, 13.5, '+3V3 LED')
  b.way('F.Cu', 0.3, '0.5,10 R1.1').way('F.Cu', 0.3, '0.5,8 8.8,8 ~R1.2').way('F.Cu', 0.3, '8.8,8 ~C1.1').way('F.Cu', 0.4, '0.5,12 R2.1').way('F.Cu', 0.4, '14.5,13.5 14.5,6 23.5,6', '+3V3').way('F.Cu', 0.3, 'R2.2 23.5,10').way('F.Cu', 0.4, '0.5,6 ~C1.2')
  rand(b, 'GND', '2,2 22,2 2,16 22,16 10.5,4 21.5,13.5')
  b.b.outline.push([{ x: 11, y: 7.5 }, { x: 11.5, y: 7 }, { x: 12, y: 7 }, { x: 12.5, y: 7.5 }, { x: 12.5, y: 11 }, { x: 12, y: 11.5 }, { x: 11.5, y: 11.5 }, { x: 11, y: 11 }])
  return b.pour('F.Cu', 'GND').pour('B.Cu', 'GND')
}
/** 12 · Schaltstufe mit gezeichnetem Schaltplan (Drähte, Versorgungssymbole) statt reiner Beschriftungen */
function plan(): Bau {
  const b = new Bau('Muster Schaltplan', 44, 28)
  b.put('ST3', 'J1', 5, 14, 'EIN GND +12V', { rot: 90 }).put('R=220R', 'R1', 14, 16.54, 'EIN GATE').put('R=10k', 'R2', 18, 19.5, 'GATE GND', { rot: 270 }).put('NMOS=AO3400A', 'Q1', 24, 15.59, 'GATE GND LED_K')
  b.put('LED=rot', 'D1', 31, 11, 'LED_K LED_A', { rot: 90 }).put('R1206=1k', 'R3', 24, 6.5, '+12V LED_A').put('C1206=10uF 50V', 'C1', 12, 8, '+12V GND', { rot: 270 })
  b.way('F.Cu', 0.3, 'J1.1 R1.1').way('F.Cu', 0.3, 'R1.2 ~Q1.1').way('F.Cu', 0.3, '18,16.54 R2.1', 'GATE').way('F.Cu', 0.4, 'Q1.3 28,15.59 ~D1.1').way('F.Cu', 0.4, 'R3.2 ~D1.2').way('F.Cu', 0.8, 'J1.3 ~C1.1').way('F.Cu', 0.8, 'C1.1 ~R3.1')
  rand(b, 'GND', '2,2 42,2 2,26 42,26 14,9.5 20,19 18,21.7 35,18')
  return b.pour('F.Cu', 'GND').pour('B.Cu', 'GND')
}
/** 13 · Leuchtdioden mit Datenleitung über einen Pegelwandler, Lüfter am MOSFET, Mikrocontroller an 3,3 V */
function pixel(): Bau {
  const b = new Bau('Muster Pixel', 60, 40)
  b.put('MCU', 'U1', 20, 20, '- - GND +3V3 GND +3V3 - - - - - DATA - - - - - +3V3 - - GND - LUEFTER - - - - - RESET - - -').put('ST3', 'J1', 4, 20, '+5V +3V3 GND', { rot: 90 }).put('R=10k', 'R1', 16.5, 13.5, '+3V3 RESET')
  b.put('C=100nF 16V', 'C1', 12.9, 19.2, '+3V3 GND', { rot: 90 }).put('C=100nF 16V', 'C6', 12.9, 22.625, '+3V3 GND', { rot: 90 }).put('C=100nF 16V', 'C2', 28.2, 22.8, '+3V3 GND', { rot: 270 }).put('PEGEL', 'U2', 20.5, 29.5, 'GND DATA GND DATA_5V +5V').put('C=100nF 16V', 'C3', 24.6, 27.775, '+5V GND', { rot: 90 })
  b.put('R=330R', 'R2', 31, 31.6, 'DATA_5V DIN').put('ALED', 'LED1', 38, 30, '+5V DOUT_1 GND DIN', { rot: 180 }).put('ALED', 'LED2', 50, 30, '+5V - GND DOUT_1', { rot: 180 }).put('C=100nF 16V', 'C4', 42.6, 33.7, '+5V GND').put('C=100nF 16V', 'C5', 54.6, 33.7, '+5V GND')
  b.put('R=100R', 'R3', 29, 18, 'LUEFTER GATE').put('R=10k', 'R4', 32.5, 20, 'GATE GND', { rot: 270 }).put('NMOS=AO3400A', 'Q1', 36, 18.95, 'GATE GND LUEFTER_M').put('ST2', 'J2', 50, 18, '+5V LUEFTER_M').put('SMA=SS14', 'D1', 50, 12, '+5V LUEFTER_M')
  b.way('F.Cu', 0.5, 'J1.2 C1.1').way('F.Cu', 0.35, 'U1.4 ~C1.1').way('F.Cu', 0.35, 'U1.6 ~C6.1').way('F.Cu', 0.35, 'C6.2 U1.5').way('F.Cu', 0.35, 'U1.4 17.4,19.6 17.4,21.2 U1.6').way('F.Cu', 0.35, '17.4,21.2 18.2,22 U1.18 C2.1', '+3V3').way('F.Cu', 0.35, 'C1.2 U1.3').way('F.Cu', 0.4, '9,20 9,13.5 R1.1').way('F.Cu', 0.25, 'U1.29 |R1.2')
  b.way('F.Cu', 0.8, 'J1.1 4,33.6 5.4,35 57,35 58,34 58,8 48,8 D1.1').way('F.Cu', 0.8, 'D1.1 J2.1').way('F.Cu', 0.5, '26.5,35 26.5,33.8', '+5V').via('+5V', '26.5,33.8', '26.5,28.55').way('B.Cu', 0.5, '26.5,33.8 26.5,28.55', '+5V').way('F.Cu', 0.5, '26.5,28.55 C3.1 U2.5')
  b.way('F.Cu', 0.8, 'LED1.1 40.45,35').way('F.Cu', 0.5, '40.45,33.7 C4.1').way('F.Cu', 0.8, 'LED2.1 52.45,35').way('F.Cu', 0.5, '52.45,33.7 C5.1')
  b.way('F.Cu', 0.25, 'U1.12 19.6,25.7 17.8,27.5 17.8,29.5 U2.2').way('F.Cu', 0.25, 'U2.4 R2.1').way('F.Cu', 0.25, 'R2.2 LED1.4').way('F.Cu', 0.25, 'LED1.2 43,28.4 46.2,31.6 LED2.4')
  b.way('F.Cu', 0.25, 'U1.23 R3.1').way('F.Cu', 0.25, 'R3.2 Q1.1').way('F.Cu', 0.25, '32.5,18 R4.1').way('F.Cu', 0.8, 'Q1.3 39.49,21.5 49,21.5 J2.2').way('F.Cu', 0.8, 'J2.2 D1.2')
  rand(b, 'GND', '2,2 57,2 2,38 58,38 33.5,28.4 45.5,28.4 12.2,16.9 20,18 24.6,25.4 30,24.5 30,12 38,8 20,8 44,26 12,28 22,37 40,37 34.2,22 28.2,25.2')
  return b.pour('F.Cu', 'GND').pour('B.Cu', 'GND')
}
const K_DC: Record<string, number> = { 'entwurf:warn:reverse-polarity': 1, 'entwurf:warn:cable-tvs': 1 }
export const BAUER: Record<string, { was: string; bau: () => Bau; hinweise: Record<string, number>; fehlalarm?: Muster['fehlalarm']; nach?: (b: Board) => void }> = {
  led: { was: 'zweilagige LED-Platine', bau: led, hinweise: {} },
  lagen4: { was: 'vier Lagen mit Flächen', bau: lagen4, hinweise: { 'platine:info:format': 1, 'bestellung:info:format': 1, 'emv:info:abblock-weit': 1, 'entwurf:info:mcu-offen': 1, 'entwurf:info:review-offen': 1, 'platine:warn:quarz-ungleich': 1 } }, // review-offen: Der Quarz trägt weder ESR noch Lastkapazität. XTAL1 läuft um den Kondensator herum: 14 gegen 5 mm
  blind: { was: 'Sacklöcher', bau: blind, hinweise: { 'drc:warn:via': 1, 'bestellung:stop:blind-vias': 1, 'entwurf:info:review-offen': 1 } }, // review-offen: Strom der Versorgungsfläche nicht eingetragen
  buck: { was: 'Schaltregler', bau: buck, hinweise: { ...K_DC, 'entwurf:info:mlcc-dc-bias': 1 /* Mindestkapazität des Reglers nicht hinterlegt */, 'emv:info:hotloop': 1 } },
  netz: { was: 'Netzspannung mit Relais', bau: netz, hinweise: { 'entwurf:info:review-offen': 1 } }, // review-offen: Das Gate kommt von einem Stecker
  usbc: { was: 'USB-C-Gerät', bau: usbc, hinweise: { 'bestellung:info:gemischt': 1 } },
  funk: { was: 'Funkmodul', bau: funk, hinweise: { 'entwurf:info:mcu-access': 1 } },
  motor: { was: 'Motortreiber', bau: motor, hinweise: { 'entwurf:warn:reverse-polarity': 1, 'entwurf:warn:cable-tvs': 1, 'strom:info:tight': 3 } },
  nutzen: { was: 'Nutzen', bau: nutzen, hinweise: {} },
  unten: { was: 'Bauteile unten', bau: unten, hinweise: { 'bestellung:warn:both-sides': 1 } },
  kante: { was: 'Randkontakte und Schlitz', bau: kante, hinweise: { 'drc:warn:edge': 8 } },
  plan: { was: 'Schaltplan mit Platine', bau: plan, hinweise: { 'entwurf:info:mlcc-dc-bias': 1, 'entwurf:info:review-offen': 1 /* Das Gate kommt von einem Stecker */ }, nach: b => { b.bench = { sources: { '+12V': 12, EIN: 5 } } } },
  pixel: { was: 'LED-Kette und Lüfter am Mikrocontroller', bau: pixel, hinweise: { 'entwurf:info:mcu-offen': 1 } }
}
export function muster(name: string): Muster {
  const d = BAUER[name], b = d.bau(), board = b.fertig()
  d.nach?.(board)
  return { name, was: d.was, board, katalog: b.katalog, hinweise: d.hinweise, fehlalarm: d.fehlalarm }
}
