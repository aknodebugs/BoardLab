// Angaben je Stecker als Text („J1": „12 V, 160 A", „J2": „8 Ohm") auf die Platine übertragen und den Leistungsbaum als Text ausgeben.
// Für KI-Programme (power_thermal) und Berichte. Die Platine selbst bleibt unverändert, zurück kommt eine Kopie.
import { nominalOf } from '../design/netVolts'
import type { Board } from '../model'
import { hasLoad, plugRows, plugSay, readPlugText, setPlug, type PlugRow } from './plugs'
import { ampConflicts } from './treeUse'
import { ampSay, powerTree, wattSay, type PowerTree, type TreeNode } from './tree'

const clean = (n: string) => n.replace(/^\//, ''), de = (v: number) => String(+v.toPrecision(3)).replace('.', ',')
const nameOf = (b: Board, r: PlugRow) => `${r.refs.join('+')} (${r.nets.map(n => clean(b.nets[n])).join('/')})`

/** Schlüssel: Stecker (J1), Pin (J1.2), Netz (VIN), Schiene („=3V3") oder das Teil einer Rückfrage (T1) */
export function applyPlugs(board: Board, said: Record<string, string>): Board {
  let b: Board = { ...board, plugs: board.plugs ?? {} }; const asks = powerTree(b).questions
  for (const [key, text] of Object.entries(said)) {
    const v = readPlugText(text), fail = (why: string): never => { throw new Error(`connectors: ${why}`) }; if (!v) throw new Error(`connectors: „${text}" bei ${key} ist nicht lesbar oder außerhalb des möglichen Bereichs. Beispiele: "12 V, 160 A", "10-14,4 V", "8 Ohm", "30 W", "nichts". Tausender ohne Punkt schreiben.`)
    const rows = plugRows(b), names = (l: PlugRow[]) => l.map(r => r.nets.map(n => clean(b.nets[n])).join('/')).join(', ')
    if (key.startsWith('=')) { const n = b.nets.find(x => clean(x) === clean(key.slice(1))); if (!n || v.input.amps === undefined) return fail(`${key} braucht ein vorhandenes Netz und Ampere.`); b = setPlug(b, '=' + n, { amps: v.input.amps }); continue }
    // Strom, der in einen Akku oder eine andere Quelle hineinfließt: „>VBAT" oder „lädt J2"
    const into = /^(?:>|lade[nt]?:?\s*|charge:?\s*)(.+)$/i.exec(key); if (into) {
      const r = rows.find(x => x.role === 'quelle' && (x.refs.includes(into[1]) || x.nets.some(n => clean(b.nets[n]) === clean(into[1])))); if (!r || v.input.amps === undefined) return fail(`${key} braucht einen Stecker oder ein Netz mit Akku und Ampere, etwa ">VBAT": "2 A".`)
      b = setPlug(b, '>' + b.nets[r.nets[0]], { amps: v.input.amps }); continue
    }
    const part = asks.find(q => q.key === `#${key.replace(/^#/, '')}` && !rows.some(r => r.key === q.key)); if (part) { const unit = part.units[0] === 'amps' ? 'amps' as const : 'watts' as const; if (v.input[unit] === undefined) return fail(`${key} braucht ${unit === 'amps' ? 'Ampere' : 'Watt'}. ${part.text}`); b = setPlug(b, part.key, { [unit]: v.input[unit] }); continue }
    const net = clean(key), [ref, pin] = key.replace(/^#/, '').split('.'), pad = pin ? board.footprints.find(f => f.ref === ref)?.pads.find(p => p.num === pin)?.net : undefined
    let hit = key.startsWith('#') && !v.volts && v.input.amps !== 0 ? rows.filter(r => r.key === key && rows.filter(x => x.refs.includes(ref) && x.role === 'last').length === 1) : []; if (!hit.length) hit = rows.filter(r => pad !== undefined ? r.nets.includes(pad) && r.refs.includes(ref) : r.nets.some(n => clean(b.nets[n]) === net)); if (!hit.length) hit = rows.filter(r => r.refs.includes(ref))
    if (!hit.length) return fail(`${key} ist weder ein Stecker noch ein Netz an einem Stecker. Möglich: ${rows.filter(r => r.role === 'quelle' || r.role === 'last').map(r => nameOf(b, r)).join(', ') || 'keiner erkannt'}.`)
    // Führen mehrere Stecker dieselbe Schiene nach außen, gilt die Angabe nur für den genannten
    const put = (r: PlugRow, q: typeof v.input) => { b = setPlug(b, r.key.startsWith('#') ? r.key : r.kind === 'schiene' && r.refs.length > 1 && clean(b.nets[r.nets[0]]) !== net ? '#' + ref : b.nets[r.nets[0]], q) }
    const load = v.input.amps !== undefined || v.input.watts !== undefined || v.input.ohm !== undefined, want = v.input.role
    if (want === 'masse' || want === 'signal') { if (hit.length > 1) return fail(`An ${key} gibt es mehrere Netze, bitte das Netz nennen: ${names(hit)}.`); put(hit[0], v.input); continue }
    // An Masse ist nichts einzutragen, damit bleibt am einfachsten Stecker genau ein Netz übrig
    const live = hit.filter(r => r.role !== 'masse'); if (!live.length) return fail(`${key} liegt an Masse, dort ist nichts einzutragen.`)
    const src = live.filter(r => r.role === 'quelle'), out = live.filter(r => r.role === 'last'), rest = live.filter(r => r.role === 'signal'), first = (l: PlugRow[]) => l.length > 1 && l.some(r => r.main) ? l.filter(r => r.main) : l
    // Volt meint die Versorgung, wenn der Stecker eine hat. An einer Lastzeile ist es die Nennspannung der Last und ändert die Rolle nicht.
    // Ampere, Watt und Ohm meinen die Last; Grenze der Quelle sind sie nur, wenn der Stecker allein als Versorgung feststeht
    const l = want === 'quelle' ? src.length ? src : first(live) : want === 'last' ? out.length ? first(out) : live : v.volts && src.length ? src : out.length ? first(out) : src.length ? src : rest
    // „nichts“ gilt für alle Ausgänge des Steckers
    if (v.input.amps === 0 && !v.volts && !want && out.length > 1 && l !== src) { out.forEach(r => put(r, { ...v.input, ...(r.input.role ? { role: r.input.role } : {}) })); continue }
    const pair = v.volts && src === l && l.length === 2 && l[0].volts && l[1].volts && Math.sign(l[0].volts.nom) !== Math.sign(l[1].volts.nom)
    if (l.length > 1 && v.each && l !== src && load) { l.forEach(r => put(r, { ...v.input, ...(r.input.role || r.role === 'signal' ? { role: 'last' as const } : {}), ...(v.volts ? { volts: v.volts[1] } : {}) })); continue }
    if (l.length > 1 && !pair) return fail(`An ${key} gibt es mehrere Möglichkeiten, bitte das Netz nennen: ${names(l)}.${l !== src && load ? ` Gilt der Wert für jeden Ausgang einzeln, "je ${text.trim()}" schreiben.` : ''}`)
    for (const r of l) {
      const n = b.nets[r.nets[0]], feed = want === 'quelle' || want !== 'last' && (r.role === 'quelle' || !!v.volts && !load && (r.key.startsWith('#') || r.title.startsWith('Klemme hinter')) || r.role === 'signal' && !!v.volts)
      if (!feed) {
        // „Last 2 A“ an einer nur vermuteten Versorgung macht sie zur Last, solange ein anderer Anschluss die Platine speisen kann
        if (r.role === 'quelle' && want === 'last' && load && rows.some(x => x !== r && x.volts && !x.nets.includes(r.nets[0]))) { put(r, { ...v.input, role: 'last', ...(v.volts ? { volts: v.volts[1] } : {}) }); continue }
        if (r.role === 'quelle') return fail(`${key} ist nach der Schaltung die Versorgung. Soll dort eine Last hängen, zuerst "Last" beim Netz ${names([r])} wählen und die Versorgung an einem anderen Stecker nennen.`)
        // Nur die Spannung der Last, der Strom steht schon da: Antwort auf die Frage nach einem regelnden Transistor
        if (!load && v.volts && hasLoad(r.input)) { put(r, { ...r.input, volts: v.volts[1] }); continue }
        if (!load) return fail(`${key} (${names([r])}) gilt als Ausgang: ${r.why}. Dort zählt die Last in A, W oder Ohm. Speist der Stecker die Platine, "${text.trim()} Versorgung" schreiben.`)
        put(r, { ...v.input, ...(r.role === 'signal' || want ? { role: 'last' as const } : r.input.role ? { role: r.input.role } : {}), ...(v.volts ? { volts: v.volts[1] } : {}) }); continue
      }
      if (load && !v.volts && !want && r.unsure) return fail(`${key} (${names([r])}) gilt als Versorgung, sicher ist das nicht. Hängt dort eine Last, "Last ${text.trim()}" schreiben; ist es die Grenze der Quelle, "Versorgung ${text.trim()}".`)
      if (v.input.ohm !== undefined) return fail(`${key} ist nach der Schaltung die Versorgung, Ohm gibt es nur an einer Last.`)
      const bridge = b.footprints.some(f => f.pads.length >= 4 && /^(BR|D|CR)\d/.test(f.ref) && f.pads.some(p => p.net === r.nets[0]))
      if (v.ac && r.kind !== 'netz' && !bridge) return fail(`${key}: Wechselspannung an ${names([r])}, dort hängt aber kein Gleichrichter und kein Netzteil. Direkt an Netzspannung geschaltete Lasten (Dimmer, Triac, Relais) rechnet BoardLab nicht aus den Steckern; Strom und Verluste dort in der Stufe Experte eintragen. Ist Gleichspannung gemeint, ohne AC schreiben.`)
      const lim = { ...(v.input.amps !== undefined ? { amps: v.input.amps } : r.input.amps !== undefined ? { amps: r.input.amps } : {}), ...(v.input.watts !== undefined ? { watts: v.input.watts } : r.input.watts !== undefined ? { watts: r.input.watts } : {}) }
      if (r.kind === 'netz' || r.kind === 'wechsel') { b = setPlug(b, n, { ...lim, volts: v.volts ? v.volts[1] : r.input.volts, role: 'quelle' }); continue }
      b = setPlug(b, n, { ...lim, role: 'quelle' })
      // Mehrere Klemmen an dieser Schiene: Der genannte Stecker speist
      const plug = b.footprints.find(f => f.ref === ref); if (plug && plugRows(b).some(x => x.nets[0] === r.nets[0] && x.key.startsWith('#')) || r.key.startsWith('#')) b = setPlug(b, '#' + (plug?.ref ?? r.refs[0]), { role: 'quelle' })
      if (v.volts) { const minus = (r.volts?.nom ?? 1) < 0 && v.volts[0] > 0, [lo, hi] = minus ? [-v.volts[1], -v.volts[0]] : v.volts; b = { ...b, netVolts: { ...Object.fromEntries(Object.entries(b.netVolts ?? {}).filter(([k]) => clean(k) !== clean(n))), [n]: { min: lo, nom: minus ? -nominalOf(-hi, -lo) : nominalOf(lo, hi), max: hi, source: 'nutzer' } } } }
    }
  }
  return Object.keys(b.plugs ?? {}).length ? b : confirmPlugs(b)
}
/** Was BoardLab an den Steckern erkannt hat, als Eingabe übernehmen: Erst damit rechnen Wärme, Ströme und Prüfungen aus dem Leistungsbaum */
export const confirmPlugs = (b: Board): Board => plugRows(b).filter(r => r.role === 'quelle' && r.volts).reduce((x, r) => setPlug(x, b.nets[r.nets[0]], { ...r.input, role: 'quelle' }), b)

const line = (n: TreeNode, d: number): string => `${'  '.repeat(d)}${n.title}${n.refs.length && n.kind === 'stufe' && !n.refs.some(r => n.title.includes(r)) ? ` [${n.refs.slice(0, 4).join(', ')}${n.refs.length > 4 ? ' …' : ''}]` : ''}: ${n.trust === 'fehlt' && !n.amps ? n.from : `${n.volts ? `${de(n.volts)} V, ` : ''}${n.least ? 'mindestens ' : ''}${ampSay(n.amps)}${n.hi > n.lo * 1.02 ? ` (${ampSay(n.lo)} bis ${ampSay(n.hi)})` : ''}${n.eff && n.eff > n.amps * 1.05 ? `, effektiv ${ampSay(n.eff)}` : ''}, ${wattSay(n.watts)}${n.loss !== undefined && n.loss > 0.001 ? `, davon ${wattSay(n.loss)} Verlust` : ''} – ${n.from}`}`
/** Baum als eingerückte Zeilen; Zweige unter 0,5 % der Quelle entfallen */
export function treeText(t: PowerTree, max = 60): string[] {
  const out: string[] = []; let cut = 0
  const walk = (n: TreeNode, d: number, top: number) => { if (d && !n.least && n.watts < top * 0.005) { cut++; return } if (out.length >= max) { cut++; return } out.push(line(n, d)); if (n.kind !== 'rest') n.children.forEach(c => walk(c, d + 1, top)) }
  for (const s of t.sources) walk(s, 0, s.watts); if (cut) out.push(`(${cut} kleine Zweige nicht aufgeführt)`); return out
}
/** Unter diesem Namen nimmt applyPlugs die Antwort eindeutig an: der Stecker, sonst sein Netz */
const askKey = (b: Board, t: PowerTree, key: string) => { if (key.startsWith('>')) return '>' + clean(key.slice(1)); const r = t.rows.find(x => x.key === key); return !r || !key.startsWith('#') || t.rows.filter(x => x.role === 'last' && x.refs.includes(key.slice(1))).length < 2 ? key.replace(/^#/, '') : clean(b.nets[r.nets[0]]) }
export const treeReport = (b: Board, t: PowerTree) => { const minor = t.questions.filter(q => q.minor && q.key.startsWith('#')), contact = t.questions.filter(q => q.minor && !q.key.startsWith('#')), clash = ampConflicts(b); return ({
  ...(t.sources.length ? { power_tree: treeText(t) } : {}),
  ...(t.balance ? { balance_w: { input: +t.balance.input.toPrecision(4), loads: +t.balance.output.toPrecision(4), loss: +t.balance.loss.toPrecision(4) } } : {}),
  connectors: t.rows.filter(r => r.role === 'quelle' || r.role === 'last').map(r => `${nameOf(b, r)}: ${r.role === 'quelle' ? 'Versorgung' : 'Last'}, ${plugSay(r)}${r.from ? ` (wie ${clean(r.from)})` : ''}. ${r.why}.`),
  ...(t.questions.some(q => !q.minor) ? { ask_user: t.questions.filter(q => !q.minor).map(q => `${q.text} (${askKey(b, t, q.key)}: ${q.units.map(u => ({ volts: 'V', ohm: 'Ohm', watts: 'W', amps: 'A' })[u]).join(' oder ')})`) } : {}),
  ...(t.unset.length ? { not_specified: `Ohne Angabe, Ströme davor sind Mindestwerte: ${t.unset.map(r => nameOf(b, r)).join(', ')}. "nichts" eintragen, wenn dort nichts hängt.` } : {}),
  ...(minor.length ? { unknown_parts: `Strom nicht bekannt, die Ströme davor sind Mindestwerte: ${minor.slice(0, 12).map(q => q.key.slice(1)).join(', ')}${minor.length > 12 ? ` und ${minor.length - 12} weitere` : ''}. Als "${minor[0].key.slice(1)}": "0,5 W" eintragbar.` } : {}),
  ...(contact.length ? { relay_contacts: contact.map(q => `${q.text} (${clean(q.key)}: A)`) } : {}),
  ...(t.notes.length || clash.length ? { hints: [...t.notes, ...clash] } : {}),
  ...(t.ready ? { not_included: 'Einschaltstrom (Laden der Kondensatoren, Anlauf von Motoren) ist nicht gerechnet: Sicherung und Schalter dafür getrennt prüfen.' } : {})
}) }
