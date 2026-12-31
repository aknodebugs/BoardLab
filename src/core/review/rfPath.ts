// Bauteile im Weg zwischen Funkbaustein und Antenne bei der Arbeitsfrequenz: Eine Spule oder ein Kondensator in Reihe sperrt, wenn sein
// Blindwiderstand weit über 50 Ω liegt; ein Bauteil nach Masse schließt das Signal kurz, wenn er weit darunter liegt. Dazu die Breite der HF-Leitung.
import { isPin, type Board, type Footprint, type Vec2 } from '../model'
import { lineZ } from '../calc/impedance'
import { catalogNote } from '../parts/catalog'
import { bandOf, radioFrom, RADIOS } from '../parts/radios'
import { isRead, UNREAD } from '../parts/origin'
import { isCoaxJack } from '../parts/coax'
import { catalogHenry, clampFarad } from '../parts/stageParts'
import { partValue } from '../circuit/values'
import { faradOf } from '../parts/resolve'
import { lineGeometry } from '../stackup'
import { pointInPoly } from '../geom'
import { prefix } from './derating'
import { judged } from './outcome'
import { cap, de, tools, type ValueCtx } from './valueRules'

const Z0 = 50
/** Grenzen als Vielfaches von 50 Ω. In Tiefpässen bis fünfter Ordnung bleiben Reihenspulen unter dem 2,5-Fachen (Tabellenwerte normierter Filter, g ≤ 2,5);
 *  ein Querglied unter einem Viertel kostet allein mindestens 7 dB (20·log|1 + Z0/2Z|, beidseitig 50 Ω) */
const SERIES = 2.5, SHUNT = 0.25
/** Reflexion durch eine Leitung mit falschem Wellenwiderstand: ab hier Warnung (Rückflussdämpfung unter 14 dB) bzw. Hinweis (unter 20 dB), Richtwerte */
const REFLECT = 0.2, REFLECT_INFO = 0.1
const SWITCH = /PE4\d{3,4}|SKY13\d{3}|BGS1\d|AS1[678]\d-|RFSW|RTC66\d\d|UPG2\d{3}|MXD8\d{3}|HMC(190|349|544|849)|RF.?SWITCH|SPDT/, CONTROL = /^(V|V\d|VC\d?|VCTL\d?|VCTRL\d?|CTRL?.*|CTL\d?|C?EN\w*|V(DD|CC|BAT)\d?|SEL\w*|MODE|LS|N?SHDN?|GND.*)$/, COMMON = /^(RF_?C(OM(MON)?)?|COM|ANT(ENNA)?)$/
const ANTENNA = /(^|[^A-Z])ANT(ENNA|ENNE|\d|[^A-Z]|$)|ANTENNE|(?<![A-Z])SMA(?![A-Z])|U\.?FL|I-?PE?X|MMCX|MCX|BNC|HFL|COAX/i
const ohm = (x: number) => x >= 99.5 ? `${de(x, 0)} Ω` : `${de(x, x < 10 ? 1 : 0)} Ω`, mhz = (f: number) => f >= 1000 ? `${de(f / 1000, 2)} GHz` : `${de(f, 0)} MHz`

