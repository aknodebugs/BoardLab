// Schwingt der Quarz sicher an? Der Verstärker im Controller muss die Verluste des Quarzes ausgleichen: gm_krit = 4 · (ESR + Rv) · (2πf)² · (C0 + CL)²
// (ST AN2867). Dazu die Lastkondensatoren gegen die Lastkapazität, für die der Quarz geschliffen ist.
import type { Footprint } from '../model'
import { C0_GUIDE, C0_SRC, crystalData, MARGIN, OSC, OWN_LOAD } from '../parts/oscillators'
import { gelesen, isRead, UNREAD } from '../parts/origin'
import { prefix, show, type LimitCtx } from './derating'
import { judged } from './outcome'
import { cap, de, tools, type ValueCtx } from './valueRules'

/** Streukapazität an den beiden Pins, in Reihe gesehen (F): Leiterbahn, Pads und Pin zusammen (Richtwert, AN2867 rechnet mit 5 pF im Beispiel) */
const STRAY = [2e-12, 7e-12] as const, STRAY_MID = 4e-12
/** Abweichung der wirksamen von der verlangten Lastkapazität: Hinweis bzw. Warnung (Richtwerte). Ein Quarz mit 12 pF geht bei 18 pF rund 50 ppm nach */
const LOAD_NOTE = 0.25, LOAD_WARN = 1
/** Ab diesem Anteil der Grenze reicht es rechnerisch, aber ohne Reserve */
const TIGHT = 0.8
const AN = gelesen('ST AN2867 Rev 25', `S. 13: gm_krit = 4 · ESR · (2πf)² · (C0 + CL)², Sicherheit über ${MARGIN}; S. 16: Vorwiderstand zählt zum ESR`, '2026-12-31')
/** Kritische Steilheit eines Quarzes in A/V */
export const critical = (hz: number, ohm: number, c0: number, cl: number) => 4 * ohm * (2 * Math.PI * hz * (c0 + cl)) ** 2
const siemens = (g: number) => g >= 1e-4 ? `${de(g * 1e3, 2)} mA/V` : `${de(g * 1e6, 2)} µA/V`

