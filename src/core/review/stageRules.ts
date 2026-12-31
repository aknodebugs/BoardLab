// Regeln für Nennwerte, Leistungspfad und Ausgänge: Teil im Wert gegen bestelltes Teil, Schalter in der Versorgung, Ausgang an Ausgang.
// Fehlt eine Angabe, steht der Punkt in „nicht geprüft" (open), nie in Ordnung.
import { isPin, type Footprint, type Pad } from '../model'
import { gelesen, NOT_READ } from '../parts/origin'
import { capRating, faradOf, ohmOf } from '../parts/resolve'
import { mainsOf } from '../safety/mains'
import { regRow } from '../sim/models'
import { between, diodeLimits, fetChannel, fetNets, isFet, orderedVolts, prefix, ratedVolts, resWatts, show, tvsLimits, type LimitCtx } from './derating'
import { diodeEnds, isLedPart } from './diodes'
import { hertz, tools, type ValueCtx } from './valueRules'
import { regulatorNets, zenerVolts } from './voltages'

/** Kleinste übliche Schaltfrequenz einer Endstufe (Richtwert: Motorsteuerungen ab etwa 8 bis 20 kHz, Schaltnetzteile und Endstufen höher) */
const F_LOW = 1e4
/** Logik mit offenem Drain und Bausteine mit abschaltbarem Ausgang dürfen sich eine Leitung teilen */
const OPEN_LOGIC = new Set(['01', '03', '05', '06', '07', '09', '12', '15', '22', '26', '33', '38', '45', '46', '47', '136', '145', '156', '159', '247', '266']), TRI_LOGIC = new Set(['125', '126', '240', '241', '244', '245', '251', '253', '257', '258', '353', '365', '366', '367', '368', '373', '374', '540', '541', '563', '564', '573', '574', '595', '646', '652', '4051', '4052', '4053', '4066', '4094', '173', '242', '243', '250', '295', '299', '348', '533', '534', '543', '544', '620', '623', '640', '643', '645', '670', '821', '823', '827', '828', '841', '843', '4503', '7541'])
const OPAMP = /(?<![A-Z0-9])(TL0[678]\d|LM(?:358|324|2904|2902|741|833)|NE553[24]|RC4558|NJM4558|OPA\d{3,4}|MCP60\d|MCP600\d|LMV3(?:21|58|24)|AD8\d{3}|TLV9\d{3}|TSV\d{3})/

export interface Bridge { mid: number; top: number; bot: number; refs: string[]; /** oben P-Kanal, unten N-Kanal: Beide Drains liegen an der Mitte */ mixed?: true }
/** Halbbrücken: Mitte zwischen der Source eines oberen und dem Drain eines unteren MOSFETs. mixed: auch P-Kanal an der Schiene über N-Kanal an Masse */
export function bridgesOf(c: LimitCtx, mixed = false): Bridge[] {
  const f = c.parts.filter(q => isFet(c, q)).map(q => ({ q, ...fetNets(c, q) })), out: Bridge[] = []
  for (const hi of f) if (hi.s && hi.d && hi.g && !c.gnd(hi.s) && hi.s !== hi.d && !out.some(b => b.mid === hi.s && b.top === hi.d)) { const lo = f.find(x => x.d === hi.s && x.s && x.s !== hi.d && x.s !== x.d && x.g !== hi.g); if (lo) out.push({ mid: hi.s, top: hi.d, bot: lo.s!, refs: [hi.q.ref, lo.q.ref] }) }
  if (mixed) for (const hi of f) {
    const { s, d, q } = hi; if (!s || !d || s === d || c.gnd(d) || !((c.near(s) ?? 0) > 0) || c.sw(s) || fetChannel(c, q) === 'N' || out.some(b => b.mixed && b.mid === d && b.top === s)) continue
    const lo = f.find(x => x.q !== q && x.d === d && x.s && x.s !== d && x.s !== s && (c.gnd(x.s) || (c.near(x.s) ?? 1) <= 0) && fetChannel(c, x.q) !== 'P'); if (lo) out.push({ mid: d, top: s, bot: lo.s!, refs: [q.ref, lo.q.ref], mixed: true })
  }
  return out
}
/** Spannung über der Brücke; eine Seite hinter einem Messwiderstand zählt wie das Netz dahinter */
const across = (c: LimitCtx, b: Bridge) => { const t = c.near(b.top), l = c.near(b.bot); return t !== undefined && l !== undefined && t > l ? t - l : undefined }

