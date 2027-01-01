// Was an den Steckern anliegt: Pins desselben Netzes sind eine Zeile, dazu ein Vorschlag, ob dort Versorgung, Masse, Last oder ein Signal liegt,
// mit Begründung und vom Nutzer änderbar. Eingetragen wird nur an diesen Zeilen (Board.plugs), den Rest rechnet der Leistungsbaum (tree.ts).
import { isPin, type Board, type Footprint } from '../model'
import { faradOf, ohmOf } from '../parts/resolve'
import { prefix } from '../review/derating'
import { isEsdArray } from '../circuit/kinds'
import { cleanPlug, PLUG_LIMIT as LIMIT, type PlugInput, type PlugRole } from './plugInput'
import { HIGH_SIDE, stagesOf, type Stages } from './stages'
import { isSupplyNet, PROTECT, waysOf, ZENER } from './ways'

export { cleanPlug, type PlugInput, type PlugRole }

export type PlugKind = 'netzteil' | 'netz' | 'akku' | 'usb' | 'ton' | 'dreh' | 'motor' | 'gleich' | 'schalt' | 'schiene' | 'led' | 'wechsel' | 'fahne' | 'kontakt' | ''
export interface PlugRow {
  /** Schlüssel in Board.plugs: Name des ersten Netzes der Zeile; „#J2" = weitere Klemme J2 an der Schiene einer Versorgung */
  key: string
  nets: number[]
  /** Stecker, an denen das Netz liegt, und Zahl der Pins */
  refs: string[]; pins: number
  role: PlugRole; kind: PlugKind
  /** Als Versorgung nur vermutet: Eine bloße Angabe in Ampere kann hier genauso gut die Last meinen */ unsure?: true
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

export interface Link { f: Footprint[]; to: number; drop: number; kind: 'direkt' | 'diode' | 'transistor' | 'widerstand' | 'intern' }
/** Teile, durch die der Strom einer Schiene unverändert weiterfließt: Sicherung, Drossel, Messwiderstand, Diode, Verpolschutz, Lastschalter */
export function linksOf(s: Stages): (n: number) => Link[] {
  const { c, at, role, low } = s, busy = new Set([...s.trafos.flatMap(t => t.fets), ...s.bridges.flatMap(b => b.legs).concat(s.bucks, s.inner, s.trafos.flatMap(t => t.legs ?? [])).flatMap(l => [...l.ups, ...l.los]), ...s.lows.flatMap(l => l.f), ...s.regs.map(r => r.f), ...s.regs.flatMap(r => r.diode ? [r.diode] : []), ...s.opaque.map(x => x.f), ...s.zeners.flatMap(z => [z.d, ...z.r]), ...s.ics.flatMap(x => x.push ? [x.push.up, x.push.lo, ...x.push.ups, ...x.push.los] : [])])
  const jumps = new Set([...s.bridges.flatMap(b => b.legs), ...s.bucks, ...s.inner, ...s.trafos.flatMap(t => t.legs ?? [])].flatMap(l => [l.mid]).concat(s.trafos.flatMap(t => c.nets(t.f).filter(n => n !== t.inp && !c.gnd(n) && !t.rails.some(r => r.net === n))), s.regs.flatMap(r => r.sw ? [r.sw] : []), s.ics.flatMap(i => [...i.pairs.flatMap(p => p.pins), ...i.loose]), s.opaque.flatMap(x => /^(Q|T)$/.test(prefix(x.f)) ? x.nets.slice(1) : []), s.leds.map(x => x.nets[1])))
  /** Ein Durchgang ändert die Spannung nicht. Liegt dahinter eine deutlich andere bekannte Spannung, ist es keiner, sondern Teil eines Wandlers */
  const fits = (a: number, b: number, drop: number) => { const x = c.volts.get(a)?.nom, y = c.volts.get(b)?.nom; return !x || !y || Math.sign(x) === Math.sign(y) && Math.abs(Math.abs(x) - drop - Math.abs(y)) <= 0.25 * Math.max(Math.abs(x), Math.abs(y)) + 0.6 }
  /** Quellenumschaltung: An der Kathode von f kommt über eine andere Diode eine zweite, höhere Versorgung an. Speist f allein, liegt dort seine eigene Spannung */
  const joint = (f: Footprint, n: number, k: number) => { const v = c.volts.get(k)?.nom, u = c.volts.get(n)?.nom; return !!v && !!u && u > 0 && v > u && at(k).some(x => x !== f && /^(D|CR)$/.test(prefix(x)) && role(x, k).some(y => /^(K\d?|C\d?|CATHODE)$/.test(y)) && c.nets(x).some(m => m !== k && m !== n && !jumps.has(m) && isSupplyNet(s, m) && fits(m, k, 0.8))) }
  /** An einem Stecker liegt eine kleinere Spannung als davor: Dort kann ein Akku hängen, der geladen wird. Seine Spannung sperrt den Weg nicht */
  const into = (n: number, k: number) => !jumps.has(k) && behind(k).some(m => m !== n && s.plugs(m).length > 0 && (c.volts.get(m)?.nom ?? 0) > 0 && (c.volts.get(n)?.nom ?? 0) > c.volts.get(m)!.nom)
  /** dasselbe Netz und was nur eine Sicherung, Drossel oder ein Messwiderstand davon trennt */
  const behind = (k: number) => { const seen = [k]; for (const m of seen) for (const f of at(m)) if ((/^(F|FB|L|NT|JP)$/.test(prefix(f)) || /^R/.test(prefix(f)) && (ohmOf(f) ?? 9) <= 1) && c.nets(f).length === 2) for (const x of c.nets(f)) if (!seen.includes(x) && !c.gnd(x)) seen.push(x); return seen }
  // Eine Drossel, die zur Endstufe oder zu einem Wandler gehört, ist kein Durchgang
  const coils = new Set<Footprint>([...s.bridges.flatMap(b => b.legs), ...s.bucks].flatMap(l => l.coil ? [l.coil] : []).concat(s.regs.flatMap(r => r.coil ? [r.coil] : []), s.ics.flatMap(i => i.pairs.flatMap(p => p.coils))))
  const feeds = (n: number) => at(n).some(f => role(f, n).some(s.supply) && !PROTECT.test(s.text(f))) || s.regs.some(r => r.inp === n || r.inp2 === n) || s.plugs(n).length > 0
  const caps = (n: number) => at(n).some(f => /^(C|EC|CE)$/.test(prefix(f)) && (faradOf(f) ?? 0) >= 0.9e-7)
  const boot = (n: number) => at(n).some(f => /^C/.test(prefix(f)) && c.far(f, n).some(m => jumps.has(m)))
  const memo = new Map<number, Link[]>()
  return n => {
    const had = memo.get(n); if (had) return had
    const out = new Map<string, Link>(), add = (f: Footprint, to: number, drop: number, kind: Link['kind'], free = false) => { if (!to || to === n || c.gnd(to) || kind !== 'widerstand' && kind !== 'intern' && !free && !fits(n, to, drop)) return; const k = `${to}|${kind}`, o = out.get(k); if (o) { if (!o.f.includes(f)) o.f.push(f) } else out.set(k, { f: [f], to, drop, kind }) }
    for (const f of at(n)) {
      const p = prefix(f), l = c.nets(f), o = l.find(x => x !== n)!, r = role(f, n)
      if (s.isPlug(f) || busy.has(f)) continue
      if (l.length === 2 && !jumps.has(o)) {
        if (/^(F|FU|FB|NT)$/.test(p) || /^JP/.test(p) && /bridged/i.test(f.lib) || /^(L|DR)$/.test(p) && !coils.has(f) && !jumps.has(n)) { add(f, o, 0, 'direkt'); continue }
        if (/^(RT|NTC)$/.test(p) && (caps(o) || feeds(o)) && !low(o)) { add(f, o, 0, 'direkt'); continue }
        if (/^R/.test(p)) {
          const R = ohmOf(f); if (R === undefined) continue
          if (R <= 0.5) add(f, o, 0, 'direkt')
          // Siebglied vor einem Versorgungsanschluss, Vorwiderstand eines Längstransistors
          else if (R <= 1000 && caps(o) && at(o).some(x => c.isIC(x) && role(x, o).some(s.supply)) || R <= 2200 && at(o).filter(x => !/^C/.test(prefix(x))).length === 2 && at(o).some(x => /^(Q|T)$/.test(prefix(x)) && role(x, o).some(y => /^(C\d?|COLLECTOR)$/.test(y)) && c.nets(x).some(e => e !== o && !low(e) && role(x, e).some(y => /^(E\d?|EMITTER)$/.test(y)) && (caps(e) || feeds(e))))) add(f, o, 0, 'widerstand')
          continue
        }
        if (/^(SW|S)$/.test(p) && (feeds(o) && caps(o) || s.plugs(o).length)) { add(f, o, 0, 'direkt'); continue }
      }
      if (/^(D|CR)$/.test(p) && !PROTECT.test(`${f.value} ${f.lib}`) && !ZENER.test(f.value) && c.pk(f).kind !== 'chipLED' && !/LED/i.test(`${f.value} ${f.lib}`)) {
        const pads = f.pads.filter(x => x.net && isPin(x)), names = c.roles(f), isA = r.some(x => /^(A\d?|ANODE)$/.test(x)) || !names.size && l.length === 2 && pads.find(x => x.num === '1')?.net !== n && /^(D_|Diode_|.*:D_)/.test(f.lib) || r.includes('+') && l.length === 2
        if (isA) for (const k of l) if (k !== n && !jumps.has(k) && !boot(k) && (role(f, k).some(x => /^(K\d?|C\d?|CATHODE|-)$/.test(x)) || !names.size) && (caps(k) || feeds(k) || into(n, k))) add(f, k, /SS\d|1N58|B58|MBR|SK\d|BAT|SCHOTTKY|PMEG|RB\d|SB\d/i.test(f.value) ? 0.4 : 0.8, 'diode', joint(f, n, k) || into(n, k))
        continue
      }
      if (/^(Q|T)$/.test(p) && l.length === 3) {
        const g = l.find(x => role(f, x).some(y => /^(G|GATE|B|BASE)$/.test(y))), m = l.find(x => x !== n && x !== g); if (!g || g === n || !m || low(m) || jumps.has(m) || jumps.has(n)) continue
        const bjt = r.some(x => /^(C|COLLECTOR|E|EMITTER)\d?$/.test(x)); if (bjt && !(caps(m) || feeds(m) || s.plugs(m).length)) continue
        // Ein Emitterfolger leitet nur vom Kollektor zum Emitter
        if (bjt && r.some(x => /^(E|EMITTER)/.test(x)) && (c.v(m) ?? 0) > (c.v(n) ?? 0)) continue
        // Ein regelnder Transistor senkt die Spannung wie ein Linearregler: Dahinter darf sie deutlich kleiner sein
        add(f, m, bjt ? 0.7 : 0, 'transistor', (c.v(n) ?? 0) > (c.v(m) ?? 0) && (s.gate(f).state === 'linear' || into(n, m))); continue
      }
      // Relais: Der Strom geht vom gemeinsamen Kontakt weiter an Schließer und Öffner
      if (/^(K|RL|RE)$/.test(p)) { const com = (x: string) => /^(COM\d?|C\d?|[1-4]1)$/.test(x), th = (x: string) => /^(N[OC]\d?|[1-4][24])$/.test(x), pole = (x: string) => /^[1-4][124]$/.test(x) ? x[0] : /\d$/.exec(x)?.[0] ?? ''; for (const x of r) for (const m of l) if (m !== n && !jumps.has(m)) for (const y of role(f, m)) if ((com(x) && th(y) || th(x) && com(y) && !s.plugs(n).length) && pole(x) === pole(y)) add(f, m, 0, 'transistor'); continue }
      // Eingebauter Regler oder Referenzausgang, der weitere Bausteine versorgt
      if (c.isIC(f) && r.some(s.supply) && !s.regs.some(x => x.f === f) && l.filter(m => role(f, m).some(s.supply)).sort((a, b) => role(f, b).filter(s.supply).length - role(f, a).filter(s.supply).length)[0] === n) for (const m of l) if (m !== n && role(f, m).some(x => /^(V?REF(_?OUT)?|VREG(_?V?OUT)?|REGOUT|INTVCC)$/.test(x)) && at(m).some(x => c.isIC(x) && role(x, m).some(s.supply))) add(f, m, 0, 'intern')
      if (HIGH_SIDE.test(s.text(f)) && r.some(x => /^(V?IN\d?|V?BB\d?|VCC\d?|VS\d?|VDD|PVIN|\+?VBAT)$/.test(x)) && !(r.includes('IN') && l.some(m => role(f, m).some(x => /^(V?BB\d?|VCC\d?|VS\d?)$/.test(x))))) for (const m of l) if (role(f, m).some(x => /^V?OUT(PUT)?[A-D]?\d?$/.test(x))) add(f, m, 0, 'transistor')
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
  const { c, role } = s, links = linksOf(s), name = (n: number) => clean(board.nets[n] ?? ''), all = c.parts.filter(s.isPlug), nets = [...new Set(all.flatMap(c.nets))]
  const refs = (n: number) => s.plugs(n).map(f => f.ref), pinsAt = (l: number[]) => all.reduce((k, f) => k + f.pads.filter(p => isPin(p) && l.includes(p.net)).length, 0)
  /** alles, was von diesen Netzen aus ohne Umwandlung erreicht wird */
  const reach = (start: number[]) => { const seen = new Set(start), todo = [...start]; for (const n of todo) for (const l of links(n)) if (!seen.has(l.to)) { seen.add(l.to); todo.push(l.to) } return seen }
  const outs = [...s.regs.map(r => r.out), ...s.bucks.map(l => l.out), ...s.trafos.flatMap(t => t.rails.map(r => r.net)), ...s.chargers.flatMap(x => x.sys ? [x.sys] : []), ...s.opaque.flatMap(x => x.outs ?? []), ...s.zeners.map(z => z.out)], driven = reach(outs)
  const feeds = (n: number): string | undefined => {
    const t = s.trafos.find(x => x.inp === n) ?? s.ics.find(x => x.inp === n); if (t) return `${t.f.ref} (${s.typ(t.f)})`
    if (s.bridges.some(x => x.top === n)) return `die Endstufe an ${name(n)}`
    if (s.bucks.some(x => x.top === n)) return `den Wandler an ${name(n)}`
    const r = s.regs.find(x => x.inp === n || x.inp2 === n) ?? s.chargers.find(x => x.inp === n) ?? s.opaque.find(x => x.nets.includes(n) && !x.outs?.includes(n)); if (r) return `${r.f.ref} (${s.typ(r.f)})`
    const lo = s.lows.find(l => l.net !== n && s.plugs(l.net).some(f => c.nets(f).includes(n))), only = s.at(n).filter(f => !s.isPlug(f)); if (lo && !(only.length && only.every(f => /^R/.test(prefix(f)) && (ohmOf(f) ?? 0) >= 47))) return `die von ${lo.f[0].ref} geschaltete Last`
    // Messpin: Steuert der Baustein den Transistor, der dieses Netz speist, liest er hier nur die Spannung ab. Am Akku kann er dort auch wirklich speisen
    const senses = (f: Footprint) => !s.plugs(n).some(x => cell0(x) || /AKKU|BATT|LI-?(ION|PO)|LIFEPO|BLEI/i.test(`${x.value} ${x.descr ?? ''}`)) && !/(^|[_+])V?_?(BAT|BATT|AKKU|CELL)(?![A-Z])/i.test(name(n)) && role(f, n).every(x => /^V?(BAT|OUT|SENSE)\w*$/.test(x)) && s.at(n).some(q => /^(Q|T)$/.test(prefix(q)) && role(q, n).some(x => !/^(G|GATE|B|BASE)\d?$/.test(x)) && c.nets(q).some(g => g !== n && role(q, g).some(x => /^(G|GATE|B|BASE)\d?$/.test(x)) && c.nets(f).includes(g)))
    const u = s.at(n).find(f => (c.isIC(f) || c.pk(f).kind === 'module') && !senses(f) && !isEsdArray(f) && !PROTECT.test(s.text(f)) && s.role(f, n).some(s.supply)); return u && `${u.ref} (${s.typ(u)})`
  }
  /** Rang einer möglichen Einspeisung: Was hängt dahinter, und wie viele Transistoren liegen dazwischen? Endstufe und Übertrager vor Reglern vor Bausteinen */
  const rank = (n: number) => {
    const cost = new Map([[n, 0]]), todo = [n]; let best = 1e9
    for (const m of todo) for (const l of links(m)) if (!cost.has(l.to)) { cost.set(l.to, cost.get(m)! + (l.kind === 'transistor' ? 1 : 0)); todo.push(l.to) }
    for (const [m, k] of cost) if (feeds(m)) best = Math.min(best, k + (s.trafos.some(x => x.inp === m) || s.bridges.some(x => x.top === m) || s.ics.some(x => x.inp === m) ? 0 : s.regs.some(x => x.inp === m) || s.chargers.some(x => x.inp === m) ? 10 : 20))
    return best
  }
  // ---------- Welche Klemme speist, wenn mehrere dieselbe Schiene führen?
  const cell0 = (f: Footprint) => /^(BT|BAT)$/.test(prefix(f)) || c.pk(f).kind === 'battery', num = (a: Footprint, b: Footprint) => a.ref.localeCompare(b.ref, undefined, { numeric: true })
  /** Wie sehr eine Klemme nach Einspeisung aussieht: Bauart und Beschriftung */
  const score = (f: Footprint) => { const t = `${f.value} ${f.descr ?? ''}`; return (cell0(f) || ['usb', 'jack', 'xt'].includes(c.pk(f).kind) ? 3 : 0) + (/NETZ|POWER|PWR|SUPPLY|DC.?IN|\bV?IN\b|INPUT|EINGANG|VERSORG|SPEIS|AKKU|BATT|SOLAR/i.test(t) ? 2 : 0) - (/LAST|LOAD|LED|MOTOR|OUT|AUSGANG|L(Ü|UE)FTER|\bFAN|VENTIL|PUMP|HEIZ|LAMP|RELAY/i.test(t) ? 2 : 0) }
  const said = (k: string) => board.plugs?.[k]?.role, own = (n: number) => plugInput(board, n)?.role ?? (Object.keys(board.netVolts ?? {}).some(k => clean(k) === name(n) && board.netVolts![k].source === 'nutzer') ? 'quelle' as const : undefined)
  const swNets = new Set([...s.lows.map(l => l.net), ...s.bridges.flatMap(b => b.legs.map(l => l.out)), ...s.ics.flatMap(i => i.pairs.flatMap(p => p.outs))])
  /** Klemmen an der Schiene n: speisende, weitere (ohne Beleg für eine Aufgabe) und solche, die eine geschaltete Last mit Plus versorgen */
  const split = (n: number) => {
    const all = [...s.plugs(n)].sort(num), partner = (f: Footprint) => c.nets(f).some(m => m !== n && swNets.has(m)), told = [...all, ...s.at(n).filter(s.lug)].filter(f => said('#' + f.ref) === 'quelle'), cand = all.filter(f => !partner(f)), pool = told.length ? told : cand.length ? cand : all, best = [...pool].sort((a, b) => score(b) - score(a) || num(a, b)), main = told.length ? told : best.slice(0, 1)
    return { main, other: all.filter(f => !main.includes(f) && !partner(f)) }
  }
  /** Netze, die nur über Sicherung, Messwiderstand, 0 Ω oder Drossel zusammenhängen: Eine Klemme speist, die übrigen sind zu erfragen */
  const joined = (n: number) => { const seen = [n]; for (const m of seen) for (const l of links(m)) if (l.kind === 'direkt' && !seen.includes(l.to)) seen.push(l.to); return seen }
  const W = waysOf(s, n => driven.has(n) || isSupplyNet(s, n))
  /** Der Name nennt die Spannung oder der Nutzer hat sie eingetragen, und auf der Platine hängt etwas daran */
  const named = (n: number) => !!c.volts.get(n)?.sources.some(x => (x.kind === 'name' || x.kind === 'vorgabe') && x.nom !== 0) && s.at(n).some(f => !s.isPlug(f) && !/^(C|TP|H)$/.test(prefix(f))) && !s.at(n).some(f => /^(D|CR)$/.test(prefix(f)) && role(f, n).some(x => /^K|CATHODE/.test(x)) && c.nets(f).some(m => m !== n && s.at(m).some(t => /^(T|TR|L)$/.test(prefix(t)))))
  const whatAt = (n: number) => [...reach([n])].map(feeds).find(Boolean) ?? (named(n) ? `alles an ${name(n)}` : undefined)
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
  for (const x of s.leds) put(x.nets, 'last', 'led', `Leuchtdioden am Treiber ${x.f.ref}`, `${x.f.ref} (${s.typ(x.f)}) hält den Strom der Kette fest`, true)
  for (const x of s.rects) x.ac.filter(n => !used.has(n) && s.plugs(n).length).forEach((n, k) => { const v = plugInput(board, n)?.volts ?? Math.abs(c.volts.get(n)?.nom ?? 0); put([n], k ? 'masse' : 'quelle', k ? '' : 'wechsel', k ? 'Wechselspannung, Rückleiter' : 'Versorgung vor dem Gleichrichter', `Speist den Gleichrichter ${x.f.ref}`, !k, !k && v ? { volts: { nom: v, min: v, max: v, how: 'eingetragen', given: true } } : {}) })
  // ---------- Netzspannung
  for (const r of s.regs) if (r.kind === 'netzteil') {
    const hit = (n: number) => nets.filter(m => !used.has(m) && !c.gnd(m) && reach([m]).has(n)), a = hit(r.inp), b = r.inp2 ? hit(r.inp2) : []
    // Hinter einem Schalter (Triac, Relais) liegt keine zweite Einspeisung, sondern die geschaltete Last
    const hard = (n: number) => { const seen = [n]; for (const m of seen) for (const l of links(m)) if (l.kind !== 'transistor' && !seen.includes(l.to)) seen.push(l.to); return seen.includes(r.inp) }, feed = a.some(hard) ? a.filter(hard) : a
    for (const n of a) if (!feed.includes(n)) put([n], 'last', 'schiene', 'Geschalteter Ausgang an Netzspannung', `Kommt über einen Schalter aus ${name(feed[0])}; was außen daran hängt, weiß BoardLab nicht`, true)
    for (const n of feed) put([n], 'quelle', 'netz', 'Netzspannung', `Speist das Netzteil ${r.f.ref} (${r.text})`, true, { volts: { nom: plugInput(board, n)?.volts ?? 230, min: 0.9 * (plugInput(board, n)?.volts ?? 230), max: 1.1 * (plugInput(board, n)?.volts ?? 230), how: plugInput(board, n)?.volts ? 'eingetragen' : 'übliche Netzspannung in Europa', given: plugInput(board, n)?.volts !== undefined } })
    for (const n of b) put([n], 'masse', 'netz', 'Netz, Rückleiter', `Zweiter Anschluss des Netzteils ${r.f.ref}`, false)
  }
  // ---------- Potentialfreie Relaiskontakte: Alle Kontakte eines Relais liegen nur an Klemmen. Eine Zeile je Relais, gleiche Relais übernehmen die erste Angabe
  let model: PlugRow | undefined
  for (const k of c.parts.filter(f => /^(K|RL|RE)$/.test(prefix(f))).sort(num)) {
    const coil = W.coilNets(k), l = c.nets(k).filter(n => !coil.includes(n)), at = (n: number) => s.at(n).filter(f => !/^(K|RL|RE|RV|MOV|C|TP|F|FU)$/.test(prefix(f)) && !(/^R/.test(prefix(f)) && c.far(f, n).every(m => l.includes(m) || s.at(m).every(x => x === f || /^C/.test(prefix(x))))))
    if (!coil.length || l.length < 2 || l.some(n => c.gnd(n) || used.has(n) || own(n) !== undefined && own(n) !== 'last' || at(n).some(f => !s.isPlug(f))) || l.filter(n => s.plugs(n).length).length < 2) continue
    const com = (n: number) => Number(role(k, n).some(r => /^(COM\d?|C\d?|[1-4]1)$/.test(r))); l.sort((a, b) => com(b) - com(a))
    put(l.filter(n => s.plugs(n).length), 'last', 'kontakt', 'Potentialfreier Relaiskontakt', `Kontakte von ${k.ref} (${s.typ(k)}): Der Strom kommt von außen und geht nach außen, die Versorgung der Platine liefert ihn nicht`, false)
    const r = rows[rows.length - 1]; if (!model) model = r; else if (!hasLoad(r.input) && hasLoad(model.input)) { r.input = { ...model.input, ...(r.input.role ? { role: r.input.role } : {}) }; r.from = model.key }
  }
  for (const r of s.regs) if (r.cc && !used.has(r.cc.net) && s.plugs(r.cc.net).length) put([r.cc.net], 'signal', '', 'Konstantstrom', `${r.f.ref} hält hier ${de(r.cc.amps * 1000)} mA fest, der Wert folgt aus ${r.cc.r.ref}`, false)
  // ---------- Masse, Versorgung, Nebenausgänge, Signale
  for (const n of nets.filter(c.gnd)) put([n], 'masse', '', 'Masse', 'Bezug der Spannungen auf der Platine', false)
  const cell = (f: Footprint) => /^(BT|BAT)$/.test(prefix(f)) || c.pk(f).kind === 'battery'
  for (const n of nets) {
    if (used.has(n)) continue
    const v = c.volts.get(n), said = Object.keys(board.netVolts ?? {}).some(k => clean(k) === name(n)), volts = v && v.v !== 0 ? { volts: { nom: v.nom, min: v.min ?? v.sources[0]?.min ?? v.nom, max: v.v, how: v.how, given: said } } : {}
    const bat = s.plugs(n).find(cell), minus = bat && !c.gnd(n) && (s.role(bat, n).some(x => /^(-|NEG|MINUS)$/.test(x)) || /(-|_N|NEG|MINUS)$/.test(name(n)))
    if (minus) { put([n], 'masse', 'akku', 'Akku, Minuspol', `Minuspol von ${bat.ref}`, false); continue }
    const lo = s.lows.find(l => l.net === n || s.at(n).some(f => /^(L|R|F|FB)$/.test(prefix(f)) && c.nets(f).length === 2 && c.nets(f).includes(l.net) && (prefix(f) !== 'R' || (ohmOf(f) ?? 1e9) <= 1000)) && !isSupplyNet(s, n) && !driven.has(n))
    const wind = s.trafos.find(t => t.inp !== n && c.nets(t.f).includes(n)); if (wind) { put([n], 'signal', '', `Wicklung von ${wind.f.ref}`, `Anschluss des Übertragers ${wind.f.ref}, seine Leistung ist in der Stufe enthalten`, false); continue }
    if (lo && !driven.has(n)) {
      const back = s.plugs(n).flatMap(c.nets).find(m => m !== n && !c.gnd(m) && !s.lows.some(l => l.net === m))
      // Leuchtdiode am Stecker: Der Vorwiderstand auf der Platine begrenzt den Strom, da gibt es nichts anzugeben
      // Speist dort ein anderer Stecker oder führt der Widerstand nach Masse, begrenzt er die Last nicht
      const pre = back === undefined || s.plugs(back).some(f => !s.plugs(n).includes(f)) || s.at(back).some(f => !s.isPlug(f) && c.nets(f).some(c.gnd)) ? [] : s.at(back).filter(f => !s.isPlug(f)); if (pre.length && pre.every(f => /^R/.test(prefix(f)) && (ohmOf(f) ?? 0) >= 47)) { put([n], 'signal', '', 'Anzeige', `Hinter ${pre.map(f => f.ref).join(', ')}, der Widerstand begrenzt den Strom`, false); continue }
      put([n], 'last', 'schalt', 'geschalteter Ausgang', `${lo.f.map(f => f.ref).join(', ')} zieht den Anschluss nach Masse${back ? `, die andere Seite der Last liegt an ${name(back)}` : ''}`, false, back ? { back } : {}); continue
    }
    const on = [...reach([n])], what = whatAt(n)
    // Zwei Klemmen an derselben Schiene: Die Einspeisung ist die, hinter der die Leistungsstufe ohne Umweg über einen Schalter liegt
    const better = bat || !what ? undefined : nets.find(m => m !== n && !c.gnd(m) && !driven.has(m) && !s.plugs(m).some(cell) && !s.lows.some(l => l.net === m) && on.includes(m) && reach([m]).has(n) && rank(m) < rank(n))
    // Klemme hinter Sicherung oder Messwiderstand: Nur eine Seite speist. Beide als Versorgung zu rechnen ließe den Weg dazwischen stromlos
    const group = driven.has(n) || own(n) === 'quelle' ? [] : joined(n).filter(m => m !== n && !c.gnd(m) && !driven.has(m) && s.plugs(m).length && plugInput(board, m)?.role !== 'last' && !s.lows.some(l => l.net === m)), val = (m: number) => (own(m) === 'quelle' ? 100 : 0) + (split(m).other.length + split(m).main.length ? Math.max(...split(m).main.map(score)) * 10 : 0) - (c.nets(split(m).main[0]).some(x => swNets.has(x)) ? 30 : 0)
    const lead = group.length && [n, ...group].some(whatAt) ? [n, ...group].sort((a, b) => val(b) - val(a) || num(split(a).main[0], split(b).main[0]))[0] : n
    if (lead !== n) { const sw = s.plugs(n).every(f => c.nets(f).some(m => m !== n && swNets.has(m))); if (sw) { put([n], 'signal', '', `Plus für die geschaltete Last`, `Kommt von ${name(lead)}; der Strom steht beim geschalteten Ausgang`, false, volts); continue } put([n], 'last', 'schiene', `Klemme hinter ${name(lead)}`, `Liegt über Sicherung, Messwiderstand oder Drossel an ${name(lead)}. Speist sie die Platine, „Versorgung“ wählen`, true, volts); continue }
    // Nur der Name spricht für eine Versorgung, und über Diode oder Schalter kommt der Strom schon von einem anderen Stecker: ein Ausgang
    const from = !bat && !driven.has(n) && own(n) !== 'quelle' && !on.some(feeds) ? nets.find(m => m !== n && !c.gnd(m) && !on.includes(m) && !s.lows.some(l => l.net === m) && reach([m]).has(n)) : undefined
    if (from !== undefined) { put([n], 'last', 'schiene', `Schiene ${name(n)} nach außen`, `Kommt über eine Diode oder einen Schalter aus ${name(from)}; was außen daran hängt, weiß BoardLab nicht`, true, volts); continue }
    if (better && !driven.has(n)) { put([n], 'last', 'schiene', `Schiene ${name(n)} nach außen`, `Kommt über einen Schalter aus ${name(better)}; was außen daran hängt, weiß BoardLab nicht`, false, volts); continue }
    if (bat || !driven.has(n) && what) { put([n], 'quelle', bat ? 'akku' : v?.sources.some(x => x.kind === 'usb') ? 'usb' : 'netzteil', bat ? 'Akku' : v?.sources.some(x => x.kind === 'usb') ? 'USB' : 'Versorgung', bat ? `${bat.ref} ist ein Akkuhalter oder Batterieanschluss` : `Speist ${what}, und nichts auf der Platine erzeugt diese Spannung`, true, volts); continue }
    if (driven.has(n)) {
      const r = s.regs.find(x => reach([x.out]).has(n)); put([n], 'last', 'schiene', `Schiene ${name(n)} nach außen`, `${r ? `${r.f.ref} (${r.text}) erzeugt sie` : 'Die Platine erzeugt sie'}; was außen daran hängt, weiß BoardLab nicht`, false, volts); continue
    }
    // Führt ein Relaiskontakt, ein Transistor oder ein Ausgang ohne belegte kleine Grenze hierher, hängt dort womöglich eine Last
    const hit = W.drive(n); if (hit) { const pin = hit.kind === 'baustein' && !role(hit.f, n).some(x => /^V?O(UT)?|OUT|^(SH|SW|LX|PH|LED|DRAIN|M|MO)[A-Z]?\d?$/.test(x)); put([n], 'last', 'schiene', { kontakt: 'Ausgang am Relais', transistor: 'Ausgang am Transistor', baustein: 'Ausgang am Baustein', schiene: 'Ausgang', unbekannt: 'Ausgang' }[hit.kind] + ` ${hit.f.ref}`, `${hit.f.ref} (${s.typ(hit.f)}) kann hier Leistung abgeben; was außen daran hängt, weiß BoardLab nicht`, !pin, volts); continue }
    const who = s.at(n).filter(f => !s.isPlug(f) && !/^(C|TP|H)$/.test(prefix(f))).map(f => f.ref); put([n], 'signal', '', name(n) || `Netz ${n}`, who.length ? `Führt nur an ${list(who)}: kein Versorgungsanschluss und kein Leistungsausgang` : 'Auf der Platine hängt nichts daran', false)
  }
  // Schiene nach außen: Ein Stecker, der dort nur das Plus einer geschalteten Last führt, zählt nicht; Stecker mit eigener Angabe bekommen eine eigene Zeile
  for (const r of [...rows]) if (r.role === 'last' && r.kind === 'schiene' && r.nets.length === 1) {
    const n = r.nets[0], all = s.plugs(n), partner = all.filter(f => c.nets(f).some(m => m !== n && swNets.has(m))), solo = all.length < 2 ? [] : all.filter(f => !partner.includes(f) && board.plugs?.['#' + f.ref]), left = all.filter(f => !partner.includes(f) && !solo.includes(f)), pads = (l: Footprint[]) => l.reduce((k, f) => k + f.pads.filter(p => isPin(p) && p.net === n).length, 0)
    if (!partner.length && !solo.length) continue
    for (const f of solo) { const q = board.plugs!['#' + f.ref]; rows.push({ ...r, key: '#' + f.ref, refs: [f.ref], pins: pads([f]), role: q.role ?? 'last', input: q, title: r.title }) }
    if (left.length) { r.refs = left.map(f => f.ref).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })); r.pins = pads(left) } else if (!hasLoad(r.input)) { rows.splice(rows.indexOf(r), 1); if (partner.length) rows.push({ ...r, role: 'signal', guess: 'signal', kind: '', main: false, refs: partner.map(f => f.ref), pins: pads(partner), title: 'Plus für die geschaltete Last', why: 'Der Strom steht beim geschalteten Ausgang' }) }
  }
  // Weitere Klemmen an der Schiene einer Versorgung: eigene Zeile, sonst bliebe eine Last dort unbemerkt
  for (const r of [...rows]) if (r.role === 'quelle' && r.nets.length === 1 && (s.plugs(r.nets[0]).length > 1 || s.at(r.nets[0]).some(s.lug)) && r.kind !== 'netz') {
    const n = r.nets[0], { main, other } = split(n); r.refs = main.map(f => f.ref); r.pins = main.reduce((k, f) => k + f.pads.filter(p => isPin(p) && p.net === n).length, 0)
    for (const f of other) { const key = '#' + f.ref, input = board.plugs?.[key] ?? {}; rows.push({ key, nets: [n], refs: [f.ref], pins: f.pads.filter(p => isPin(p) && p.net === n).length, role: input.role ?? 'last', guess: 'last', kind: 'schiene', title: `Weitere Klemme an ${name(n)}`, why: `Liegt direkt an der Versorgung ${r.refs.join(', ')}. Speist sie ebenfalls, „Versorgung“ wählen, ist sie frei, „nichts“`, main: c.nets(f).length > 1, input }) }
  }
  // Lötfahnen, Schraubanschlüsse, Stromschienen: Daran kann eine Leitung hängen. Je Schiene eine Zeile, alle übrigen (Wicklungen, Ausgänge) zusammen in einer
  const lugs = c.parts.filter(f => s.lug(f) && !rows.some(r => r.role === 'quelle' && r.refs.includes(f.ref))).sort(num), lugRow = (l: Footprint[], x: Partial<PlugRow>) => { const key = '#' + l[0].ref, input = board.plugs?.[key] ?? {}; rows.push({ key, nets: [...new Set(l.flatMap(c.nets))], refs: l.map(f => f.ref), pins: l.length, role: input.role ?? 'last', guess: 'last', kind: 'schiene', title: '', why: '', main: false, input, ...x }) }, fed = reach([...rows.filter(r => r.role === 'quelle').flatMap(r => r.nets), ...outs]), onRail = (n: number) => fed.has(n) || isSupplyNet(s, n)
  for (const n of new Set(lugs.flatMap(c.nets).filter(onRail))) { const v = c.volts.get(n); const l = lugs.filter(f => c.nets(f)[0] === n); lugRow(l, { title: l.length > 1 ? 'Anschlussteile' : 'Anschlussteil', why: 'Ein Metallteil, an dem eine Leitung hängen kann. Führt es nur Strom auf der Platine weiter, „nichts“ wählen', ...(v ? { volts: { nom: v.nom, min: v.min ?? v.nom, max: v.v, how: v.how, given: false } } : {}) }) }
  // Hinter einem Schalter nach Masse ist das Teil der Anschluss der geschalteten Last
  const cut = lugs.filter(f => s.lows.some(l => l.net === c.nets(f)[0]) && !onRail(c.nets(f)[0])); for (const n of new Set(cut.flatMap(c.nets))) lugRow(cut.filter(f => c.nets(f)[0] === n), { kind: 'schalt', title: 'geschalteter Ausgang', why: `${s.lows.find(l => l.net === n)!.f.map(f => f.ref).join(', ')} zieht den Anschluss nach Masse, daran kann eine Last hängen` })
  const inside = lugs.filter(f => !onRail(c.nets(f)[0]) && !cut.includes(f)); if (inside.length) lugRow(inside, { kind: 'fahne', title: inside.length > 1 ? 'Übrige Anschlussteile' : 'Anschlussteil', why: `Metallteile an ${list([...new Set(inside.flatMap(c.nets))].map(name))}, an denen eine Leitung hängen kann. Führen sie nur zu Drossel, Übertrager oder Ausgang der Platine, „nichts“ wählen` })
  // Vom Nutzer umgestellt: Eine Versorgung oder Last, die BoardLab nicht vermutet hat, zählt als wichtig
  for (const r of rows) if (r.role !== r.guess) { r.main = r.role === 'quelle' || r.role === 'last'; if (r.role === 'quelle' && !r.kind) r.kind = 'netzteil'; if (r.role === 'last' && (!r.kind || /^(netzteil|akku|usb)$/.test(r.kind))) r.kind = 'schiene'; if (r.role === 'quelle' && !r.volts) { const v = c.volts.get(r.nets[0]); if (v?.v) r.volts = { nom: v.nom, min: v.min ?? v.nom, max: v.v, how: v.how, given: false } } }
  const feeds2 = rows.filter(r => r.role === 'quelle'); if (feeds2.length > 1) for (const r of feeds2) if (r.guess === 'quelle' && r.kind === 'netzteil' && r.input.role !== 'quelle' && r.nets.every(n => own(n) !== 'quelle' && s.plugs(n).every(f => score(f) <= 0))) r.unsure = true
  const ORDER: PlugRole[] = ['quelle', 'last', 'masse', 'signal']
  return rows.sort((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role) || Number(b.main) - Number(a.main) || (a.refs[0] ?? '').localeCompare(b.refs[0] ?? '', undefined, { numeric: true }))
}