const what = 'Anschwingen des Quarzes'
/** Quarz nach Wert und Bauform; der Bezeichner allein genügt nicht, er darf auch Q1 lauten */
const isX = (c: LimitCtx, f: Footprint) => { const t = `${f.value} ${f.lib} ${c.data(f)?.mpn ?? ''}`; return !/oscillator_smd|TCXO|MEMS|VCXO|(?<![A-Z])OSC-/i.test(t) && ![...c.roles(f).values()].some(r => /^(VCC|VDD|OUT|OE|E\/D|ST|CLK)/.test(r)) && (/^(Y|X|XTAL|QZ)$/.test(prefix(f)) && /crystal|quarz|xtal|resonator|HC-?49|32[.,]768|\d\s*[MK]HZ/i.test(t) || /^(Q|U|G|B)$/.test(prefix(f)) && !c.isIC(f) && !/FET|TRANSISTOR|SOT-?\d/i.test(t) && /crystal|quarz|xtal|HC-?49|32[.,]768|(?<![A-Z\d.,])\d+([.,]\d+)?\s*[MK]HZ/i.test(t)) }
/** Quarze, deren zwei Pins am selben Baustein hängen (direkt oder hinter einem Vorwiderstand); sonst Oszillator mit eigener Versorgung */
export const crystalStart = judged(what, x => { const c = x.limits, { rail } = tools(c); return c.parts.filter(y => isX(c, y) && c.nets(y).filter(q => !c.gnd(q) && rail(q) === undefined).length === 2) }, x => {
  const { limits: c, add, open } = x, { text, at, resAt, capsAt, rail } = tools(c), fine: string[] = []
  for (const y of c.parts) {
    if (!isX(c, y)) continue
    const n = c.nets(y).filter(q => !c.gnd(q) && rail(q) === undefined); if (n.length !== 2) continue // Oszillator mit eigener Versorgung
    const drive = n.map(q => { const r = resAt(q).filter(e => !c.gnd(e.to) && rail(e.to) === undefined && (e.ohm ?? 1e9) <= 10e3); return { nets: [q, ...r.map(e => e.to)], ohm: at(q).some(c.isIC) ? 0 : r[0]?.ohm ?? 0 } })
    const chip = drive.map(d => d.nets.flatMap(at).find(c.isIC)), ic = chip[0]; if (!ic || chip[1] !== ic) { open.push({ what, why: 'kein Baustein mit Oszillator an beiden Pins gefunden', ref: y.ref }); continue }
    const k = crystalData(y), slow = k.hz !== undefined ? k.hz < 1e6 : false, own = OWN_LOAD.test(text(ic))
    const loads = drive.map(d => [...new Map(d.nets.flatMap(q => capsAt(q, c.gnd)).map(e => [e.f, e])).values()]), [ca, cb] = loads.map(l => l.reduce((s, e) => s + (e.farad ?? NaN), 0)), pair = loads.every(l => l.length) ? ca * cb / (ca + cb) : undefined, caps = loads.flat().map(e => e.f)
    if (pair !== undefined && Number.isNaN(pair)) { open.push({ what, why: 'Wert der Lastkondensatoren nicht lesbar', ref: y.ref }); continue }
    if (pair !== undefined && pair > 60e-12) { open.push({ what, why: `Lastkondensatoren mit zusammen ${cap(pair)} passen zu keinem Quarz`, ref: y.ref }); continue } // Einheit verwechselt: Das meldet xtal-caps
    // ---------------------------------------------------------------- Lastkondensatoren gegen die Lastkapazität
    if (!own && pair !== undefined) {
      if (k.cl !== undefined) {
        const lo = pair + STRAY[0], hi = pair + STRAY[1], off = k.cl > hi ? k.cl / hi - 1 : k.cl < lo ? lo / k.cl - 1 : 0, want = 2 * Math.max(k.cl - STRAY_MID, 1e-12)
        if (off > LOAD_NOTE) add(off > LOAD_WARN ? 'warn' : 'info', 'xtal-load', `${y.ref}: Lastkondensatoren ergeben ${de(lo * 1e12, 0)} bis ${de(hi * 1e12, 0)} pF, der Quarz verlangt ${cap(k.cl)}`, `${caps.map(f => `${f.ref} ${f.value}`).join(' und ')} liegen in Reihe, das sind ${cap(pair)}; dazu kommen 2 bis 7 pF Streukapazität. ${lo > k.cl ? 'Zu viel Last macht den Takt zu langsam und erschwert das Anschwingen.' : 'Zu wenig Last macht den Takt zu schnell.'}${slow ? ' An einem Uhrenquarz gehen so mehrere Sekunden am Tag verloren.' : ''} Passend sind etwa ${cap(want)} je Seite.`, `C1·C2/(C1+C2) + Streukapazität; Streukapazität ${UNREAD}; Lastkapazität: ${k.src}`, [y.ref, ...caps.map(f => f.ref)], y.at)
      }
    }
    // ---------------------------------------------------------------- Kritische Steilheit gegen den Oszillator des Controllers
    const row = OSC.find(o => o.re.test(text(ic)) && !!o.slow === slow), cl = Math.max(k.cl ?? 0, pair !== undefined && !own ? pair + STRAY_MID : 0)
    const miss = [k.hz === undefined && 'Frequenz', k.esr === undefined && 'ESR des Quarzes', !cl && 'Lastkapazität', !row && `Steilheit des Oszillators in ${ic.value}`].filter(Boolean)
    // Ein Punkt je Quarz: Die fehlende Lastkapazität steht mit in der Liste
    if (!own && pair !== undefined && k.cl === undefined) miss.push(`Lastkapazität des Quarzes (die Kondensatoren ergeben etwa ${cap(pair + STRAY_MID)})`)
    if (miss.length || !row) { open.push({ what, why: `${miss.join(', ')} nicht bekannt`, ref: y.ref }); continue }
    const rv = drive.reduce((s, d) => s + d.ohm, 0), need = (c0: number) => critical(k.hz!, k.esr! + rv, c0, cl) * (row.kind === 'gm' ? MARGIN : 1), range = k.c0 !== undefined ? [k.c0, k.c0] : C0_GUIDE[slow ? 'slow' : 'fast'], [lo, hi] = range.map(need), top = row.gm[row.gm.length - 1], low = row.gm[0]
    const calc = `${show(k.esr!, 'Ω')}${rv ? ` und ${show(rv, 'Ω')} Vorwiderstand` : ''}, ${cap(cl)} Last, C0 ${k.c0 !== undefined ? cap(k.c0) : `${cap(range[0])} bis ${cap(range[1])} (Richtwert)`}`, amount = lo === hi ? siemens(lo) : `${siemens(lo)} bis ${siemens(hi)}`
    const says = `Bei ${k.hz! >= 1e6 ? `${de(k.hz! / 1e6, 3)} MHz` : `${de(k.hz! / 1e3, 3)} kHz`}, ${calc} verlangt der Quarz ${row.kind === 'gm' ? `mit Sicherheit ${MARGIN} eine Steilheit von` : 'eine kritische Steilheit von'} ${amount}. ${ic.ref} (${ic.value}) ${row.kind === 'gm' ? `bringt mindestens ${siemens(top)}` : `erlaubt höchstens ${siemens(top)} (Sicherheit schon eingerechnet)`}${row.gm.length > 1 ? ` in der höchsten Stufe` : ''}.`
    const src = [AN, row.src, k.src, ...(k.c0 === undefined ? [C0_SRC] : [])].join('; '), refs = [y.ref, ic.ref, ...caps.map(f => f.ref)], help = 'Einen Quarz mit kleinerem ESR oder kleinerer Lastkapazität nehmen und die Kondensatoren dazu anpassen.'
    if (lo > top) add('warn', 'xtal-gm', `${y.ref}: schwingt an ${ic.ref} nicht sicher an`, `${says} In der Kälte, bei gealtertem Quarz oder ungünstiger Streuung startet der Takt nicht. ${help}`, src, refs, y.at)
    else if (hi > TIGHT * top) add('info', 'xtal-gm', `${y.ref}: schwingt an ${ic.ref} nur knapp sicher an`, `${says} Das reicht ${hi > top ? 'nur bei kleiner Parallelkapazität' : 'ohne nennenswerte Reserve'}. ${row.gm.length > 1 ? `Die Firmware muss ${row.by} auf die höchste Stufe stellen. ` : ''}C0 im Datenblatt des Quarzes nachsehen. ${help}`, src, refs, y.at)
    else if (row.gm.length > 1 && lo > low) add('info', 'xtal-gm', `${y.ref}: braucht an ${ic.ref} mehr als die kleinste Treiberstufe`, `${says} Die kleinste Stufe schafft nur ${siemens(low)}. In der Firmware ${row.by} auf mindestens Stufe ${row.gm.findIndex(g => g >= hi) + 1} von ${row.gm.length} stellen.`, src, refs, y.at)
    else if (k.c0 === undefined) open.push({ what, why: `Parallelkapazität C0 nicht bekannt; mit dem Richtwert ${cap(range[1])} reicht es${row.gm.length > 1 && hi > low ? ` erst ab Stufe ${row.gm.findIndex(g => g >= hi) + 1} von ${row.gm.length} (${row.by}), die kleinste schafft nur ${siemens(low)} von ${siemens(hi)}` : ` (${siemens(hi)} von ${siemens(top)})`}`, ref: y.ref })
    else if (!isRead(row.src)) open.push({ what, why: `reicht rechnerisch, die Steilheit von ${ic.value} ist aber ${UNREAD}`, ref: y.ref })
    else fine.push(y.ref)
  }
  return fine
})

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const XTAL_INFO: Record<string, [checked: string, limit: string]> = {
  'xtal-load': ['Lastkondensatoren in Reihe samt Streukapazität gegen die Lastkapazität des Quarzes', 'höchstens 25 % daneben, Warnung ab dem Doppelten oder der Hälfte (Richtwert)'],
  'xtal-gm': ['Kritische Steilheit des Quarzes gegen den Oszillator des Controllers', `Gm_crit_max des Controllers, sonst Steilheit durch ${MARGIN}`]
}
