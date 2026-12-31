// Was an den Steckern anliegt: Pins desselben Netzes sind eine Zeile, dazu ein Vorschlag, ob dort Versorgung, Masse, Last oder ein Signal liegt,
// mit Begründung und vom Nutzer änderbar. Eingetragen wird nur an diesen Zeilen (Board.plugs), den Rest rechnet der Leistungsbaum (tree.ts).
import { isPin, type Board, type Footprint } from '../model'
import { faradOf, ohmOf } from '../parts/resolve'
import { prefix } from '../review/derating'
import { isEsdArray } from '../circuit/kinds'
import { cleanPlug, PLUG_LIMIT as LIMIT, type PlugInput, type PlugRole } from './plugInput'
import { stagesOf, type Stages } from './stages'

export { cleanPlug, type PlugInput, type PlugRole }

export type PlugKind = 'netzteil' | 'netz' | 'akku' | 'usb' | 'ton' | 'dreh' | 'motor' | 'gleich' | 'schalt' | 'schiene' | ''
export interface PlugRow {
  /** Schlüssel in Board.plugs: Name des ersten Netzes der Zeile */
  key: string
  nets: number[]
  /** Stecker, an denen das Netz liegt, und Zahl der Pins */
  refs: string[]; pins: number
  role: PlugRole; kind: PlugKind
  /** Vorschlag von BoardLab, auch wenn der Nutzer etwas anderes gewählt hat */
  guess: PlugRole
  title: string; why: string
  /** Hauptversorgung oder Leistungsausgang: Ohne diese Angabe bleibt die Rechnung offen. Nebenausgänge stehen darunter */
  main: boolean
  input: PlugInput
  /** Angabe gilt aus einer gleichen Zeile mit */
  from?: string
  /** Quelle: Spannung in V, wenn bekannt */
  volts?: { nom: number; min: number; max: number; how: string; given: boolean }
  /** geschaltete Last: Schiene auf der anderen Seite */
  back?: number
}