/** Bausteine mit eingebauter Endstufe: kleinste einstellbare Schaltfrequenz */
const STAGE_HZ: { re: RegExp; fsw: number; src: string }[] = [{ re: /TPA31(16|18|30)D2/, fsw: 376e3, src: gelesen('TI TPA3116D2/TPA3118D2/TPA3130D2 (SLOS708G)', 'Tab. „Electrical Characteristics": fOSC in der kleinsten Stufe 376 bis 424 kHz', '2026-12-31') }]

export function stageRules(x: ValueCtx): void {
  const { limits: c, add, open } = x, { text, role, isR, isC, isConn, at, resAt, names } = tools(c), bridges = bridgesOf(c)

  // ---------------------------------------------------------------- Wert und bestelltes Teil nennen verschiedene Spannungen
  const clash = new Map<string, { refs: string[]; f: typeof c.parts[number]; own: number; got: NonNullable<ReturnType<typeof orderedVolts>>; u?: number }>()
  for (const f of c.parts) {
    if (!isC(f)) continue
    const own = capRating(f), got = orderedVolts(f); if (!own || !got || got.v >= own * 0.98) continue
    const [a, b] = c.nets(f).map(c.v), u = a !== undefined && b !== undefined ? between(a, b) : undefined, short = u !== undefined && u > got.v, k = `${own}|${got.v}|${got.from}|${short}`, old = clash.get(k)
    if (old) old.refs.push(f.ref); else clash.set(k, { refs: [f.ref], f, own, got, u })
  }
  for (const { refs, f, own, got, u } of clash.values()) add(u !== undefined && u > got.v ? 'warn' : 'info', 'rating-clash', `${refs.join(', ')}: Wert nennt ${show(own, 'V')}, bestellt ist ein Teil für ${show(got.v, 'V')}`,
    `Im Wert steht „${f.value}“, die Nennspannung ${got.from} ist ${show(got.v, 'V')}. ${u === undefined ? 'Die Spannung am Kondensator ist nicht bekannt; hier zählt das bestellte Teil.' : u > got.v ? `Am Kondensator liegen ${show(u, 'V')}: Das bestellte Teil hält sie nicht aus.` : `Am Kondensator liegen ${show(u, 'V')}, das hält auch das bestellte Teil aus.`} Wert oder Teilenummer berichtigen.`,
    'Bestellschlüssel des Herstellers bzw. Katalogtext des bestellten Teils', refs, f.at)

  /** Schaltausgang eines Bausteins mit eingebauter Endstufe: Drossel am Ausgang, Bootstrap-Kondensator zum selben Baustein. Liefert die Spannung der Endstufe */
  const inner = (n: number): { f: typeof c.parts[number]; u?: number } | undefined => {
    if (!at(n).some(q => prefix(q) === 'L')) return undefined
    const f = at(n).filter(isC).flatMap(q => c.far(q, n)).flatMap(m => c.on(m).filter(q => c.isIC(q.f) && /^(BST?|BOOT|BSTRP|CB|C?BOOT|VB|BS)[A-Z0-9_]*$/.test(role(q.f, q.pad))).map(q => q.f)).find(q => c.nets(q).includes(n)); if (!f) return undefined
    const v = f.pads.filter(p => p.net && /^(P?VCC|P?VDD|VM|P?VIN|VBB|VS)[A-Z]?\d?$/.test(role(f, p))).map(p => c.v(p.net)).filter((q): q is number => q !== undefined); return { f, u: v.length ? Math.max(...v) : undefined }
  }

  // ---------------------------------------------------------------- Dämpfungsglied (R und C in Reihe am Schaltknoten): P = C · U² · f im Widerstand
  const seen = new Set<string>()
  for (const f of c.parts) {
    if (!isR(f) || seen.has(f.ref)) continue
    for (const [a, m] of [c.nets(f), [...c.nets(f)].reverse()]) {
      const rs = resAt(m).filter(r => r.to === a), cs = at(m).filter(isC); if (!cs.length || at(m).some(q => !isC(q) && !rs.some(r => r.f === q) && !/^TP$/.test(prefix(q))) || rs.some(r => !r.ohm || r.ohm < 0.2 || r.ohm > 1000)) continue
      const e = c.far(cs[0], m)[0]; if (cs.some(q => c.far(q, m)[0] !== e)) continue
      const node = [a, e].find(n => bridges.some(b => b.mid === n) || c.sw(n) || inner(n)), end = node === a ? e : a; if (!node || node === end) continue
      const br = bridges.find(b => b.mid === node); if (!(c.gnd(end) || end === br?.top || end === br?.bot || (c.v(end) ?? 0) > 0)) continue
      rs.forEach(r => seen.add(r.f.ref))
      const farad = cs.reduce((s, q) => s + (faradOf(q) ?? NaN), 0), u = br ? across(c, br) : c.sw(node) ? c.v(node) : inner(node)?.u, what = 'Verlust im Dämpfungsglied'
      if (!(farad > 0)) { open.push({ what, why: 'Kondensatorwert nicht lesbar', ref: cs[0].ref }); continue }
      if (!u) { open.push({ what, why: `Spannung der Endstufe an ${c.name(node)} nicht bekannt`, ref: f.ref }); continue }
      const row = at(node).filter(c.isIC).map(q => regRow(text(q))).find(q => q?.fsw) ?? STAGE_HZ.find(q => at(node).filter(c.isIC).some(i => q.re.test(text(i)))), hz = row?.fsw ?? F_LOW, g = rs.reduce((s, r) => s + 1 / r.ohm!, 0)
      // Je Umladung setzt der Widerstand ½·C·U² um, zweimal je Takt; parallele Widerstände teilen sich das nach ihrem Leitwert
      const worst = rs.map(r => ({ r, rated: resWatts(c, r.f), p: farad * u * u * hz / (r.ohm! * g) })).filter(z => z.rated).sort((x1, x2) => x2.p / x2.rated!.w - x1.p / x1.rated!.w)[0]
      if (!worst) { open.push({ what, why: 'Nennleistung des Widerstands nicht bekannt', ref: f.ref }); continue }
      const { r, rated, p } = worst, say = `${cs.map(q => q.ref).join(' ∥ ')} (${show(farad, 'F')}) lädt sich an ${c.name(node)} bei jedem Takt um ${show(u, 'V')} um. Der Widerstand setzt dabei C · U² · f um, bei ${hertz(hz)} ${show(p, 'W')} in ${r.f.ref}; erlaubt sind ${show(rated!.w, 'W')} (${rated!.from}).`
      if (p > rated!.w) add('warn', 'snubber-power', `${names(rs.map(q => q.f))}: ${show(p, 'W')} im Dämpfungsglied, erlaubt sind ${show(rated!.w, 'W')}`, `${say} ${row ? '' : `Die Schaltfrequenz ist nicht bekannt; schon bei der kleinsten üblichen von ${hertz(F_LOW)} reicht die Leistung nicht. `}Größere Bauform, mehrere Widerstände parallel oder einen kleineren Kondensator nehmen.`, `P = C · U² · f (Umladung über den Widerstand)${row ? `; Frequenz: ${row.src}` : '; Frequenz als Richtwert'}`, [...rs.map(q => q.f.ref), ...cs.map(q => q.ref)], r.f.at)
      else if (!row) open.push({ what, why: `Schaltfrequenz nicht bekannt, reicht bis etwa ${hertz(hz * rated!.w / p)}`, ref: r.f.ref })
    }
  }

  // ---------------------------------------------------------------- Bootstrap-Diode: sperrt die ganze Brückenspannung
  for (const d of c.parts) {
    if (!/^(D|CR)$/.test(prefix(d)) || isLedPart(d) || c.nets(d).length !== 2 || tvsLimits(d) || zenerVolts(d)) continue
    const e = diodeEnds(c, d); if (!e || c.gnd(e.a) || c.gnd(e.k)) continue
    const br = bridges.find(b => b.mid !== e.a && b.top !== e.k && [e.k, ...at(e.k).filter(q => isR(q) && (ohmOf(q) ?? 1e9) <= 100).flatMap(q => c.far(q, e.k))].some(k => k !== e.a && at(k).some(q => isC(q) && c.far(q, k)[0] === b.mid))); if (!br) continue
    const u = across(c, br), lim = diodeLimits(c, d), what = 'Sperrspannung der Bootstrap-Diode'
    if (!u) { open.push({ what, why: `Spannung der Endstufe an ${c.name(br.top)} nicht bekannt`, ref: d.ref }); continue }
    if (!lim?.vr) { open.push({ what, why: 'Sperrspannung des Typs nicht bekannt', ref: d.ref }); continue }
    if (u > lim.vr * 0.8) add(u > lim.vr ? 'error' : 'warn', 'boot-diode', `${d.ref} (${d.value}): ${show(u, 'V')} an der Bootstrap-Diode, erlaubt sind ${show(lim.vr, 'V')}`, `Schaltet ${br.refs[0]} ein, liegt ${c.name(e.k)} um die Brückenspannung über ${c.name(e.a)}: Zwischen ${c.name(br.top)} und ${c.name(br.bot)} sind das ${show(u, 'V')}. ${u > lim.vr ? 'Die Diode bricht durch und reißt den Treiber mit.' : 'Mit den Schaltspitzen bleibt keine Reserve.'} Eine schnelle Diode mit deutlich höherer Sperrspannung nehmen.`, `${lim.from}: VRRM; Sperrspannung der Bootstrap-Diode = Spannung der Endstufe (TI SLUA887, „Bootstrap Circuitry Selection“, allgemeine Kenntnis, Fundstelle nicht nachgelesen)`, [d.ref, ...br.refs], d.at)
  }

  // ---------------------------------------------------------------- Umladekondensator einer Ladungspumpe
  const DOUBLE = /(?<![A-Z0-9])(MAX|ST|SP|ICL|HIN|TRS|ADM)(202|20[5-9]|21[13]|220|232|233|24[0-9])(?!\d)/
  const PUMP = /^(CP[HLABNP12]|CP\d?[HLNP+-]|C\d?[+-]|C\d[AB+NP-]|CAP[+-]|CFLY[NP+-]?|CF[NP12])$/, TOP = /^(P?VM\d?|VDRAIN|P?VIN|V?IN|A?VCC|A?VDD|VS|VBB|VBAT)\d?$/
  // Zweistufige Pumpe der Treiber für ±10 V aus 5 V: Der zweite Kondensator und die Speicher sehen die doppelte Versorgung
  for (const f of c.parts) {
    if (!c.isIC(f) || !DOUBLE.test(text(f))) continue
    const vp = f.pads.find(p => p.net && /^(VCC|VDD)$/.test(role(f, p))), v = vp && c.v(vp.net), at2 = (re: RegExp) => f.pads.find(p => p.net && re.test(role(f, p)))?.net, vs = at2(/^(V\+|VS\+|VPOS)$/), vn = at2(/^(V-|VS-|VNEG)$/), a = at2(/^C2(\+|P|A)$/), b2 = at2(/^C2(-|N|B)$/)
    const own = (n?: number) => n ? at(n).filter(isC) : [], far = (q: Footprint, n: number) => c.far(q, n)[0] ?? 0, level = (n: number) => n === vs ? 2 * v! : n === vn ? -2 * v! : c.gnd(n) ? 0 : c.v(n)
    const l = [...own(a).filter(q => b2 && far(q, a!) === b2).map(q => ({ q, u: 2 * (v ?? 0) })), ...[vs, vn].flatMap(n => own(n).map(q => { const o = level(far(q, n!)); return { q, u: v && o !== undefined ? Math.abs(level(n!)! - o) : 0 } }))]
    for (const { q, u } of l) {
      const r = ratedVolts(q), what = 'Spannung am Kondensator der Ladungspumpe'; if (!v || !u) { if (!v) open.push({ what, why: `Versorgung von ${f.ref} nicht bekannt`, ref: q.ref }); continue }
      if (!r) { open.push({ what, why: 'Nennspannung fehlt', ref: q.ref }); continue }
      if (r.v < u * 0.999) add('warn', 'pump-cap', `${q.ref}: ${show(r.v, 'V')} Nennspannung an der Ladungspumpe von ${f.ref}, nötig sind mindestens ${show(u, 'V')}`, `${f.ref} (${f.value}) verdoppelt seine Versorgung von ${show(v, 'V')}: An ${c.nets(q).map(c.name).join(' und ')} liegen bis ${show(u, 'V')}. ${q.ref} ist für ${show(r.v, 'V')} gebaut (${r.from}). Einen Typ mit mindestens ${show(u * 1.5, 'V')} nehmen.`, `Verdoppler und Inverter dieser Treiber, Ausgänge ±2 · VCC ohne Last (TI MAX232, SLLS047): ${NOT_READ}`, [q.ref, f.ref], q.at)
    }
  }
  for (const f of c.parts) {
    if (!c.isIC(f)) continue
    const pins = f.pads.filter(p => p.net && isPin(p) && PUMP.test(role(f, p))); if (pins.length < 2) continue
    const cs = [...new Set(pins.flatMap(p => at(p.net).filter(q => isC(q) && pins.some(o => o.net !== p.net && c.far(q, p.net)[0] === o.net))))]; if (!cs.length) continue
    const vs = f.pads.filter(p => p.net && TOP.test(role(f, p))).map(p => ({ p, v: c.v(p.net) })), top = vs.filter(q => q.v !== undefined).sort((a, b) => b.v! - a.v!)[0], what = 'Spannung am Umladekondensator'
    for (const q of cs) {
      if (!top?.v) { open.push({ what, why: `Versorgung von ${f.ref} nicht bekannt`, ref: q.ref }); continue }
      const r = ratedVolts(q); if (!r) { open.push({ what, why: 'Nennspannung fehlt', ref: q.ref }); continue }
      if (r.v < top.v * 0.999) add(vs.some(z => z.v === undefined) ? 'warn' : 'error', 'pump-cap', `${q.ref}: ${show(r.v, 'V')} Nennspannung an der Ladungspumpe von ${f.ref}, nötig sind mindestens ${show(top.v, 'V')}`, `Zwischen ${c.nets(q).map(c.name).join(' und ')} lädt ${f.ref} (${f.value}) den Kondensator bei jedem Takt auf seine Versorgung ${c.name(top.p.net)} um, das sind ${show(top.v, 'V')}. ${q.ref} ist für ${show(r.v, 'V')} gebaut (${r.from}). Die Netznamen verraten das nicht. Einen Typ mit mindestens ${show(top.v * 1.5, 'V')} nehmen.`, 'Datenblätter mit Ladungspumpe verlangen dort einen Kondensator für die volle Versorgung (TI DRV8323, „External Components“: CPH–CPL 47 nF, VM-rated; allgemeine Kenntnis, Fundstelle nicht nachgelesen)', [q.ref, f.ref], q.at)
    }
  }

  // ---------------------------------------------------------------- Zwei treibende Ausgänge an einem Netz
  /** Ausgang, der immer treibt; nur Bausteine und Pinnamen, bei denen das feststeht */
  const pushes = (f: Footprint, p: Pad): string | undefined => {
    const t = text(f), r = role(f, p).toUpperCase(), logic = /(?<![A-Z0-9])(?:SN|CD|MC|NC7S?|M)?74[A-Z]{1,5}(?:[1-4]G)?(\d{2,6})/.exec(t), no = logic?.[1].replace(/^(16|32)2?(?=\d{3}$)/, '')
    // Breite Ausführungen tragen die Nummer hinten: 74LVC16244 und 74LVTH162244 sind 244er
    if (logic) return OPEN_LOGIC.has(no!) || TRI_LOGIC.has(no!) || !/^\d?N?[YQ]N?\d{0,2}[AB]?N?$/.test(r) ? undefined : 'Logikausgang'
    if (OPAMP.test(t)) return /^(\d|[A-D])?V?OUT_?(\d|[A-D])?$|^OUT/.test(r) ? 'Verstärkerausgang' : undefined
    const g = c.isIC(f) ? regulatorNets(c.board, f, c.gnd, c.roles(f)) : undefined
    return g?.out === p.net && /^V?O(UT)?\d?$/.test(r) ? 'Reglerausgang' : undefined
  }
  c.board.nets.forEach((_, n) => {
    if (!n || c.gnd(n)) return
    const l = c.on(n).flatMap(q => { const k = pushes(q.f, q.pad); return k ? [{ ...q, k }] : [] }), chips = [...new Set(l.map(q => q.f))]; if (l.length < 2) return
    if (chips.length < 2) {
      // Gatter eines Bausteins parallel sind erlaubt, wenn auch ihre Eingänge zusammenliegen; mehrere OUT-Beinchen eines Reglers sind ein Ausgang
      if (l[0].k === 'Reglerausgang' || new Set(l.map(q => role(q.f, q.pad))).size < 2) return
      const f = chips[0], ins = l.map(q => { const k = /\d|[A-D](?=\d?$)/.exec(role(f, q.pad))?.[0]; return k ? f.pads.filter(p => p.net && isPin(p) && p !== q.pad && role(f, p).includes(k) && !/OUT|Y|Q|V[CDSE]/.test(role(f, p))).map(p => p.net).sort().join() : '' })
      if (ins.some(s => !s) || new Set(ins).size < 2) return
    }
    const same = l.every(q => q.k === 'Reglerausgang') && new Set(chips.map(q => q.value)).size === 1
    add(same ? 'info' : 'error', 'output-conflict', `${c.name(n)}: ${l.map(q => `${q.f.ref} Pin ${q.pad.num}`).join(' und ')} treiben dieselbe Leitung`, `${l.map(q => `${q.f.ref} (${q.f.value}) ${role(q.f, q.pad)}: ${q.k}`).join('; ')}. ${same ? 'Gleiche Regler parallel teilen sich den Strom nicht von selbst; einer trägt fast alles.' : 'Sind die Ausgänge verschiedener Meinung, fließt der Kurzschlussstrom beider Bausteine.'} Ausgänge trennen, über Dioden oder Widerstände zusammenführen oder Typen mit offenem Kollektor nehmen.`, 'Pinnamen der Bausteine; ausgenommen sind offene Kollektoren und abschaltbare Ausgänge', chips.map(q => q.ref), l[0].pad.at)
  })

  // ---------------------------------------------------------------- Sicherung zwischen Netzanschluss und Netzteil
  const hot = mainsOf(c.board).hot, line = [...hot].filter(([, h]) => h.role !== 'N' && h.role !== 'prim').map(([n]) => n)
  const FED = /HLK|IRM-?\d|RAC\d|TMLM|TMPS|\bAC[-/ ]?DC\b/i, bridge = (f: Footprint) => /^(BR|GR)$/.test(prefix(f)) || /(?<![A-Z0-9])(DB10\d|MB\d[SFM]|KBP|GBU|W0\dM|DF\d{2})/i.test(f.value)
  for (const n of line) {
    // Hinter einer Sicherung darf wieder ein Anschluss sitzen, etwa der Kontakt eines Relais; überbrückt (beide Beine an einem Netz) zählt sie nicht
    if (at(n).some(q => /^(F|FU)$/.test(prefix(q)) && c.nets(q).length > 1)) continue
    const j = at(n).find(q => isConn(q) && !/^(K|RL|RLY)$/.test(prefix(q)) && !FED.test(text(q))); if (!j) continue
    const reach = [n]; for (const m of reach) for (const q of at(m)) if (/^(L|FB|NT|JP|LF|RT|NTC|TH|SW|S)$/.test(prefix(q)) && !isConn(q) || isR(q) && !/FUS|SICHERUNG/i.test(`${text(q)} ${q.lib}`) && (ohmOf(q) ?? 1e9) <= 100) for (const k of c.nets(q)) if (line.includes(k) && !reach.includes(k)) reach.push(k)
    const psu = reach.flatMap(at).find(q => q !== j && (FED.test(`${text(q)} ${q.lib}`) || bridge(q) || c.data(q)?.cls === 'psu')); if (!psu) continue
    add('warn', 'mains-fuse', `${j.ref}: keine Sicherung zwischen Netzanschluss und ${psu.ref}`, `${c.name(n)} führt von ${j.ref} ohne Sicherung zu ${psu.ref} (${psu.value}). Bei einem Kurzschluss im Netzteil begrenzt nur der Leitungsschutzschalter mit 16 A den Strom; Leiterbahn und Bauteile brennen vorher ab. In den Außenleiter gehört direkt hinter die Klemme eine Sicherung für 250 V. In Ordnung nur, wenn sie außerhalb der Platine sitzt.`, 'IEC 62368-1, Schutz gegen elektrisch verursachtes Feuer: Überstromschutz am Netzeingang (allgemeine Kenntnis, Fundstelle nicht nachgelesen)', [j.ref, psu.ref], j.at)
  }
}

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const STAGE_INFO: Record<string, [checked: string, limit: string]> = {
  'snubber-power': ['Verlustleistung im Widerstand des Dämpfungsglieds am Schaltknoten', 'Nennleistung bei der Umgebungstemperatur'],
  'boot-diode': ['Sperrspannung der Bootstrap-Diode gegen die Spannung der Endstufe', 'höchste Sperrspannung des Typs, empfohlen bis 80 %'],
  'pump-cap': ['Nennspannung des Umladekondensators einer Ladungspumpe', 'mindestens die Versorgung des Bausteins'],
  'output-conflict': ['Ausgänge, die immer treiben, an einem gemeinsamen Netz', 'höchstens einer je Netz'],
  'mains-fuse': ['Sicherung im Außenleiter vor dem Netzteil', 'vorhanden'],
  'rating-clash': ['Nennspannung im Wert gegen das bestellte Teil', 'bestelltes Teil mindestens wie im Wert']
}
