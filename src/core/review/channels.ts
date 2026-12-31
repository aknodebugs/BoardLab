// Vergleich gleicher Kanäle: gleiche Bausteine und gleich benannte Anschlüsse eines Bausteins (OUTA/OUTB, SPA/SPB) sind meist gleich beschaltet. Weicht
// einer ab, steht das als Hinweis „ungleich" da. Ob es ein Fehler ist, entscheidet, wer die Schaltung kennt: Verschiedene Kanäle können Absicht sein.
import { isPin, type Footprint, type Pad } from '../model'
import { espChip, isMcuName } from '../parts/mcuPins'
import { mpnOf } from '../export/jlc'
import { prefix } from './derating'
import { isSingles } from '../parts/stageParts'
import { judged } from './outcome'
import { twins } from './subjects'
import { tools } from './valueRules'

/** Ab so vielen Teilen am Netz zählt es als Schiene; dort zählen nur Teile im Umkreis (mm) des Anschlusses */
const BUSY = 12, AROUND = 8
/** Gleiche Bausteine zu zweit: so viele Anschlüsse müssen übereinstimmen, sonst haben beide verschiedene Aufgaben */
const ALIKE = 0.8
/** So viele Unterschiede je Baustein, dann gilt er als anders beschaltet, nicht als fehlerhaft */
const MAX_DIFF = 4
/** Anschlüsse, die je Baustein verschieden sein müssen: Adressen, Auswahl, eigene Meldeleitungen */
const EACH = /^(A\d|ADDR?\d?|AD\d|N?CS\d?|N?SS|N?CE|N?INT\d?|DRDY|N?ALERT|NC|EP)$/
/** Anschlüsse, die je Baustein verschieden sein dürfen: Adressen, Freigabe, Einstellungen. Ein Unterschied ist kein Befund, aber auch nicht „gleich" */
const OWN = /^(A\d|ADDR?\d?|AD\d|N?CS\d?|N?SS|N?CE|N?EN\d?|SEL\w*|CFG\w*|MODE\d?|ILIM|RT|FB\d?|ADJ|NC|EP|N?RST|N?RESET|N?INT\d?|DRDY|N?ALERT)$/