const PROTECT = /TVS|ESD|SM[ABCF8]J?\d|SMDJ|P6KE|1\.5KE|PESD|USBLC|SRV05|SM712/i, ZENER = /ZENER|BZ[TXV]|MMSZ|1N47/i
export interface Link { f: Footprint[]; to: number; drop: number; kind: 'direkt' | 'diode' | 'transistor' | 'widerstand' | 'intern' }
/** Teile, durch die der Strom einer Schiene unverändert weiterfließt: Sicherung, Drossel, Messwiderstand, Diode, Verpolschutz, Lastschalter */
export function linksOf(s: Stages): (n: number) => Link[] {
  const { c, at, role, low } = s, busy = new Set([...s.trafos.flatMap(t => t.fets), ...s.bridges.flatMap(b => b.legs).concat(s.bucks, s.trafos.flatMap(t => t.legs ?? [])).flatMap(l => [...l.ups, ...l.los]), ...s.lows.flatMap(l => l.f)])
  const jumps = new Set([...s.bridges.flatMap(b => b.legs), ...s.bucks, ...s.trafos.flatMap(t => t.legs ?? [])].flatMap(l => [l.mid]).concat(s.trafos.flatMap(t => c.nets(t.f).filter(n => n !== t.inp && !c.gnd(n) && !t.rails.some(r => r.net === n))), s.regs.flatMap(r => r.sw ? [r.sw] : []), s.ics.flatMap(i => i.pairs.flatMap(p => p.pins))))
  // Eine Drossel, die zur Endstufe oder zu einem Wandler gehört, ist kein Durchgang
  const coils = new Set<Footprint>([...s.bridges.flatMap(b => b.legs), ...s.bucks].flatMap(l => l.coil ? [l.coil] : []).concat(s.regs.flatMap(r => r.coil ? [r.coil] : []), s.ics.flatMap(i => i.pairs.flatMap(p => p.coils))))
  const feeds = (n: number) => at(n).some(f => role(f, n).some(s.supply) && !PROTECT.test(s.text(f))) || s.regs.some(r => r.inp === n || r.inp2 === n) || s.plugs(n).length > 0
  const caps = (n: number) => at(n).some(f => /^(C|EC|CE)$/.test(prefix(f)) && (faradOf(f) ?? 0) >= 0.9e-7)
  const boot = (n: number) => at(n).some(f => /^C/.test(prefix(f)) && c.far(f, n).some(m => jumps.has(m)))
  const memo = new Map<number, Link[]>()
  return n => {
    const had = memo.get(n); if (had) return had
    const out = new Map<string, Link>(), add = (f: Footprint, to: number, drop: number, kind: Link['kind']) => { if (!to || to === n || c.gnd(to)) return; const k = `${to}|${kind}`, o = out.get(k); if (o) { if (!o.f.includes(f)) o.f.push(f) } else out.set(k, { f: [f], to, drop, kind }) }
    for (const f of at(n)) {
      const p = prefix(f), l = c.nets(f), o = l.find(x => x !== n)!, r = role(f, n)
      if (s.isPlug(f) || busy.has(f)) continue
      if (l.length === 2 && !jumps.has(o)) {
        if (/^(F|FU|FB|NT)$/.test(p) || /^(L|DR)$/.test(p) && !coils.has(f) && !jumps.has(n)) { add(f, o, 0, 'direkt'); continue }
        if (/^R/.test(p)) {
          const R = ohmOf(f); if (R === undefined) continue
          if (R <= 0.5) add(f, o, 0, 'direkt')
          // Siebglied vor einem Versorgungsanschluss, Vorwiderstand eines Längstransistors
          else if (R <= 1000 && caps(o) && at(o).some(x => c.isIC(x) && role(x, o).some(s.supply)) || R <= 2200 && at(o).filter(x => !/^C/.test(prefix(x))).length === 2 && at(o).some(x => /^(Q|T)$/.test(prefix(x)) && role(x, o).some(y => /^(C\d?|COLLECTOR)$/.test(y)) && c.nets(x).some(e => e !== o && !low(e) && role(x, e).some(y => /^(E\d?|EMITTER)$/.test(y)) && (caps(e) || feeds(e))))) add(f, o, 0, 'widerstand')
          continue
        }
        if (/^(SW|S)$/.test(p) && feeds(o) && caps(o)) { add(f, o, 0, 'direkt'); continue }
      }
      if (/^(D|CR)$/.test(p) && !PROTECT.test(`${f.value} ${f.lib}`) && !ZENER.test(f.value) && c.pk(f).kind !== 'chipLED' && !/LED/i.test(`${f.value} ${f.lib}`)) {
        const pads = f.pads.filter(x => x.net && isPin(x)), names = c.roles(f), isA = r.some(x => /^(A\d?|ANODE)$/.test(x)) || !names.size && l.length === 2 && pads.find(x => x.num === '1')?.net !== n && /^(D_|Diode_|.*:D_)/.test(f.lib) || r.includes('+') && l.length === 2
        if (isA) for (const k of l) if (k !== n && !jumps.has(k) && !boot(k) && (role(f, k).some(x => /^(K\d?|C\d?|CATHODE|-)$/.test(x)) || !names.size) && (caps(k) || feeds(k))) add(f, k, /SS\d|1N58|B58|MBR|SK\d|BAT|SCHOTTKY|PMEG|RB\d|SB\d/i.test(f.value) ? 0.4 : 0.8, 'diode')
        continue
      }
      if (/^(Q|T)$/.test(p) && l.length === 3) {
        const g = l.find(x => role(f, x).some(y => /^(G|GATE|B|BASE)$/.test(y))), m = l.find(x => x !== n && x !== g); if (!g || g === n || !m || low(m) || jumps.has(m) || jumps.has(n)) continue
        const bjt = r.some(x => /^(C|COLLECTOR|E|EMITTER)\d?$/.test(x)); if (bjt && !(caps(m) || feeds(m))) continue
        // Ein Emitterfolger leitet nur vom Kollektor zum Emitter
        if (bjt && r.some(x => /^(E|EMITTER)/.test(x)) && (c.v(m) ?? 0) > (c.v(n) ?? 0)) continue
        add(f, m, bjt ? 0.7 : 0, 'transistor'); continue
      }
      // Eingebauter Regler oder Referenzausgang, der weitere Bausteine versorgt
      if (c.isIC(f) && r.some(s.supply) && !s.regs.some(x => x.f === f) && l.filter(m => role(f, m).some(s.supply)).sort((a, b) => role(f, b).filter(s.supply).length - role(f, a).filter(s.supply).length)[0] === n) for (const m of l) if (m !== n && role(f, m).some(x => /^(V?REF(_?OUT)?|VREG(_?V?OUT)?|REGOUT|INTVCC)$/.test(x)) && at(m).some(x => c.isIC(x) && role(x, m).some(s.supply))) add(f, m, 0, 'intern')
      if (c.isIC(f) && /TPS22\d|SY6280|MIC20\d\d|AP2[12]\d\d|NCP38\d|TPS20\d\d|TPS259\d/.test(s.text(f)) && r.some(x => /^V?IN\d?$/.test(x))) for (const m of l) if (role(f, m).some(x => /^V?OUT\d?$/.test(x))) add(f, m, 0, 'transistor')
    }
    const res = [...out.values()]; memo.set(n, res); return res
  }
}

