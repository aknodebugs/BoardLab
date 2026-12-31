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
import { faradOf, ohmOf } from '../parts/resolve'
import { lineGeometry } from '../stackup'
import { pointInPoly } from '../geom'
import { prefix } from './derating'
import { judged, type Need } from './outcome'
import { chipLike, radios, RF_CONTROL, RF_NAME, rfLive, RF_SWITCH } from './subjects'
import { cap, de, tools, type ValueCtx } from './valueRules'

const Z0 = 50
/** Grenzen als Vielfaches von 50 Ω. In Tiefpässen bis fünfter Ordnung bleiben Reihenspulen unter dem 2,5-Fachen (Tabellenwerte normierter Filter, g ≤ 2,5);
 *  ein Querglied unter einem Viertel kostet allein mindestens 7 dB (20·log|1 + Z0/2Z|, beidseitig 50 Ω) */
const SERIES = 2.5, SHUNT = 0.25
/** Reflexion durch eine Leitung mit falschem Wellenwiderstand: ab hier Warnung (Rückflussdämpfung unter 14 dB) bzw. Hinweis (unter 20 dB), Richtwerte */
const REFLECT = 0.2, REFLECT_INFO = 0.1
const CONTROL = /^(V|V\d|VC\d?|VCTL\d?|VCTRL\d?|CTRL?.*|CTL\d?|C?EN\w*|V(DD|CC|BAT)\d?|SEL\w*|MODE|LS|N?SHDN?|GND.*)$/, COMMON = /^(RF_?C(OM(MON)?)?|COM|ANT(ENNA)?)$/
const ANTENNA = /(^|[^A-Z])ANT(ENNA|ENNE|\d|[^A-Z]|$)|ANTENNE|(?<![A-Z])SMA(?![A-Z])|U\.?FL|I-?PE?X|MMCX|MCX|BNC|HFL|COAX/i
const ohm = (x: number) => x >= 99.5 ? `${de(x, 0)} Ω` : `${de(x, x < 10 ? 1 : 0)} Ω`, mhz = (f: number) => f >= 1000 ? `${de(f / 1000, 2)} GHz` : `${de(f, 0)} MHz`

const SURE_ANTENNA = /(^|[^A-Z])ANT(ENNA|ENNE|\d|[^A-Z]|$)|ANTENNE|U\.?FL|I-?PE?X/i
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

/** Anteil der Leitung, unter dem auf der nächsten Lage Masse liegt. Nur dann stimmt der Wellenwiderstand aus Breite und Lagenaufbau */
function backed(board: Board, cold: (n: number) => boolean, l: { a: Vec2; b: Vec2; w: number }[], layer: string): number {
  const i = board.copperLayers.indexOf(layer), next = [i - 1, i + 1].flatMap(j => board.copperLayers[j] ?? []).map(q => board.zones.filter(z => z.layer === q && cold(z.net)).flatMap(z => [...z.polys, ...(z.holes ?? []).flat()])), inside = (o: Vec2[][], p: Vec2) => o.reduce((q, r) => q !== pointInPoly(p.x, p.y, r), false); let n = 0, ok = 0
  for (const t of l) { const len = Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y), k = Math.max(1, Math.ceil(len / 0.5)), u = len ? { x: (t.b.y - t.a.y) / len, y: (t.a.x - t.b.x) / len } : { x: 0, y: 0 }
    for (let m = 0; m <= k; m++) { const p = { x: t.a.x + (t.b.x - t.a.x) * m / k, y: t.a.y + (t.b.y - t.a.y) * m / k }; n++; if (next.some(o => [-0.5, 0, 0.5].every(e => inside(o, { x: p.x + u.x * e * t.w, y: p.y + u.y * e * t.w })))) ok++ } }
  return n ? ok / n : 0
}
/** So viel der Leitung muss Masse unter sich haben (Rest: Anschluss und Durchkontaktierung) */
const BACKED = 0.9
/** Widerstände in Reihe bis hierher sind Brücken (Ω) */
const BRIDGE = 5