/** Welche Größen an dieser Zeile Sinn ergeben. Am Drehstrommotor sagt der Wicklungswiderstand nichts über den Betriebsstrom */
export const unitsOf = (r: Pick<PlugRow, 'role' | 'kind'>): ('ohm' | 'watts' | 'amps')[] => r.role === 'quelle' ? ['amps', 'watts'] : r.kind === 'kontakt' ? ['amps'] : r.kind === 'dreh' || r.kind === 'led' ? ['amps', 'watts'] : ['ohm', 'watts', 'amps']
export const hasLoad = (i: PlugInput) => i.amps !== undefined || i.watts !== undefined || i.ohm !== undefined

/** Eintrag an einer Zeile ändern; ein leerer Eintrag verschwindet */
export function setPlug(board: Board, key: string, patch: PlugInput | undefined): Board {
  const old = Object.keys(board.plugs ?? {}).find(k => clean(k) === clean(key)), rest = Object.fromEntries(Object.entries(board.plugs ?? {}).filter(([k]) => k !== old)), next = cleanPlug(patch)
  // Auch leer bleibt das Feld stehen: Es sagt, dass aus den Steckern gerechnet wird
  return { ...board, plugs: next ? { ...rest, [key]: next } : rest }
}
export interface PlugText { volts?: [number, number]; /** Wechselspannung */ ac?: true; /** „je 0,8 A": gilt für jeden Ausgang des Steckers einzeln */ each?: true; input: PlugInput }
/**
 * „12 V", „10-14,4 V 160 A", „1 Ohm", „15 A", „nichts": Angabe zu einem Stecker als Text. Unlesbares ergibt undefined, nie einen halben Wert.
 */