const de = (v: number) => String(+v.toPrecision(4)).replace('.', ',')
const clean = (n: string) => n.replace(/^\//, '')
const list = (l: string[]) => l.length > 3 ? `${l.slice(0, 3).join(', ')} und ${l.length - 3} weitere` : l.join(', ')
/** Netze eines Eintrags wiederfinden: Schreibweise mit und ohne führenden Schrägstrich */
export const plugInput = (b: Board, net: number): PlugInput | undefined => { const k = b.nets[net] ?? '', p = b.plugs; return p?.[k] ?? p?.[clean(k)] ?? p?.['/' + k] }

/** Zeilen aller Stecker der Platine */
export function plugRows(board: Board, s: Stages = stagesOf(board)): PlugRow[] {
  const { c } = s, links = linksOf(s), name = (n: number) => clean(board.nets[n] ?? ''), all = c.parts.filter(s.isPlug), nets = [...new Set(all.flatMap(c.nets))]
  const refs = (n: number) => s.plugs(n).map(f => f.ref), pinsAt = (l: number[]) => all.reduce((k, f) => k + f.pads.filter(p => isPin(p) && l.includes(p.net)).length, 0)
  /** alles, was von diesen Netzen aus ohne Umwandlung erreicht wird */
  const reach = (start: number[]) => { const seen = new Set(start), todo = [...start]; for (const n of todo) for (const l of links(n)) if (!seen.has(l.to)) { seen.add(l.to); todo.push(l.to) } return seen }
  const outs = [...s.regs.map(r => r.out), ...s.bucks.map(l => l.out), ...s.trafos.flatMap(t => t.rails.map(r => r.net)), ...s.chargers.flatMap(x => x.sys ? [x.sys] : []), ...s.opaque.flatMap(x => x.out ? [x.out] : [])], driven = reach(outs)
  const feeds = (n: number): string | undefined => {
    const t = s.trafos.find(x => x.inp === n) ?? s.ics.find(x => x.inp === n); if (t) return `${t.f.ref} (${s.typ(t.f)})`
    if (s.bridges.some(x => x.top === n)) return `die Endstufe an ${name(n)}`
    if (s.bucks.some(x => x.top === n)) return `den Wandler an ${name(n)}`
    const r = s.regs.find(x => x.inp === n || x.inp2 === n) ?? s.chargers.find(x => x.inp === n) ?? s.opaque.find(x => x.nets.includes(n) && x.out !== n); if (r) return `${r.f.ref} (${s.typ(r.f)})`
    const lo = s.lows.find(l => l.net !== n && s.plugs(l.net).some(f => c.nets(f).includes(n))), only = s.at(n).filter(f => !s.isPlug(f)); if (lo && !(only.length && only.every(f => /^R/.test(prefix(f)) && (ohmOf(f) ?? 0) >= 47))) return `die von ${lo.f[0].ref} geschaltete Last`
    const u = s.at(n).find(f => (c.isIC(f) || c.pk(f).kind === 'module') && !isEsdArray(f) && !PROTECT.test(s.text(f)) && s.role(f, n).some(s.supply)); return u && `${u.ref} (${s.typ(u)})`
  }
  /** Rang einer möglichen Einspeisung: Was hängt dahinter, und wie viele Transistoren liegen dazwischen? Endstufe und Übertrager vor Reglern vor Bausteinen */
  const rank = (n: number) => {
    const cost = new Map([[n, 0]]), todo = [n]; let best = 1e9
    for (const m of todo) for (const l of links(m)) if (!cost.has(l.to)) { cost.set(l.to, cost.get(m)! + (l.kind === 'transistor' ? 1 : 0)); todo.push(l.to) }
    for (const [m, k] of cost) if (feeds(m)) best = Math.min(best, k + (s.trafos.some(x => x.inp === m) || s.bridges.some(x => x.top === m) || s.ics.some(x => x.inp === m) ? 0 : s.regs.some(x => x.inp === m) || s.chargers.some(x => x.inp === m) ? 10 : 20))
    return best
  }
  const rows: PlugRow[] = [], used = new Set<number>()
  const put = (l: number[], guess: PlugRole, kind: PlugKind, title: string, why: string, main: boolean, x: Partial<PlugRow> = {}) => {
    const input = plugInput(board, l[0]) ?? {}, at = [...new Set(l.flatMap(refs))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })); l.forEach(n => used.add(n))
    rows.push({ key: board.nets[l[0]], nets: l, refs: at, pins: pinsAt(l), role: input.role ?? guess, guess, kind, title, why, main, input, ...x })
  }
  // ---------- Leistungsausgänge
  for (const b of s.bridges) {
    const l = b.legs.map(x => x.out), who = b.legs.flatMap(x => [x.ups[0].ref, x.los[0].ref]).join(', ')
    if (b.kind === 'dreh') put(l, 'last', 'dreh', 'Motor, drei Phasen', `Drei Halbbrücken (${who} …) an ${name(b.top)}, jede Mitte führt an eine Klemme`, true)
    else if (b.kind === 'voll') put(l, 'last', b.filter ? 'ton' : 'motor', b.filter ? 'Lautsprecher an der Brückenendstufe' : 'Motor an der Vollbrücke', `Zwei Halbbrücken (${who}) an ${name(b.top)}${b.filter ? ', dahinter je eine Drossel' : ''}`, true)
    else put(l, 'last', b.filter && !s.low(b.bot) ? 'ton' : 'gleich', b.filter && !s.low(b.bot) ? 'Lautsprecher an der Halbbrücke' : 'Ausgang der Halbbrücke', `Halbbrücke ${who} an ${name(b.top)}`, true)
  }
  for (const i of s.ics) {
    const first: Record<string, PlugRow | undefined> = {}
    for (const p of i.pairs) { put(p.outs, 'last', p.kind, p.kind === 'ton' ? 'Lautsprecher' : 'Motor oder Last', `Ausgang von ${i.f.ref} (${i.name})${p.coils.length ? ` über ${p.coils.map(x => x.ref).join(' und ')}` : ''}`, true); const r = rows[rows.length - 1], q = first[p.kind]; if (!q) first[p.kind] = r; else if (r.input.amps === undefined && r.input.watts === undefined && r.input.ohm === undefined) { r.input = { ...q.input, ...(r.input.role ? { role: r.input.role } : {}) }; r.from = q.key } }
  }
  // ---------- Netzspannung
  for (const r of s.regs) if (r.kind === 'netzteil') {
    const hit = (n: number) => nets.filter(m => !used.has(m) && !c.gnd(m) && reach([m]).has(n)), a = hit(r.inp), b = r.inp2 ? hit(r.inp2) : []
    for (const n of a) put([n], 'quelle', 'netz', 'Netzspannung', `Speist das Netzteil ${r.f.ref} (${r.text})`, true, { volts: { nom: plugInput(board, n)?.volts ?? 230, min: 0.9 * (plugInput(board, n)?.volts ?? 230), max: 1.1 * (plugInput(board, n)?.volts ?? 230), how: plugInput(board, n)?.volts ? 'eingetragen' : 'übliche Netzspannung in Europa', given: plugInput(board, n)?.volts !== undefined } })
    for (const n of b) put([n], 'masse', 'netz', 'Netz, Rückleiter', `Zweiter Anschluss des Netzteils ${r.f.ref}`, false)
  }
  // ---------- Masse, Versorgung, Nebenausgänge, Signale
  for (const n of nets.filter(c.gnd)) put([n], 'masse', '', 'Masse', 'Bezug der Spannungen auf der Platine', false)
  const cell = (f: Footprint) => /^(BT|BAT)$/.test(prefix(f)) || c.pk(f).kind === 'battery'
  for (const n of nets) {
    if (used.has(n)) continue
    const v = c.volts.get(n), said = Object.keys(board.netVolts ?? {}).some(k => clean(k) === name(n)), volts = v && v.v !== 0 ? { volts: { nom: v.nom, min: v.min ?? v.sources[0]?.min ?? v.nom, max: v.v, how: v.how, given: said } } : {}
    const bat = s.plugs(n).find(cell), minus = bat && !c.gnd(n) && (s.role(bat, n).some(x => /^(-|NEG|MINUS)$/.test(x)) || /(-|_N|NEG|MINUS)$/.test(name(n)))
    if (minus) { put([n], 'masse', 'akku', 'Akku, Minuspol', `Minuspol von ${bat.ref}`, false); continue }
    const lo = s.lows.find(l => l.net === n || s.at(n).some(f => /^(L|R|F|FB)$/.test(prefix(f)) && c.nets(f).length === 2 && c.nets(f).includes(l.net) && (prefix(f) !== 'R' || (ohmOf(f) ?? 1e9) <= 1000)))
    const wind = s.trafos.find(t => t.inp !== n && c.nets(t.f).includes(n)); if (wind) { put([n], 'signal', '', `Wicklung von ${wind.f.ref}`, `Anschluss des Übertragers ${wind.f.ref}, seine Leistung ist in der Stufe enthalten`, false); continue }
    if (lo && !driven.has(n)) {
      const back = s.plugs(n).flatMap(c.nets).find(m => m !== n && !c.gnd(m) && !s.lows.some(l => l.net === m))
      // Leuchtdiode am Stecker: Der Vorwiderstand auf der Platine begrenzt den Strom, da gibt es nichts anzugeben
      const pre = back === undefined ? [] : s.at(back).filter(f => !s.isPlug(f)); if (pre.length && pre.every(f => /^R/.test(prefix(f)) && (ohmOf(f) ?? 0) >= 47)) { put([n], 'signal', '', 'Anzeige', `Hinter ${pre.map(f => f.ref).join(', ')}, der Widerstand begrenzt den Strom`, false); continue }
      put([n], 'last', 'schalt', 'geschalteter Ausgang', `${lo.f.map(f => f.ref).join(', ')} zieht den Anschluss nach Masse${back ? `, die andere Seite der Last liegt an ${name(back)}` : ''}`, false, back ? { back } : {}); continue
    }
    const on = [...reach([n])], what = on.map(feeds).find(Boolean)
    // Zwei Klemmen an derselben Schiene: Die Einspeisung ist die, hinter der die Leistungsstufe ohne Umweg über einen Schalter liegt
    const better = bat || !what ? undefined : nets.find(m => m !== n && !c.gnd(m) && !driven.has(m) && !s.plugs(m).some(cell) && !s.lows.some(l => l.net === m) && on.includes(m) && reach([m]).has(n) && rank(m) < rank(n))
    if (better && !driven.has(n)) { put([n], 'last', 'schiene', `Schiene ${name(n)} nach außen`, `Kommt über einen Schalter aus ${name(better)}; was außen daran hängt, weiß BoardLab nicht`, false, volts); continue }
    if (bat || !driven.has(n) && what) { put([n], 'quelle', bat ? 'akku' : v?.sources.some(x => x.kind === 'usb') ? 'usb' : 'netzteil', bat ? 'Akku' : v?.sources.some(x => x.kind === 'usb') ? 'USB' : 'Versorgung', bat ? `${bat.ref} ist ein Akkuhalter oder Batterieanschluss` : `Speist ${what}, und nichts auf der Platine erzeugt diese Spannung`, true, volts); continue }
    if (driven.has(n)) {
      const r = s.regs.find(x => reach([x.out]).has(n)); put([n], 'last', 'schiene', `Schiene ${name(n)} nach außen`, `${r ? `${r.f.ref} (${r.text}) erzeugt sie` : 'Die Platine erzeugt sie'}; was außen daran hängt, weiß BoardLab nicht`, false, volts); continue
    }
    const who = s.at(n).filter(f => !s.isPlug(f) && !/^(C|TP|H)$/.test(prefix(f))).map(f => f.ref); put([n], 'signal', '', name(n) || `Netz ${n}`, who.length ? `Führt nur an ${list(who)}: kein Versorgungsanschluss und kein Leistungsausgang` : 'Auf der Platine hängt nichts daran', false)
  }
  // Vom Nutzer umgestellt: Eine Versorgung oder Last, die BoardLab nicht vermutet hat, zählt als wichtig
  for (const r of rows) if (r.role !== r.guess) { r.main = r.role === 'quelle' || r.role === 'last'; if (r.role === 'quelle' && !r.kind) r.kind = 'netzteil'; if (r.role === 'last' && !r.kind) r.kind = 'schiene'; if (r.role === 'quelle' && !r.volts) { const v = c.volts.get(r.nets[0]); if (v?.v) r.volts = { nom: v.nom, min: v.min ?? v.nom, max: v.v, how: v.how, given: false } } }
  const ORDER: PlugRole[] = ['quelle', 'last', 'masse', 'signal']
  return rows.sort((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role) || Number(b.main) - Number(a.main) || (a.refs[0] ?? '').localeCompare(b.refs[0] ?? '', undefined, { numeric: true }))
}