/** Anschlüsse, die nach HF klingen: Dort sitzt ein Funkbaustein, auch wenn sein Typ nicht hinterlegt ist */
const RF_PIN = /(^|_|\d)(RF|ANT|LNA)|^RF|RFO|RFI|PA_?BOOST/, SURE_ANTENNA = /(^|[^A-Z])ANT(ENNA|ENNE|\d|[^A-Z]|$)|ANTENNE|U\.?FL|I-?PE?X/i
/** Masse auf derselben Lage zählt bis zum Dreifachen des Lagenabstands mit; dahinter ändert sie den Wellenwiderstand um weniger als 1 % */
const BESIDE = 3
/** Abstand der Masse links und rechts der Bahnstücke (mm, Mittelwert der Lage), undefined = keine; 'innen' = die Fläche ist nicht freigestellt gefüllt */
function sideGaps(board: Board, cold: (n: number) => boolean, l: { a: Vec2; b: Vec2; w: number }[], layer: string, max: number): (number | undefined)[] | 'innen' {
  const loops = board.zones.filter(z => z.layer === layer && cold(z.net)).flatMap(z => [...z.polys, ...(z.holes ?? []).flat()]), got: [number[], number[]] = [[], []]; let n = 0, inside = 0
  for (const t of l) {
    const len = Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y); if (len < 0.05) continue; const u = { x: (t.b.x - t.a.x) / len, y: (t.b.y - t.a.y) / len }, steps = Math.max(1, Math.round(len / 0.5))
    for (let i = 0; i < steps; i++) {
      const p = { x: t.a.x + u.x * len * (i + 0.5) / steps, y: t.a.y + u.y * len * (i + 0.5) / steps }; n++; if (loops.reduce((q, o) => q !== pointInPoly(p.x, p.y, o), false)) { inside++; continue }
      for (const s of [0, 1]) {
        const d = s ? { x: -u.y, y: u.x } : { x: u.y, y: -u.x }; let best = Infinity
        for (const o of loops) for (let k = 0; k < o.length; k++) { const a = o[k], b = o[(k + 1) % o.length], ex = b.x - a.x, ey = b.y - a.y, det = d.x * -ey + ex * d.y; if (Math.abs(det) < 1e-12) continue; const rx = a.x - p.x, ry = a.y - p.y, h = (rx * -ey + ex * ry) / det, m = (d.x * ry - d.y * rx) / det; if (h > 0 && m >= 0 && m <= 1 && h < best) best = h }
        if (best - t.w / 2 < max) got[s].push(Math.max(best - t.w / 2, 0.01))
      }
    }
  }
  if (inside > n / 2) return 'innen'
  return got.map(q => q.length > 0.6 * n ? q.sort((a, b) => a - b)[q.length >> 1] : undefined)
}