export function readPlugText(text: string): PlugText | undefined {
  // „1.500 W" kann Tausend oder Eineinhalb heißen: nachfragen statt raten. Mit Komma („1,500 W") ist es eindeutig
  if (/(^|[^\d.,])[1-9]\d{0,2}\.\d{3}(?!\d)/.test(text)) return undefined
  let t = text.trim().replace(/(\d),(\d)/g, '$1.$2').replace(/[–—]/g, '-').replace(/\.\.+/g, '-').replace(/bis/gi, '-').replace(/(\d)R(\d)/g, '$1.$2 Ohm').replace(/±/g, '').replace(/\s+/g, ' '); if (!t) return undefined
  if (/^(?:(?:je|jeweils|pro|each|per)\s+)?(nichts|leer|frei|none|open|-)$/i.test(t)) return { input: { amps: 0 } }
  const out: PlugText = { input: {} }; let any = false, bad = false
  if (/^(gnd|masse|0 ?v)$/i.test(t)) return { input: { role: 'masse' } }
  if (/^signal$/i.test(t)) return { input: { role: 'signal' } }
  const num = '([+-]?\\d+(?:\\.\\d+)?)', take = (re: RegExp, fn: (m: RegExpExecArray) => void) => { const m = re.exec(t); if (m) { fn(m); any = true; t = t.replace(m[0], ' ') } }
  take(new RegExp(`${num}\\s*V?\\s*-\\s*${num}\\s*V(?:olt)?(?:DC|AC|~)?(?![a-z])`, 'i'), m => { out.volts = [Math.min(+m[1], +m[2]), Math.max(+m[1], +m[2])] })
  if (!out.volts) take(new RegExp(`${num}\\s*V(?:olt)?(?:DC|AC|~)?(?![a-z])`, 'i'), m => { out.volts = [+m[1], +m[1]] })
  const PRE: Record<string, number> = { m: 1e-3, k: 1e3, '': 1 }
  for (const [k, u] of [['amps', 'A(?:mpere)?'], ['watts', 'W(?:att)?'], ['ohm', '(?:Ω|Ohms?|R)']] as const) take(new RegExp(`${num}\\s*([mk]?)\\s*${u}(?![a-zäöü])`, 'i'), m => { const f = m[2] === 'M' ? undefined : PRE[m[2].toLowerCase()], v = f === undefined ? NaN : +m[1] * f; if (v >= LIMIT[k][0] && v <= LIMIT[k][1]) out.input[k] = v; else bad = true })
  if (/\bAC\b|~|\dV?AC\b/i.test(text)) out.ac = true
  if (/(^|\s)(je|jeweils|pro|each|per)(\s|$)/i.test(text)) out.each = true
  if (/quelle|versorgung|einspeisung|supply/i.test(text)) out.input.role = 'quelle'; else if (/\b(last|load)\b/i.test(text)) out.input.role = 'last'
  const rest = t.replace(/(max(imal)?|höchstens|ca\.?|etwa|rund|jeweils|je|pro|each|per|ausgang|kanal|channel|output|laden|ladestrom|charge|phase|quelle|last|load|versorgung|einspeisung|supply|eff|rms|dc|ac|~|und|,|;|\/|\.|=|\+|:)/gi, ' ').trim()
  return any && !bad && !rest ? out : undefined
}
export const plugSay = (r: PlugRow): string => r.role === 'quelle' ? `${r.volts ? `${de(r.volts.nom)} V` : 'Spannung fehlt'}${r.input.amps !== undefined ? `, höchstens ${de(r.input.amps)} A` : r.input.watts !== undefined ? `, höchstens ${de(r.input.watts)} W` : ''}` : r.role === 'last' ? r.input.amps === 0 || r.input.watts === 0 ? 'nichts angeschlossen' : r.input.ohm !== undefined ? `${de(r.input.ohm)} Ω${r.input.watts !== undefined ? ` (belastbar ${de(r.input.watts)} W, geht nicht in den Strom ein)` : ''}` : r.input.watts !== undefined ? `${de(r.input.watts)} W` : r.input.amps !== undefined ? `${de(r.input.amps)} A` : 'nicht angegeben' : ''