/** Welche Größen an dieser Zeile Sinn ergeben. Am Drehstrommotor sagt der Wicklungswiderstand nichts über den Betriebsstrom */
export const unitsOf = (r: Pick<PlugRow, 'role' | 'kind'>): ('ohm' | 'watts' | 'amps')[] => r.role === 'quelle' ? ['amps', 'watts'] : r.kind === 'dreh' ? ['amps', 'watts'] : ['ohm', 'watts', 'amps']
export const hasLoad = (i: PlugInput) => i.amps !== undefined || i.watts !== undefined || i.ohm !== undefined

/** Eintrag an einer Zeile ändern; ein leerer Eintrag verschwindet */
export function setPlug(board: Board, key: string, patch: PlugInput | undefined): Board {
  const old = Object.keys(board.plugs ?? {}).find(k => clean(k) === clean(key)), rest = Object.fromEntries(Object.entries(board.plugs ?? {}).filter(([k]) => k !== old)), next = cleanPlug(patch)
  // Auch leer bleibt das Feld stehen: Es sagt, dass aus den Steckern gerechnet wird
  return { ...board, plugs: next ? { ...rest, [key]: next } : rest }
}
export interface PlugText { volts?: [number, number]; input: PlugInput }
/**
 * „12 V", „10-14,4 V 160 A", „1 Ohm", „15 A", „nichts": Angabe zu einem Stecker als Text. Unlesbares ergibt undefined, nie einen halben Wert.
 */