interface Link { a: number; b: number; parts: Footprint[] }
const what = 'HF-Weg zur Antenne'
export const rfPath = judged(what, () => [], x => {
  const { limits: c, add, open, isEsd } = x, fine = new Set<string>(), board = c.board, { text, role, isC, isR, isConn, at, resAt, rail } = tools(c)
  const own = c.parts.flatMap(f => { const row = c.isIC(f) || c.pk(f).kind === 'module' ? RADIOS.find(r => r.re.test(`${text(f)} ${f.props.Description ?? ''}`.toUpperCase())) : undefined; return row ? [{ f, row }] : [] })
  const antenna = (f: Footprint) => /^(ANT|AE|AN)$/.test(prefix(f)) || isCoaxJack(f) || isConn(f) && ANTENNA.test(`${f.value} ${f.lib} ${f.ref}`) || !c.isIC(f) && c.pk(f).kind !== 'module' && /ANTENN|CHIP.?ANT/i.test(`${f.value} ${f.lib}`), ants = c.parts.filter(antenna)
  const isL = (f: Footprint) => /^(L|FB)$/.test(prefix(f)) && c.nets(f).length === 2, henry = (f: Footprint) => partValue(f, 'H').value?.v ?? catalogHenry(f), cold = (n: number) => c.gnd(n) || rail(n) !== undefined
  const texts = [board.name, ...board.nets, ...c.parts.filter(f => /^(U|J|ANT|AE|FL|H)$/.test(prefix(f))).map(f => `${f.value} ${f.lib}`), ...own.map(o => o.f.props.Description ?? ''), ...(board.design?.wish ? [board.design.wish] : [])].filter((t): t is string => !!t)
  const told = new Set<string>()

  // Antenne an einem Baustein, dessen Funkanschluss niemand kennt: nicht geprüft statt still
  if (own.length < c.parts.length) for (const a of ants) {
    const nets = c.nets(a).filter(n => !c.gnd(n)), sure = /^(ANT|AE|AN)$/.test(prefix(a)) || SURE_ANTENNA.test(`${a.value} ${a.lib}`); let met = false
    for (const n of nets) for (const { f: g, pad } of c.on(n)) {
      if (g === a || antenna(g) || isEsd(g)) continue
      if (own.some(o => o.f === g)) { met = true; continue }
      if (isR(g) || isC(g) || isL(g) || /^(FL|BAL|T)$/.test(prefix(g)) || SWITCH.test(text(g))) { for (const m of c.far(g, n)) if (!cold(m) && !nets.includes(m) && nets.length < 24) nets.push(m) } else if ((c.isIC(g) || c.pk(g).kind === 'module') && (sure || RF_PIN.test(role(g, pad))) && !met) { met = true; open.push({ what, why: `${g.value} an ${a.ref} nicht hinterlegt: Arbeitsfrequenz und Funkanschluss unbekannt, Bauteilwerte und Leitung sind nicht gerechnet`, ref: g.ref }) }
    }
  }
  for (const { f, row } of own) {
    const live = (re?: RegExp) => re ? [...new Set(f.pads.filter(p => p.net && isPin(p) && re.test(role(f, p)) && at(p.net).some(g => g !== f)).map(p => p.net))] : [], ends = [...live(row.tx), ...(row.rx50 ? live(row.rx) : [])]; 
    const before = open.length, from50 = radioFrom(`${text(f)} ${f.props.Description ?? ''}`.toUpperCase()), src = `Blindwiderstand 2πfL bzw. 1/(2πfC) gegen 50 Ω; ${from50}`
    if (!ends.length) { if (live(row.rx).length || f.pads.some(p => p.net && isPin(p) && !c.gnd(p.net) && RF_PIN.test(role(f, p)) && !/EN|SW|CTRL|VDD|VR_/.test(role(f, p)) && at(p.net).some(g => g !== f))) open.push({ what, why: `Sendeanschluss von ${f.value} nicht erkannt (Pinnamen)`, ref: f.ref }); continue }
    if (!ants.length) { open.push({ what, why: `keine Antenne und kein HF-Stecker an ${f.value} erkannt`, ref: f.ref }); continue }
    if (row.rx && !row.rx50 && live(row.rx).length) open.push({ what, why: 'Anpassung am Empfangseingang: Der Eingang hat keine 50 Ω, die Werte gehören gegen die Referenzschaltung gehalten', ref: f.ref })
    // Netze und Verbindungen, die das Signal führen können: Zweipole in Reihe, Umschalter, Filter
    const links: Link[] = [], nets = [...ends], go = (n: number) => { if (!cold(n) && !nets.includes(n)) nets.push(n) }, blind = new Set<Footprint>()
    const join = (a: number, b: number, g: Footprint) => { if (a === b || cold(b)) return; const l = links.find(k => k.a === Math.min(a, b) && k.b === Math.max(a, b)); if (l) { if (!l.parts.includes(g)) l.parts.push(g) } else links.push({ a: Math.min(a, b), b: Math.max(a, b), parts: [g] }); go(b) }
    for (const n of nets) for (const g of at(n)) {
      if (g === f || antenna(g)) continue
      if (isR(g) || isC(g) || isL(g)) { join(n, c.far(g, n)[0], g); continue }
      if (isEsd(g) || /^(D|TP|TVS)$/.test(prefix(g)) || own.some(o => o.f === g)) continue
      if (SWITCH.test(text(g))) { const rf = g.pads.filter(q => q.net && role(g, q) && !CONTROL.test(role(g, q))), com = rf.find(q => COMMON.test(role(g, q)))?.net; if (com && rf.some(q => q.net === n)) for (const m of n === com ? rf.map(q => q.net) : [com]) join(n, m, g); else blind.add(g); continue }
      if (c.nets(g).length <= 6) { for (const m of c.far(g, n)) if (/^(FL|T|BAL|U)$/.test(prefix(g))) join(n, m, g); blind.add(g) }
    }
    const out = new Set(ants.flatMap(a => c.nets(a)).filter(n => !c.gnd(n) && nets.includes(n))); if (!out.size) { open.push({ what, why: blind.size ? `Weg von ${f.value} hinter ${[...blind].slice(0, 2).map(g => g.ref).join(', ')} nicht verfolgt` : `Weg von ${f.value} zur Antenne nicht gefunden`, ref: f.ref }); continue }
    /** erreichbar von start, ohne die Verbindung skip */
    const from = (start: Iterable<number>, skip?: Link) => { const s = new Set(start); for (const n of s) for (const l of links) if (l !== skip) { if (l.a === n) s.add(l.b); if (l.b === n) s.add(l.a) } return s }
    // Im Weg liegt, wer allein zwischen Funkbaustein und Antenne sitzt: Ohne ihn ist die Verbindung unterbrochen
    const inline = links.filter(l => { const s = from(ends, l); return ![...out].some(n => s.has(n)) || row.tx && ends.length > 1 && live(row.tx).every(n => { const q = from([n], l); return ![...out].some(m => q.has(m)) }) })
    const near = new Set([...ends, ...out, ...inline.flatMap(l => [l.a, l.b])]), bands = bandOf(row, texts), w = (m: number) => 2 * Math.PI * m * 1e6, at2 = (g: Footprint[]): Vec2 => g[0].at
    /** Leitwert (S, positiv = kapazitiv) paralleler Zweipole; undefined, wenn ein Wert fehlt; ein Widerstand entscheidet nichts */
    const suscept = (l: Footprint[], m: number): number | undefined => { let s = 0; for (const g of l) { const v = isC(g) ? faradOf(g) : isL(g) ? henry(g) : clampFarad(g)?.farad; if (v === undefined) return undefined; s += isL(g) ? -1 / (w(m) * v) : w(m) * v } return s }
    const value = (g: Footprint) => { const l = henry(g), k = isC(g) ? faradOf(g) : clampFarad(g)?.farad; return isL(g) ? l !== undefined ? `${de(l * 1e9, 1)} nH` : g.value : k !== undefined ? cap(k) : g.value }
    // Mehrere Bänder möglich und nur in einem davon schlecht: Die Platine muss sagen, welches gemeint ist
    const gray = (g: Footprint[], r: { m: number; x: number }[]) => `${g.map(q => q.ref).join(' ∥ ')} (${g.map(value).join(' ∥ ')}) passt nicht in jedem Band: ${r.map(q => `${mhz(q.m)} ${ohm(q.x)}`).join(', ')}. Band angeben, z. B. „868 MHz“ im Wert der Antenne`
    for (const l of inline) {
      const g = l.parts.filter(q => isC(q) || isL(q)); if (!g.length || g.length !== l.parts.length) continue
      const xs = bands.map(m => ({ m, b: suscept(g, m) })); if (xs.some(q => q.b === undefined)) { open.push({ what, why: 'Bauteilwert nicht lesbar', ref: g[0].ref }); continue }
      const r = xs.map(q => ({ m: q.m, x: q.b ? Math.abs(1 / q.b) : Infinity })), key = g.map(q => q.ref).join(); if (told.has(key)) continue
      if (r.some(q => q.x <= SERIES * Z0)) { if (r.some(q => q.x > SERIES * Z0)) open.push({ what, why: gray(g, r), ref: g[0].ref }); else g.forEach(q => fine.add(q.ref)); continue }
      told.add(key); const loss = (z: number) => 10 * Math.log10(1 + (z / (2 * Z0)) ** 2)
      add('warn', 'rf-value', `${g.map(q => q.ref).join(' ∥ ')}: ${g.map(value).join(' ∥ ')} in Reihe im HF-Weg, bei ${r.map(q => mhz(q.m)).join(', ')} ${r.length > 1 ? 'mindestens ' : ''}${ohm(Math.min(...r.map(q => q.x)))}`, `Zwischen ${f.ref} (${f.value}) und der Antenne liegt ${g.map(q => q.ref).join(' ∥ ')} in Reihe (${c.name(l.a)} nach ${c.name(l.b)}). ${r.map(q => `Bei ${mhz(q.m)} sind das ${ohm(q.x)} im 50-Ω-Weg, für sich allein rund ${de(loss(q.x), 0)} dB Verlust`).join('. ')}. In üblichen Filtern bleibt ein Reihenglied unter ${ohm(SERIES * Z0)}. Wert gegen die Referenzschaltung prüfen; oft ist nur eine Stelle in der Teilenummer falsch.`, src, [...g.map(q => q.ref), f.ref], at2(g))
    }
    for (const n of near) {
      const g = at(n).filter(q => q !== f && c.nets(q).length === 2 && cold(c.far(q, n)[0]) && (isC(q) || isL(q) || isEsd(q) || /^(D|TVS)$/.test(prefix(q)))); if (!g.length) continue
      const dark = g.filter(q => !isC(q) && !isL(q) && !clampFarad(q)); for (const q of dark) open.push({ what, why: `Kapazität des Schutzbauteils ${catalogNote(q) ? 'steht nicht im Katalogtext' : 'nicht bekannt'}`, ref: q.ref })
      const known = g.filter(q => !dark.includes(q)), key = known.map(q => q.ref).join(); if (!known.length || told.has(key)) continue
      const r = bands.map(m => ({ m, b: suscept(known, m) })); if (r.some(q => q.b === undefined)) { open.push({ what, why: 'Bauteilwert nicht lesbar', ref: known[0].ref }); continue }
      const zs = r.map(q => ({ m: q.m, x: q.b ? Math.abs(1 / q.b!) : Infinity })); if (zs.some(q => q.x >= SHUNT * Z0)) { if (zs.some(q => q.x < SHUNT * Z0)) open.push({ what, why: gray(known, zs), ref: known[0].ref }); else known.forEach(q => fine.add(q.ref)); continue }
      told.add(key); const main = known.reduce((a, q) => { const v = (p: Footprint) => Math.abs(suscept([p], bands[0]) ?? 0); return v(q) > v(a) ? q : a }), loss = (z: number) => 10 * Math.log10(1 + (Z0 / (2 * z)) ** 2), clamp = !isC(main) && !isL(main)
      add('warn', 'rf-value', `${main.ref} (${main.value}): ${value(main)} nach Masse an ${c.name(n)}, bei ${zs.map(q => mhz(q.m)).join(', ')} ${zs.length > 1 ? 'höchstens ' : ''}${ohm(Math.max(...zs.map(q => q.x)))}`, `${known.length > 1 ? `${known.map(q => q.ref).join(' ∥ ')} liegen` : `${main.ref} liegt`} quer im Weg zwischen ${f.ref} (${f.value}) und der Antenne. ${zs.map(q => `Bei ${mhz(q.m)} sind das ${ohm(q.x)} nach Masse, für sich allein rund ${de(loss(q.x), 0)} dB Verlust`).join('. ')}. ${clamp ? 'Schutzdioden für HF-Leitungen haben unter 0,5 pF; dieser Typ ist für langsame Leitungen gedacht.' : 'Wert gegen die Referenzschaltung prüfen.'}`, [src, clamp ? clampFarad(main)!.src : ''].filter(Boolean).join('; '), [main.ref, ...known.filter(q => q !== main).map(q => q.ref), f.ref], main.at)
    }
    // ---------------------------------------------------------------- Breite der Leitung gegen 50 Ω, gewichtet mit ihrer Länge in Wellenlängen. Masse daneben auf derselben Lage zählt mit
    const lines = new Map<string, { net: number; layer: string; w: number; len: number; at: Vec2; l: Board['tracks'] }>(), top = Math.max(...bands)
    for (const t of board.tracks) if (near.has(t.net) && t.layer.endsWith('.Cu')) { const k = `${t.net}|${t.layer}|${t.w.toFixed(3)}`, l = Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y), e = lines.get(k); if (e) { e.len += l; e.l.push(t) } else lines.set(k, { net: t.net, layer: t.layer, w: t.w, len: l, at: { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 }, l: [t] }) }
    for (const n of near) {
      const rows = [...lines.values()].filter(q => q.net === n).map(q => {
        const k = lineGeometry(board, q.layer) as { h?: number; h1?: number; h2?: number }, h = k.h ?? Math.min(k.h1 ?? Infinity, k.h2 ?? Infinity), turn = (z: number, eeff: number) => Math.abs(Math.sin(Math.min(2 * Math.PI * top * 1e6 * Math.sqrt(eeff) / 3e11 * q.len, Math.PI / 2)) * (z / Z0 - Z0 / z) / 2)
        const solve = (coplanar?: number) => { const z = lineZ({ ...k, ...(coplanar ? { coplanar } : {}) } as never, q.w); return { z: z.z, r: turn(z.z, z.eeff) } }, bare = solve(); if (!(bare.z > 0) || !Number.isFinite(bare.z)) return undefined
        // Kurze Stücke wirft auch die schlechteste Breite nicht aus der Bahn: Dafür genügt die Rechnung ohne Masse daneben
        const gaps = Number.isFinite(h) && turn(bare.z, 4) >= REFLECT_INFO / 2 || q.len > 5 ? sideGaps(board, cold, q.l, q.layer, BESIDE * h) : [undefined, undefined]
        const g = gaps === 'innen' ? [] : gaps.filter((v): v is number => v !== undefined).sort((p, o) => p - o), even = g.length === 2 && g[1] < 1.3 * g[0]
        const zs = gaps === 'innen' ? undefined : !g.length ? [bare] : even ? [solve((g[0] + g[1]) / 2)] : [solve(g[0]), g.length === 2 ? solve(g[1]) : bare]
        if (!zs) return { ...q, lo: bare.z, hi: bare.z, rmin: 0, rmax: 1, g, why: 'die Massefläche daneben ist nicht gefüllt, ihr Abstand steht nicht fest' }
        const lo = Math.min(...zs.map(v => v.z)), hi = Math.max(...zs.map(v => v.z)); return { ...q, lo, hi, rmin: lo < Z0 && hi > Z0 ? 0 : Math.min(...zs.map(v => v.r)), rmax: Math.max(...zs.map(v => v.r)), g, why: `Masse liegt auf beiden Seiten verschieden weit weg, gerechnet ${ohm(lo)} bis ${ohm(hi)}` }
      }).filter((q): q is NonNullable<typeof q> => !!q), bad = [...rows].sort((a, b) => b.rmin - a.rmin)[0]; if (!bad || told.has(`w${n}`)) continue
      const vague = rows.find(q => q.rmin < REFLECT_INFO && q.rmax >= REFLECT); if (bad.rmin < REFLECT_INFO) { if (vague) open.push({ what, why: `Wellenwiderstand von ${c.name(n)} nicht bestimmt: ${vague.why}`, ref: f.ref }); continue }
      const z = Math.abs(Math.log(bad.lo / Z0)) < Math.abs(Math.log(bad.hi / Z0)) ? bad.lo : bad.hi
      told.add(`w${n}`); add(bad.rmin >= REFLECT ? 'warn' : 'info', 'rf-width', `${c.name(n)}: HF-Leitung ${de(bad.w, 2)} mm breit, das sind etwa ${ohm(z)} statt 50 Ω`, `${de(bad.len, 1)} mm auf ${bad.layer} zwischen ${f.ref} (${f.value}) und der Antenne. Mit dem Lagenaufbau der Platine ergibt die Breite ${ohm(z)}; bei ${mhz(top)} wirft das Stück ${de(100 * bad.rmin, 0)} % der Welle zurück. ${bad.g.length ? `Die Massefläche daneben (Abstand ${bad.g.map(v => `${de(v, 2)} mm`).join(' und ')}) ist eingerechnet.` : 'Auf derselben Lage liegt keine Masse nahe genug, um den Wert zu senken.'} Breite${bad.g.length ? ' und Abstand' : ''} für 50 Ω mit calc_impedance bestimmen.`, `${bad.g.length ? 'Leitung mit Masse daneben und darunter' : 'Mikrostreifen'}, Feldrechnung im Querschnitt, Lagenaufbau der Platine; ${from50}`, [f.ref], bad.at)
    }
    // Ohne Beleg für Frequenz und Pinnamen darf die Rechnung warnen, aber nichts für gut erklären
    if (!isRead(from50)) open.push({ what, why: `gerechnet; Arbeitsfrequenz und Pinnamen von ${f.value} sind aber ${UNREAD}`, ref: f.ref })
    if (open.length === before) fine.add(f.ref); else if (!isRead(from50)) for (const l of inline) for (const g of l.parts) fine.delete(g.ref)
  }
  return fine
})

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const RF_INFO: Record<string, [checked: string, limit: string]> = {
  'rf-value': ['Blindwiderstand der Bauteile zwischen Funkbaustein und Antenne bei der Arbeitsfrequenz', 'in Reihe höchstens 125 Ω, nach Masse mindestens 12,5 Ω (Richtwerte für 50 Ω)'],
  'rf-width': ['Wellenwiderstand der HF-Leitung aus Breite, Lagenaufbau und Masse daneben, mit der Länge gewichtet', 'höchstens 20 % Reflexion, Hinweis ab 10 % (Richtwert)']
}