interface Link { a: number; b: number; parts: Footprint[] }
const what = 'HF-Weg zur Antenne', WIDTH = 'Wellenwiderstand der HF-Leitung'
export const rfPath = judged([{ what, rules: ['rf-value'], of: radios }, { what: WIDTH, rules: ['rf-width'], of: () => [] }], x => {
  const { limits: c, add, open, isEsd, prove } = x, board = c.board, { text, role, isC, isR, isConn, at, resAt, rail, names } = tools(c)
  const own = c.parts.flatMap(f => { const row = chipLike(c, f) ? RADIOS.find(r => r.re.test(`${text(f)} ${f.props.Description ?? ''}`.toUpperCase())) : undefined; return row ? [{ f, row }] : [] })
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
      if (isR(g) || isC(g) || isL(g) || /^(FL|BAL|T)$/.test(prefix(g)) || RF_SWITCH.test(text(g))) { for (const m of c.far(g, n)) if (!cold(m) && !nets.includes(m) && nets.length < 24) nets.push(m) } else if (chipLike(c, g) && (sure || RF_NAME.test(role(g, pad))) && !met) { met = true; open.push({ what, why: `${g.value} an ${a.ref} nicht hinterlegt: Arbeitsfrequenz und Funkanschluss unbekannt, Bauteilwerte und Leitung sind nicht gerechnet`, ref: g.ref }) }
    }
  }
  for (const { f, row } of own) {
    const live = (re?: RegExp) => re ? [...new Set(f.pads.filter(p => p.net && isPin(p) && re.test(role(f, p)) && rfLive(c, f, p.net)).map(p => p.net))] : [], ends = [...live(row.tx), ...(row.rx50 ? live(row.rx) : [])]; 
    const gaps: string[] = [], thin: string[] = [], from50 = radioFrom(`${text(f)} ${f.props.Description ?? ''}`.toUpperCase()), src = `Blindwiderstand 2πfL bzw. 1/(2πfC) gegen 50 Ω; ${from50}`
    if (!ends.length) { if (live(row.rx).length || f.pads.some(p => p.net && isPin(p) && !c.gnd(p.net) && RF_NAME.test(role(f, p)) && !RF_CONTROL.test(role(f, p)) && rfLive(c, f, p.net))) open.push({ what, why: `Sendeanschluss von ${f.value} nicht erkannt (Pinnamen)`, ref: f.ref }); continue }
    if (!ants.length) { open.push({ what, why: `keine Antenne und kein HF-Stecker an ${f.value} erkannt`, ref: f.ref }); continue }
    if (row.rx && !row.rx50 && live(row.rx).length) open.push({ what, why: 'Anpassung am Empfangseingang: Der Eingang hat keine 50 Ω, die Werte gehören gegen die Referenzschaltung gehalten', ref: f.ref })
    // Netze und Verbindungen, die das Signal führen können: Zweipole in Reihe, Umschalter, Filter
    const links: Link[] = [], nets = [...ends], go = (n: number) => { if (!cold(n) && !nets.includes(n)) nets.push(n) }, blind = new Set<Footprint>()
    const join = (a: number, b: number, g: Footprint) => { if (a === b || cold(b)) return; const l = links.find(k => k.a === Math.min(a, b) && k.b === Math.max(a, b)); if (l) { if (!l.parts.includes(g)) l.parts.push(g) } else links.push({ a: Math.min(a, b), b: Math.max(a, b), parts: [g] }); go(b) }
    for (const n of nets) for (const g of at(n)) {
      if (g === f || antenna(g)) continue
      if (isR(g) || isC(g) || isL(g)) { join(n, c.far(g, n)[0], g); continue }
      if (isEsd(g) || /^(D|TP|TVS)$/.test(prefix(g)) || own.some(o => o.f === g)) continue
      if (RF_SWITCH.test(text(g))) { const rf = g.pads.filter(q => q.net && role(g, q) && !CONTROL.test(role(g, q))), com = rf.find(q => COMMON.test(role(g, q)))?.net; if (com && rf.some(q => q.net === n)) for (const m of n === com ? rf.map(q => q.net) : [com]) join(n, m, g); else blind.add(g); continue }
      if (c.nets(g).length <= 6) { for (const m of c.far(g, n)) if (/^(FL|T|BAL|U)$/.test(prefix(g))) join(n, m, g); blind.add(g) }
    }
    const out = new Set(ants.flatMap(a => c.nets(a)).filter(n => !c.gnd(n) && nets.includes(n))); if (!out.size) {
      // Führt der Weg nur über ein Teil, das nicht bestückt wird?
      const bare = board.footprints.filter(g => g.dnp && /^(R|C|L|FB)$/.test(prefix(g))).flatMap(g => { const m = [...new Set(g.pads.filter(q => isPin(q) && q.net).map(q => q.net))]; return m.length === 2 && !m.some(cold) ? [{ g, m }] : [] }), got = new Set(nets), used: Footprint[] = []
      for (let more = true; more;) { more = false; for (const e of bare) { const [a, b] = e.m; if (got.has(a) === got.has(b)) continue; const seed = got.has(a) ? b : a; used.push(e.g); more = true; const add2 = [seed]; for (const n of add2) if (!got.has(n)) { got.add(n); for (const q of at(n)) if ((isR(q) || isC(q) || isL(q)) && c.nets(q).length === 2) add2.push(...c.far(q, n).filter(k => !cold(k))) } } }
      if (used.length && ants.some(a => c.nets(a).some(n => got.has(n)))) { add('warn', 'rf-value', `${names(used)}: nicht bestückt, der HF-Weg von ${f.ref} zur Antenne ist unterbrochen`, `${f.ref} (${f.value}) erreicht die Antenne nur über ${names(used)}. Als „nicht bestückt" eingetragen bleibt dort eine Lücke: Es kommt kein Signal an, und der Sender arbeitet ohne Last. Bestücken, oder die Antenne auf dem Weg anschließen, der bestückt wird.`, 'Netzliste und Bestückung', [...used.map(q => q.ref), f.ref], used[0].at); continue }
      open.push({ what, why: blind.size ? `Weg von ${f.value} hinter ${[...blind].slice(0, 2).map(g => g.ref).join(', ')} nicht verfolgt` : `Weg von ${f.value} zur Antenne nicht gefunden`, ref: f.ref }); continue }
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
    // Mehrere Reihenglieder ohne etwas dazwischen zählen zusammen: Spulen addieren sich, Spule und Kondensator heben sich auf
    const single = inline.filter(l => l.parts.every(q => isC(q) || isL(q))), chains: { links: Link[]; parts: Footprint[]; xs: { m: number; x: number }[] }[] = []
    const plain = (n: number) => !ends.includes(n) && !out.has(n) && at(n).every(q => /^(TP|H|MH)$/.test(prefix(q)) || single.some(l => l.parts.includes(q))) && single.filter(l => l.a === n || l.b === n).length === 2
    for (const l of single) {
      if (chains.some(q => q.links.includes(l))) continue; const run = [l], ns = [l.a, l.b]; for (const n of ns) if (plain(n)) for (const m of single) if (!run.includes(m) && (m.a === n || m.b === n)) { run.push(m); ns.push(m.a === n ? m.b : m.a) }
      const xs = bands.map(m => ({ m, x: run.reduce((s, q) => { const b = suscept(q.parts, m); return s + (b ? -1 / b : NaN) }, 0) })); if (run.length > 1 && !xs.some(q => Number.isNaN(q.x))) chains.push({ links: run, parts: run.flatMap(q => q.parts), xs })
    }
    for (const l of inline) {
      if (chains.some(q => q.links.includes(l) && q.xs.every(v => Math.abs(v.x) <= SERIES * Z0))) continue
      const g = l.parts.filter(q => isC(q) || isL(q)); if (l.parts.every(q => RF_SWITCH.test(text(q))) || l.parts.some(q => isR(q) && (ohmOf(q) ?? 1e9) <= BRIDGE)) continue
      if (!g.length || g.length !== l.parts.length) { gaps.push(`${l.parts.filter(q => !g.includes(q)).map(q => `${q.ref} (${q.value})`).join(', ')} in Reihe im HF-Weg nicht gerechnet`); continue }
      const xs = bands.map(m => ({ m, b: suscept(g, m) })); if (xs.some(q => q.b === undefined)) { gaps.push(`Wert von ${g.map(q => q.ref).join(', ')} nicht lesbar`); continue }
      const r = xs.map(q => ({ m: q.m, x: q.b ? Math.abs(1 / q.b) : Infinity })), key = g.map(q => q.ref).join(); if (told.has(key)) continue
      if (r.some(q => q.x <= SERIES * Z0)) { if (r.some(q => q.x > SERIES * Z0)) gaps.push(gray(g, r)); continue }
      told.add(key); const loss = (z: number) => 10 * Math.log10(1 + (z / (2 * Z0)) ** 2)
      add('warn', 'rf-value', `${g.map(q => q.ref).join(' ∥ ')}: ${g.map(value).join(' ∥ ')} in Reihe im HF-Weg, bei ${r.map(q => mhz(q.m)).join(', ')} ${r.length > 1 ? 'mindestens ' : ''}${ohm(Math.min(...r.map(q => q.x)))}`, `Zwischen ${f.ref} (${f.value}) und der Antenne liegt ${g.map(q => q.ref).join(' ∥ ')} in Reihe (${c.name(l.a)} nach ${c.name(l.b)}). ${r.map(q => `Bei ${mhz(q.m)} sind das ${ohm(q.x)} im 50-Ω-Weg, für sich allein rund ${de(loss(q.x), 0)} dB Verlust`).join('. ')}. In üblichen Filtern bleibt ein Reihenglied unter ${ohm(SERIES * Z0)}. Wert gegen die Referenzschaltung prüfen; oft ist nur eine Stelle in der Teilenummer falsch.`, src, [...g.map(q => q.ref), f.ref], at2(g))
    }
    for (const { parts, xs } of chains) {
      if (parts.some(q => told.has(q.ref))) continue
      const r = xs.map(q => ({ m: q.m, x: Math.abs(q.x) })); if (r.some(q => q.x <= SERIES * Z0)) { if (r.some(q => q.x > SERIES * Z0)) gaps.push(gray(parts, r).replaceAll(' ∥ ', ' + ')); continue }
      parts.forEach(q => told.add(q.ref)); add('warn', 'rf-value', `${parts.map(q => q.ref).join(' + ')}: ${parts.map(value).join(' + ')} in Reihe im HF-Weg, bei ${r.map(q => mhz(q.m)).join(', ')} zusammen ${ohm(Math.min(...r.map(q => q.x)))}`, `${names(parts)} liegen zwischen ${f.ref} (${f.value}) und der Antenne hintereinander, ohne ein Bauteil nach Masse dazwischen. Einzeln wäre jedes klein genug, zusammen sind es ${r.map(q => `bei ${mhz(q.m)} ${ohm(q.x)}`).join(', ')} im 50-Ω-Weg. In üblichen Filtern bleibt ein Reihenglied unter ${ohm(SERIES * Z0)}. Werte gegen die Referenzschaltung prüfen.`, src, [...parts.map(q => q.ref), f.ref], parts[0].at)
    }
    for (const n of near) {
      for (const q of at(n)) if (q !== f && isR(q) && cold(c.far(q, n)[0]) && !((ohmOf(q) ?? 0) >= 10 * Z0)) gaps.push(`${q.ref} (${q.value}) von ${c.name(n)} nach Masse nicht gerechnet`)
      const g = at(n).filter(q => q !== f && c.nets(q).length === 2 && cold(c.far(q, n)[0]) && (isC(q) || isL(q) || isEsd(q) || /^(D|TVS)$/.test(prefix(q)))); if (!g.length) continue
      const dark = g.filter(q => !isC(q) && !isL(q) && !clampFarad(q)); for (const q of dark) gaps.push(`Kapazität des Schutzbauteils ${q.ref} ${catalogNote(q) ? 'steht nicht im Katalogtext' : 'nicht bekannt'}`)
      const known = g.filter(q => !dark.includes(q)), key = known.map(q => q.ref).join(); if (!known.length || told.has(key)) continue
      const r = bands.map(m => ({ m, b: suscept(known, m) })); if (r.some(q => q.b === undefined)) { gaps.push(`Wert von ${known.map(q => q.ref).join(', ')} nicht lesbar`); continue }
      const zs = r.map(q => ({ m: q.m, x: q.b ? Math.abs(1 / q.b!) : Infinity })); if (zs.some(q => q.x >= SHUNT * Z0)) { if (zs.some(q => q.x < SHUNT * Z0)) gaps.push(gray(known, zs)); continue }
      told.add(key); const main = known.reduce((a, q) => { const v = (p: Footprint) => Math.abs(suscept([p], bands[0]) ?? 0); return v(q) > v(a) ? q : a }), loss = (z: number) => 10 * Math.log10(1 + (Z0 / (2 * z)) ** 2), clamp = !isC(main) && !isL(main)
      add('warn', 'rf-value', `${main.ref} (${main.value}): ${value(main)} nach Masse an ${c.name(n)}, bei ${zs.map(q => mhz(q.m)).join(', ')} ${zs.length > 1 ? 'höchstens ' : ''}${ohm(Math.max(...zs.map(q => q.x)))}`, `${known.length > 1 ? `${known.map(q => q.ref).join(' ∥ ')} liegen` : `${main.ref} liegt`} quer im Weg zwischen ${f.ref} (${f.value}) und der Antenne. ${zs.map(q => `Bei ${mhz(q.m)} sind das ${ohm(q.x)} nach Masse, für sich allein rund ${de(loss(q.x), 0)} dB Verlust`).join('. ')}. ${clamp ? 'Schutzdioden für HF-Leitungen haben unter 0,5 pF; dieser Typ ist für langsame Leitungen gedacht.' : 'Wert gegen die Referenzschaltung prüfen.'}`, [src, clamp ? clampFarad(main)!.src : ''].filter(Boolean).join('; '), [main.ref, ...known.filter(q => q !== main).map(q => q.ref), f.ref], main.at)
    }
    // ---------------------------------------------------------------- Breite der Leitung gegen 50 Ω, gewichtet mit ihrer Länge in Wellenlängen. Masse daneben auf derselben Lage zählt mit
    const lines = new Map<string, { net: number; layer: string; w: number; len: number; at: Vec2; l: Board['tracks'] }>(), top = Math.max(...bands)
    for (const t of board.tracks) if (near.has(t.net) && t.layer.endsWith('.Cu')) { const k = `${t.net}|${t.layer}|${t.w.toFixed(3)}`, l = Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y), e = lines.get(k); if (e) { e.len += l; e.l.push(t) } else lines.set(k, { net: t.net, layer: t.layer, w: t.w, len: l, at: { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 }, l: [t] }) }
    for (const n of near) {
      const own = [...lines.values()].filter(q => q.net === n); if (c.on(n).length > 1 && !own.some(q => q.len > 0)) { thin.push(board.zones.some(z => z.net === n && z.polys.length) ? `${c.name(n)} ist als Fläche geführt, der Wellenwiderstand ist nicht gerechnet` : `${c.name(n)} noch nicht verlegt`); continue }
      // Ohne Masse unter der Leitung sagt der Lagenaufbau nichts: Sehr kurze Stücke dürfen fehlen
      const bare = own.find(q => q.len > 2 && backed(board, cold, q.l, q.layer) < BACKED); if (bare) { thin.push(`unter ${c.name(n)} auf ${bare.layer} liegt auf der nächsten Lage nicht durchgehend Masse, der Wellenwiderstand steht nicht fest`); continue }
      const rows = own.map(q => {
        const k = lineGeometry(board, q.layer) as { h?: number; h1?: number; h2?: number }, h = k.h ?? Math.min(k.h1 ?? Infinity, k.h2 ?? Infinity), turn = (z: number, eeff: number) => Math.abs(Math.sin(Math.min(2 * Math.PI * top * 1e6 * Math.sqrt(eeff) / 3e11 * q.len, Math.PI / 2)) * (z / Z0 - Z0 / z) / 2)
        const solve = (coplanar?: number) => { const z = lineZ({ ...k, ...(coplanar ? { coplanar } : {}) } as never, q.w); return { z: z.z, r: turn(z.z, z.eeff) } }, bare = solve(); if (!(bare.z > 0) || !Number.isFinite(bare.z)) { if (q.len > 2) thin.push(`Wellenwiderstand von ${c.name(n)} auf ${q.layer} lässt sich aus dem Lagenaufbau nicht rechnen`); return undefined }
        // Kurze Stücke wirft auch die schlechteste Breite nicht aus der Bahn: Dafür genügt die Rechnung ohne Masse daneben
        const gaps = Number.isFinite(h) && turn(bare.z, 4) >= REFLECT_INFO / 2 || q.len > 5 ? sideGaps(board, cold, q.l, q.layer, BESIDE * h) : [undefined, undefined]
        const g = gaps === 'innen' ? [] : gaps.filter((v): v is number => v !== undefined).sort((p, o) => p - o), even = g.length === 2 && g[1] < 1.3 * g[0]
        const zs = gaps === 'innen' ? undefined : !g.length ? [bare] : even ? [solve((g[0] + g[1]) / 2)] : [solve(g[0]), g.length === 2 ? solve(g[1]) : bare]
        if (!zs) return { ...q, lo: bare.z, hi: bare.z, rmin: 0, rmax: 1, g, why: 'die Massefläche daneben ist nicht gefüllt, ihr Abstand steht nicht fest' }
        const lo = Math.min(...zs.map(v => v.z)), hi = Math.max(...zs.map(v => v.z)); return { ...q, lo, hi, rmin: lo < Z0 && hi > Z0 ? 0 : Math.min(...zs.map(v => v.r)), rmax: Math.max(...zs.map(v => v.r)), g, why: `Masse liegt auf beiden Seiten verschieden weit weg, gerechnet ${ohm(lo)} bis ${ohm(hi)}` }
      }).filter((q): q is NonNullable<typeof q> => !!q), bad = [...rows].sort((a, b) => b.rmin - a.rmin)[0]; if (!bad || told.has(`w${n}`)) continue
      const vague = rows.find(q => q.rmin < REFLECT_INFO && q.rmax >= REFLECT); if (bad.rmin < REFLECT_INFO) { if (vague) thin.push(`Wellenwiderstand von ${c.name(n)} nicht bestimmt: ${vague.why}`); continue }
      const z = Math.abs(Math.log(bad.lo / Z0)) < Math.abs(Math.log(bad.hi / Z0)) ? bad.lo : bad.hi
      told.add(`w${n}`); add(bad.rmin >= REFLECT ? 'warn' : 'info', 'rf-width', `${c.name(n)}: HF-Leitung ${de(bad.w, 2)} mm breit, das sind etwa ${ohm(z)} statt 50 Ω`, `${de(bad.len, 1)} mm auf ${bad.layer} zwischen ${f.ref} (${f.value}) und der Antenne. Mit dem Lagenaufbau der Platine ergibt die Breite ${ohm(z)}; bei ${mhz(top)} wirft das Stück ${de(100 * bad.rmin, 0)} % der Welle zurück. ${bad.g.length ? `Die Massefläche daneben (Abstand ${bad.g.map(v => `${de(v, 2)} mm`).join(' und ')}) ist eingerechnet.` : 'Auf derselben Lage liegt keine Masse nahe genug, um den Wert zu senken.'} Breite${bad.g.length ? ' und Abstand' : ''} für 50 Ω mit calc_impedance bestimmen.`, `${bad.g.length ? 'Leitung mit Masse daneben und darunter' : 'Mikrostreifen'}, Feldrechnung im Querschnitt, Lagenaufbau der Platine; ${from50}`, [f.ref], bad.at)
    }
    // Ohne Beleg für Frequenz und Pinnamen darf die Rechnung warnen, aber nichts für gut erklären
    const read: Need = [isRead(from50), `gerechnet; Arbeitsfrequenz und Pinnamen von ${f.value} sind aber ${UNREAD}`]
    for (const why of new Set(gaps)) open.push({ what, why, ref: f.ref }); for (const why of new Set(thin)) open.push({ what: WIDTH, why, ref: f.ref })
    prove(f.ref, [[!blind.size, `${[...blind].slice(0, 3).map(g => `${g.ref} (${g.value})`).join(', ')} im HF-Weg nicht gerechnet`], read]); prove(f.ref, [read], WIDTH)
  }
  for (const f of radios(x)) if (!own.some(o => o.f === f) && !open.some(o => o.ref === f.ref)) open.push({ what, why: `${f.value} nicht hinterlegt: Arbeitsfrequenz und Funkanschluss unbekannt, Bauteilwerte und Leitung sind nicht gerechnet`, ref: f.ref })
})

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const RF_INFO: Record<string, [checked: string, limit: string]> = {
  'rf-value': ['Blindwiderstand der Bauteile zwischen Funkbaustein und Antenne bei der Arbeitsfrequenz', 'in Reihe höchstens 125 Ω, nach Masse mindestens 12,5 Ω (Richtwerte für 50 Ω)'],
  'rf-width': ['Wellenwiderstand der HF-Leitung aus Breite, Lagenaufbau und Masse daneben, mit der Länge gewichtet', 'höchstens 20 % Reflexion, Hinweis ab 10 % (Richtwert)']
}