export function readPlugText(text: string): PlugText | undefined {
  let t = text.trim().replace(/(\d),(\d)/g, '$1.$2').replace(/[–—]/g, '-').replace(/bis/gi, '-').replace(/\s+/g, ' '); if (!t) return undefined
  if (/^(nichts|leer|frei|none|open|-)$/i.test(t)) return { input: { amps: 0 } }
  const out: PlugText = { input: {} }; let any = false
  if (/^(gnd|masse|0 ?v)$/i.test(t)) return { input: { role: 'masse' } }
  if (/^signal$/i.test(t)) return { input: { role: 'signal' } }
  const num = '([+-]?\\d+(?:\\.\\d+)?)', take = (re: RegExp, fn: (m: RegExpExecArray) => void) => { const m = re.exec(t); if (m) { fn(m); any = true; t = t.replace(m[0], ' ') } }
  take(new RegExp(`${num}\\s*V?\\s*-\\s*${num}\\s*V(?![a-z])(?:DC|AC)?`, 'i'), m => { out.volts = [Math.min(+m[1], +m[2]), Math.max(+m[1], +m[2])] })
  if (!out.volts) take(new RegExp(`${num}\\s*V(?:DC|AC)?(?![a-z])`, 'i'), m => { out.volts = [+m[1], +m[1]] })
  const PRE: Record<string, number> = { m: 1e-3, k: 1e3, '': 1 }
  for (const [k, u] of [['amps', 'A(?:mpere)?'], ['watts', 'W(?:att)?'], ['ohm', '(?:Ω|Ohms?|R)']] as const) take(new RegExp(`${num}\\s*([mk]?)\\s*${u}(?![a-zäöü])`, 'i'), m => { const f = m[2] === 'M' ? undefined : PRE[m[2].toLowerCase()], v = f === undefined ? NaN : +m[1] * f; if (v >= LIMIT[k][0] && v <= LIMIT[k][1]) out.input[k] = v; else any = false })
  const rest = t.replace(/(max(imal)?|höchstens|je|pro|phase|quelle|last|versorgung|eff|rms|dc|ac|und|,|;|\/|\.|=|\+|:)/gi, ' ').trim()
  return any && !rest ? out : undefined
}
export const plugSay = (r: PlugRow): string => r.role === 'quelle' ? `${r.volts ? `${de(r.volts.nom)} V` : 'Spannung fehlt'}${r.input.amps !== undefined ? `, höchstens ${de(r.input.amps)} A` : r.input.watts !== undefined ? `, höchstens ${de(r.input.watts)} W` : ''}` : r.role === 'last' ? r.input.amps === 0 || r.input.watts === 0 ? 'nichts angeschlossen' : r.input.ohm !== undefined ? `${de(r.input.ohm)} Ω` : r.input.watts !== undefined ? `${de(r.input.watts)} W` : r.input.amps !== undefined ? `${de(r.input.amps)} A` : 'nicht angegeben' : ''