const WHAT = 'Vergleich gleicher Kanäle'
/** „In Ordnung" heißt hier: gleich beschaltet. Was verschieden ist und kein Hinweis wird, steht als nicht verglichen da */
export const channels = judged([{ what: WHAT, rules: ['channel-diff'], of: twins }], x => {
  const { limits: c, add, prove } = x, { text, isR, isC } = tools(c), role = (f: Footprint, p: Pad) => (c.roles(f).get(p.num) ?? '').toUpperCase(), many = (n: number) => c.on(n).length >= BUSY
  const two = (f: Footprint) => !c.isIC(f) && c.nets(f).length === 2, kind = (f: Footprint) => isR(f) ? 'R' : isC(f) ? 'C' : prefix(f)
  const val = (f: Footprint) => { const m = mpnOf(f.props), v = f.value.replace(/_C\d+$/, ''); return `${kind(f)} ${v}${/^(L|D|FB)$/.test(prefix(f)) && m && m !== v ? ` [${m}]` : ''}` }
  /** Beschaltung eines Anschlusses als Liste kurzer Zeilen; Bezeichner und Netznamen kommen nicht vor, damit sich Kanäle vergleichen lassen */
  const wiring = (u: Footprint, p: Pad, same: (pin: string) => string): string[] => {
    const n = p.net; if (!n) return ['offen']; if (c.gnd(n)) return ['Masse']
    const out: string[] = many(n) ? ['Schiene'] : []
    for (const { f, pad } of c.on(n)) {
      if (f === u || /^(TP|H|MH|FID)$/.test(prefix(f)) || many(n) && (!isC(f) || Math.hypot(pad.at.x - p.at.x, pad.at.y - p.at.y) > AROUND)) continue
      if (!two(f)) { if (!many(n)) out.push(c.isIC(f) ? 'Baustein' : `${prefix(f)}*`); continue }
      const far = c.far(f, n)[0], self = u.pads.find(q => q.net === far && isPin(q))
      const next = () => c.on(far).filter(q => q.f !== f && q.f !== u && two(q.f)).map(q => { const e = c.far(q.f, far)[0]; return `${val(q.f)} nach ${c.gnd(e) ? 'Masse' : u.pads.some(k => k.net === e) ? 'eigenem Pin' : many(e) ? 'Schiene' : 'weiter'}` }).sort().join(', ')
      out.push(`${val(f)} nach ${c.gnd(far) ? 'Masse' : self ? `Pin ${same(role(u, self))}` : many(far) ? 'Schiene' : `weiter${next() ? ` (dort ${next()})` : ''}`}`)
    }
    return out.sort()
  }
  const minus = (a: string[], b: string[]) => { const r = [...b]; return a.filter(s => { const i = r.indexOf(s); if (i >= 0) r.splice(i, 1); return i < 0 }) }, say = (l: string[]) => l.join('; ') || 'nichts'
  /** Ein anderer Baustein am Netz oder eine andere Versorgung ist kein Unterschied in der Beschaltung */
  const plain = (l: string[]) => l.every(s => /^(Baustein|Schiene|Masse|[A-Z]+\*)$/.test(s))
  const most = (l: string[]) => { const n = new Map<string, number>(); for (const s of l) n.set(s, (n.get(s) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1])[0] }
  const chips = c.parts.filter(f => c.isIC(f) && f.pads.filter(isPin).length >= 4 && !isSingles(text(f), f.pads.filter(isPin).map(p => role(f, p)))), found: { ref: string[]; text: string; f: Footprint; at: string[] }[] = []

  // ---------------------------------------------------------------- Gleiche Bausteine
  const by = new Map<string, Footprint[]>(); for (const f of chips) { const k = `${f.value}|${f.lib}`; (by.get(k) ?? by.set(k, []).get(k)!).push(f) }
  for (const g of by.values()) {
    if (g.length < 2) continue
    const every = [...new Set(g[0].pads.filter(isPin).map(p => role(g[0], p)))], pins = every.filter(r => r && !OWN.test(r)), sig = pins.map(r => g.map(u => { const p = u.pads.find(q => isPin(q) && role(u, q) === r); return p ? wiring(u, p, s => s) : ['?'] }))
    const flat = sig.map(l => l.map(s => s.join('|')))
    // Ein anderer Baustein am Netz oder eine andere Schiene zählt nicht als Unterschied; Einstellungen (Teiler, Grenzwerte) werden genannt
    const at = (u: Footprint, r: string) => { const p = u.pads.find(q => isPin(q) && role(u, q) === r); return p ? wiring(u, p, s => s) : ['?'] }, differ = (r: string) => g.some(u => { const a = at(u, r), b = at(g[0], r); return a.join('|') !== b.join('|') && !plain([...minus(a, b), ...minus(b, a)]) }), sets = every.filter(r => OWN.test(r) && !EACH.test(r) && differ(r)), odd2 = pins.filter(differ)
    g.forEach(u => prove(u.ref, [[every.every(r => r && !/^\d+$/.test(r)), 'Pinnamen fehlen, die Anschlüsse lassen sich nicht zuordnen'], [!odd2.length, `verschieden beschaltet an ${odd2.slice(0, 5).join(', ')}${odd2.length > 5 ? ' und weiteren' : ''}, nicht verglichen`], [!sets.length, `Einstellung an ${sets.slice(0, 4).join(', ')} ist verschieden; ob gewollt, steht nicht in der Schaltung`]]))
    if (g.length === 2) {
      const diff = pins.map((_, i) => i).filter(i => flat[i][0] !== flat[i][1] && !plain([...minus(sig[i][0], sig[i][1]), ...minus(sig[i][1], sig[i][0])])); if (!diff.length || pins.length - diff.length < ALIKE * pins.length || diff.length > MAX_DIFF) continue
      found.push({ ref: g.map(u => u.ref), f: g[0], at: diff.map(i => pins[i]), text: diff.map(i => `${pins[i]}: ${g[0].ref} ${say(minus(sig[i][0], sig[i][1]))}, ${g[1].ref} ${say(minus(sig[i][1], sig[i][0]))}`).join('. ') }); continue
    }
    g.forEach((u, k) => {
      // Drei oder mehr: Alle anderen müssen untereinander gleich sein
      const odd = pins.map((_, i) => i).filter(i => { const rest = flat[i].filter((_, j) => j !== k); return rest.every(s => s === rest[0]) && rest[0] !== flat[i][k] && !plain([...minus(sig[i][k], sig[i][k ? 0 : 1]), ...minus(sig[i][k ? 0 : 1], sig[i][k])]) }); if (!odd.length || odd.length > MAX_DIFF * 2) return
      found.push({ ref: [u.ref, ...g.filter(q => q !== u).map(q => q.ref)], f: u, at: odd.map(i => pins[i]), text: odd.slice(0, MAX_DIFF).map(i => { const o = sig[i][k === 0 ? 1 : 0]; return `${pins[i]}: ${u.ref} ${say(minus(sig[i][k], o))}, die ${g.length - 1} anderen ${say(minus(o, sig[i][k]))}` }).join('. ') })
    })
  }
  // ---------------------------------------------------------------- Anschlüsse eines Bausteins, deren Namen sich nur im Kanalzeichen unterscheiden
  for (const u of chips) {
    if (espChip(u) || isMcuName(u) || u.pads.some(p => /^(GPIO|IO|P[A-K])_?\d+/.test(role(u, p)))) continue
    const names = [...new Set(u.pads.filter(isPin).map(p => role(u, p)))].filter(r => r.length >= 3 && !OWN.test(r)), told = new Set<string>(), lines: string[] = [], names2 = new Set<string>()
    for (let i = 0; i < 8; i++) {
      const fam = new Map<string, string[]>(); for (const n of names) if (n.length > i && /[A-Z0-9]/.test(n[i])) { const k = `${n.slice(0, i)}?${n.slice(i + 1)}`; (fam.get(k) ?? fam.set(k, []).get(k)!).push(n) }
      for (const [k, l] of fam) {
        // Kanalzeichen sind Ziffern oder Buchstaben derselben Reihe: A/B/C, U/V/W, L/R, P/N
        if (l.length < 2 || !(l.every(n => /\d/.test(n[i])) || l.every(n => /[A-D]/.test(n[i])) || l.every(n => /[UVW]/.test(n[i])) || l.every(n => /[LR]/.test(n[i])) || l.every(n => /[PN]/.test(n[i])))) continue
        const generic = (n: string) => (r: string) => { if (l.includes(r)) return k; const j = r.lastIndexOf(n[i]); return j >= 0 ? `${r.slice(0, j)}?${r.slice(j + 1)}` : r }
        const sig = l.map(n => wiring(u, u.pads.find(p => isPin(p) && role(u, p) === n)!, generic(n))), flat = sig.map(s => s.join('|')), top = most(flat); if (top[1] === l.length || top[0] === 'offen' || sig.some(s => s[0] === 'Schiene')) continue // die meisten offen: ein genutzter von mehreren Kanälen
        // Ohne Wert gleich gebaut: dieselben Bauteilarten an denselben Stellen
        const shape = (s: string[]) => s.map(e => e.replace(/(^|\(dort |, )(\S+) [^,;]*? nach /g, '$1$2 nach ')).join('|')
        l.forEach((n, j) => {
          if (flat[j] === top[0] && top[1] > 1) return
          const o = flat.findIndex((s, m) => m !== j && (top[1] > 1 ? s === top[0] : true)), key = [n, l[o]].sort().join(); if (o < 0 || told.has(key)) return
          // Zu zweit steht Aussage gegen Aussage: nur melden, wenn der Aufbau gleich ist und ein Wert abweicht. Ab drei entscheidet die Mehrheit
          if (l.length >= 3 ? top[1] !== l.length - 1 : shape(sig[j]) !== shape(sig[o])) return
          const a = minus(sig[j], sig[o]), b = minus(sig[o], sig[j]); if ([...a, ...b].every(s => s === 'Baustein')) return
          told.add(key); lines.push(`${n} ${say(a)}, ${l[o]} ${say(b)}`); names2.add(n).add(l[o])
        })
      }
    }
    if (lines.length) found.push({ ref: [u.ref], f: u, at: [...names2], text: [...new Set(lines)].slice(0, MAX_DIFF).join('. ') })
  }
  for (const h of found) add('info', 'channel-diff', `${h.ref.length > 2 ? h.f.ref : h.ref.join(' und ')} (${h.f.value}): ungleich beschaltet an ${h.at.slice(0, 5).join(', ')}${h.at.length > 5 ? ' …' : ''}${h.ref.length > 2 ? `, anders als ${h.ref.slice(1, 5).join(', ')}` : ''}`, `${h.text}. Kanäle mit derselben Aufgabe sind sonst gleich aufgebaut: vergleichen, ob der Unterschied gewollt ist.`, 'Vergleich der Beschaltung gleicher Bausteine und gleich benannter Anschlüsse; ein Unterschied ist kein Beweis für einen Fehler', h.ref, h.f.at)
})

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const CHANNEL_INFO: Record<string, [checked: string, limit: string]> = {
  'channel-diff': ['Beschaltung gleicher Bausteine und gleich benannter Anschlüsse', 'gleich; ein Unterschied ist nur ein Hinweis']
}
