// Prüfstandsbericht als eine HTML-Datei zum Drucken (PDF über platform.ts): Deckdaten, Befunde, Annahmen und offene Fragen, Ergebnisse mit
// Bereichen, Kurven als Vektorgrafik, ausprobierte Änderungen und alles, was nicht geprüft ist. Dazu die Rohdaten der Kurven als CSV.
// Fremde Texte (Netz- und Bauteilnamen) werden maskiert; keine Verweise nach außen.
import type { Basis, Input } from '../calc/basis'
import { questions, TRUST_LABEL } from '../calc/basis'
import { STATE_TEXT, verdict, type BenchFinding, type CopperRow } from '../review/findings'
import { ampMin, ampText, shortNet, trialText, type BenchState, type Effect, type LoadCase, type RowState, type Snapshot, type Trial } from '../review/benchState'
import type { PartReport } from '../sim/translate'
import type { SimNetlist } from '../sim/netlist'
import { startup } from '../sim/studies'
import { monteCarlo } from '../sim/analysis'
import { si } from '../circuit/measure'

/** eine gerechnete Kurvenschar über einer gemeinsamen x-Achse */
export interface Curve { title: string; note?: string; xLabel: string; xUnit: string; log?: boolean; x: ArrayLike<number>; series: { label: string; unit: string; y: ArrayLike<number> }[]; basis?: Basis }
/** Streuung einer Größe über die Bauteiltoleranzen */
export interface Spread { label: string; unit: string; nominal: number; lo: number; hi: number; runs: number; failed: number }
export interface SimReportInput {
  name: string; date: string; load: LoadCase; state: BenchState; snap: Snapshot; findings: BenchFinding[]
  sources: { net: string; v: number; how: string; assumed: boolean }[]
  parts: PartReport[]
  tried: { t: Trial; effects: Effect[]; err?: string }[]
  curves?: Curve[]; spreads?: Spread[]; copper?: CopperRow[]
  /** was bei den Zusatzrechnungen des Berichts nicht ging */
  notes?: string[]
}

/** Einschalten und Streuung der Versorgungen für den Bericht rechnen, soweit am Prüfstand noch nicht geschehen */
export function reportStudies(nl: SimNetlist, values: Record<string, string>, rails: string[], o: { startup?: boolean; runs?: number; budget?: number } = {}): { curves: Curve[]; spreads: Spread[]; notes: string[] } {
  const curves: Curve[] = [], spreads: Spread[] = [], notes: string[] = [], end = Date.now() + (o.budget ?? 8000)
  if (o.startup !== false) try {
    const s = startup(nl)
    if (s.status === 0) curves.push({ title: 'Einschalten', note: `Die Einspeisung steigt in ${si(s.ramp, 's', 3)} an, alle Speicher sind vorher leer.`, xLabel: 'Zeit', xUnit: 's', x: s.t, series: s.traces.map(t => ({ label: t.label, unit: t.unit, y: t.y })), basis: s.basis })
    else notes.push(`Einschalten ohne Ergebnis: ${s.notes[0] ?? 'keine Lösung'}`)
  } catch (e) { notes.push(`Einschalten ohne Ergebnis: ${(e as Error).message}`) }
  const left: string[] = [], assumed = new Set<string>()
  for (const net of rails) {
    if (Date.now() > end) { left.push(shortNet(net)); continue }
    try {
      const m = monteCarlo(nl, { probe: { kind: 'v', net }, metric: 'dc', tstop: 0 }, { runs: o.runs ?? 200, seed: 1, values })
      if (m.stats.n) spreads.push({ label: shortNet(net), unit: m.unit, nominal: m.nominal, lo: m.stats.p.p1, hi: m.stats.p.p99, runs: m.runs, failed: m.failed }), m.assumptions.forEach(a => assumed.add(a)); else left.push(shortNet(net))
    } catch { left.push(shortNet(net)) }
  }
  notes.push(...[...assumed].slice(0, 12).map(a => `Streuung: ${a}`))
  if (left.length) notes.push(`Streuung nicht gerechnet: ${left.join(', ')}.`)
  return { curves, spreads, notes }
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const de = (v: number | undefined, d = 4) => v === undefined || !Number.isFinite(v) ? 'nicht bekannt' : String(Math.abs(v) < 1e-6 ? 0 : +v.toPrecision(d)).replace('.', ',')
const eff = (v: number, u: Effect['unit']) => u === '°C' || u === '%' ? `${Math.round(v)} ${u}` : u === 'A' ? ampText(v) : si(Math.abs(v) < 1e-6 ? 0 : v, u, 3)
type Cell = string | { n: string } | { s: RowState } | { k: string }
const table = (head: string[], rows: Cell[][]) => rows.length ? `<table><thead><tr>${head.map((h, i) => `<th${typeof rows[0][i] === 'object' && 'n' in (rows[0][i] as object) ? ' class="n"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => typeof c === 'string' ? `<td>${esc(c)}</td>` : 'n' in c ? `<td class="n">${esc(c.n)}</td>` : 'k' in c ? `<td class="k">${esc(c.k)}</td>` : `<td><span class="st ${c.s}">${esc(STATE_TEXT[c.s])}</span></td>`).join('')}</tr>`).join('')}</tbody></table>` : ''

/** Gleichlautende Zeilen für mehrere Bauteile zusammenfassen: „Serienwiderstand von C4, C5, C6“ */
function mergeRefs(rows: string[][], ref = /\b(?!V\d)[A-Z]{1,3}\d+\b/): string[][] {
  const by = new Map<string, { row: string[]; refs: string[] }>()
  for (const r of rows) { const m = ref.exec(r[0])?.[0] ?? '', k = JSON.stringify([m ? r[0].replace(m, '\0') : r[0], ...r.slice(1)]), o = by.get(k); if (o) { if (m && !o.refs.includes(m)) o.refs.push(m) } else by.set(k, { row: r, refs: m ? [m] : [] }) }
  return [...by.values()].map(({ row, refs }) => refs.length > 1 ? [row[0].replace(refs[0], () => refs.join(', ')), ...row.slice(1)] : row)
}

// ------------------------------------------------------------------ Kurven als Vektorgrafik
const INK = ['#1f5fae', '#b3470e', '#17803f', '#7a3fa0', '#946200', '#0f7a7a', '#a3244f', '#4a5264'], DASH = ['', '6 3', '2 2', '8 3 2 3', '', '6 3', '2 2', '8 3 2 3']
function ticks(lo: number, hi: number, n: number): number[] {
  const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), step = p * ([1, 2, 2.5, 5, 10].find(m => m * p >= raw * 0.999) ?? 10), out: number[] = []
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9 && out.length < 50; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : v)
  return out
}
const unitText = (v: number, unit: string) => /^(dB|°|°C|%)$/.test(unit) ? `${de(v, 3)} ${unit}` : si(v, unit, 3)
const f1 = (v: number) => v.toFixed(1)
/** Je Bildspalte kleinster und größter Wert, damit kurze Spitzen erhalten bleiben. Höchstens zwei Einheiten je Bild (links, rechts). */
export function curveSvg(c: Curve, W = 700, H = 250): string {
  const units = [...new Set(c.series.map(s => s.unit))].slice(0, 2), L = 58, R = units.length > 1 ? 58 : 14, T = 10, B = 34, w = W - L - R, h = H - T - B, n = c.x.length
  if (n < 2 || !units.length) return ''
  const to = (v: number) => c.log ? Math.log10(v) : v, x0 = to(c.x[0]), x1 = to(c.x[n - 1]), px = (v: number) => L + w * (to(v) - x0) / (x1 - x0 || 1)
  const range = units.map(q => {
    let lo = Infinity, hi = -Infinity
    for (const s of c.series) if (s.unit === q) for (let i = 0; i < n; i++) { const v = s.y[i]; if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v } }
    if (lo > hi) return undefined
    const min = Math.max(1e-9, 0.004 * Math.max(Math.abs(lo), Math.abs(hi))); if (hi - lo < min) { const m = (hi + lo) / 2, d = Math.max(0.1 * Math.abs(m), min); lo = m - d; hi = m + d }
    const pad = 0.06 * (hi - lo); return [lo - pad, hi + pad] as const
  })
  let g = `<rect x="${L}" y="${T}" width="${w}" height="${h}" fill="none" stroke="#aab2bf"/>`
  range.forEach((r, k) => { if (r) for (const v of ticks(r[0], r[1], 5)) { const y = T + h * (1 - (v - r[0]) / (r[1] - r[0])); if (!k) g += `<path d="M${L} ${f1(y)}H${L + w}" stroke="#e1e5ec"/>`; g += `<text x="${k ? L + w + 5 : L - 5}" y="${f1(y + 4)}" text-anchor="${k ? 'start' : 'end'}">${esc(unitText(v, units[k]))}</text>` } })
  const xs = c.log ? Array.from({ length: Math.max(0, Math.floor(x1 + 1e-9) - Math.ceil(x0 - 1e-9) + 1) }, (_, i) => 10 ** (Math.ceil(x0 - 1e-9) + i)) : ticks(x0, x1, 7)
  for (const v of xs) { const x = px(v); g += `<path d="M${f1(x)} ${T}V${T + h}" stroke="#e1e5ec"/><text x="${f1(Math.min(W - 24, x))}" y="${T + h + 15}" text-anchor="middle">${esc(unitText(v, c.xUnit))}</text>` }
  g += `<text x="${L + w / 2}" y="${H - 3}" text-anchor="middle">${esc(c.xLabel)}</text>`
  c.series.forEach((s, k) => {
    const r = range[units.indexOf(s.unit)]; if (!r) return
    const y = (v: number) => f1(T + h * (1 - (v - r[0]) / (r[1] - r[0]))); let d = '', pen = false, col = -1, lo = 0, hi = 0, last = 0
    const put = (x: number, v: number) => { d += `${pen ? 'L' : 'M'}${f1(x)} ${y(v)}`; pen = true }, flush = () => { if (col >= 0) { const x = L + col / 2; if (hi > lo) { put(x, lo); put(x, hi) } put(x, last) } col = -1 }
    for (let i = 0; i < n; i++) { const v = s.y[i]; if (!Number.isFinite(v)) { flush(); pen = false; continue } const q = Math.round(2 * (px(c.x[i]) - L)); if (q !== col) { flush(); col = q; lo = hi = v } else { if (v < lo) lo = v; if (v > hi) hi = v } last = v }
    flush(); g += `<path d="${d}" fill="none" stroke="${INK[k % 8]}" stroke-width="1.5" stroke-linejoin="round"${DASH[k % 8] ? ` stroke-dasharray="${DASH[k % 8]}"` : ''}/>`
  })
  const key = c.series.map((s, k) => `<span><svg width="26" height="8" aria-hidden="true"><path d="M0 4H26" stroke="${INK[k % 8]}" stroke-width="2"${DASH[k % 8] ? ` stroke-dasharray="${DASH[k % 8]}"` : ''}/></svg> ${esc(s.label)}${s.unit === units[1] ? ' (rechte Achse)' : units.includes(s.unit) ? '' : ' (nicht gezeichnet, steht in den Rohdaten)'}</span>`).join('')
  return `<svg class="plot" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(c.title)}" font-size="11" fill="#3c4456">${g}</svg><div class="key">${key}</div>`
}

/** Rohdaten aller Kurven: je Untersuchung ein Block mit Kopfzeile, Semikolon und Dezimalkomma (öffnet in Excel ohne Umwandeln) */
export function curvesCsv(list: Curve[]): string {
  // ein Name mit =, +, - oder @ am Anfang wäre in einer Tabelle eine Formel
  const cell = (s: string) => { const t = /^[=+\-@\t]/.test(s) ? `'${s}` : s; return /[;"\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }, num = (v: number) => Number.isFinite(v) ? String(+v.toPrecision(9)).replace('.', ',') : ''
  return list.map(c => {
    const rows = [cell(c.title), [`${c.xLabel} in ${c.xUnit}`, ...c.series.map(s => `${s.label} in ${s.unit}`)].map(cell).join(';')]
    for (let i = 0; i < c.x.length; i++) rows.push([c.x[i], ...c.series.map(s => s.y[i])].map(num).join(';'))
    return rows.join('\r\n')
  }).join('\r\n\r\n') + '\r\n'
}

/** Was der Prüfstand grundsätzlich nicht beurteilt; steht in jedem Bericht */
const NEVER = ['Störaussendung und Störfestigkeit (EMV), Überspannung, Entladung beim Berühren', 'Sicherheitsabstände und Isolation bei Netzspannung', 'Regelverhalten der Spannungsregler: Sie sind ideal geregelt gerechnet, Schwingneigung und Restwelligkeit zeigt nur die Messung', 'Einfluss der Temperatur auf die Bauteilwerte: Gerechnet ist mit den Werten bei 25 °C', 'Alterung, Lötstellen, falsch bestückte oder defekte Bauteile']

export function simReportHtml(r: SimReportInput): string {
  const s = r.snap, v = verdict(r.findings), sect = (t: string, body: string) => body ? `<section><h2>${esc(t)}</h2>${body}</section>` : '', para = (t: string) => `<p>${esc(t)}</p>`
  const of = (st: PartReport['status']) => r.parts.filter(p => p.status === st), none = of('nicht simuliert'), sim = of('simuliert').length + of('angenommen').length
  const bad = r.findings.filter(f => f.state === 'error' || f.state === 'warn'), open = r.findings.filter(f => f.state === 'unknown'), good = r.findings.filter(f => f.state === 'ok')
  const bases = [s.basis, ...s.heat.map(h => h.basis), ...(r.curves ?? []).map(c => c.basis)], seen = new Set<string>()
  const inputs: Input[] = bases.flatMap(b => b?.inputs ?? []).filter(i => { const k = `${i.name}|${i.value}|${i.ref ?? ''}`; return !seen.has(k) && !!seen.add(k) }), asks = questions(bases), assume = mergeRefs(inputs.map(i => [i.name, i.value || 'keine Angabe', TRUST_LABEL[i.trust], i.source ?? ''])), limits = [...new Set(bases.flatMap(b => b?.limits ?? []))]
  const finding = (f: BenchFinding) => `<div class="f ${f.state}"><b>${esc(f.title)}</b><small>${esc([f.area, STATE_TEXT[f.state]].filter(Boolean).join(', '))}</small>${f.value ? `<div class="vl"><span>Wert <b>${esc(f.value)}</b></span><span>Grenze <b>${esc(f.limit ?? 'nicht bekannt')}</b></span>${f.from ? `<span>Herkunft: ${esc(f.from)}</span>` : ''}</div>` : ''}<p>${esc(f.text)}${f.why ? ` ${esc(f.why)}` : ''}</p>${f.fixes?.length ? `<ul>${f.fixes.map(x => `<li>${esc(x.label)}: ${esc(x.before)} → <b>${esc(x.after)}</b>, danach ${esc(STATE_TEXT[x.state])}${x.worse?.length ? `. Dafür neu: ${esc(x.worse.join('; '))}` : ''}${x.note ? `. ${esc(x.note)}` : ''}</li>`).join('')}</ul>` : ''}${f.todo && !f.fixes?.some(x => x.state === 'ok') ? para(f.todo) : ''}</div>`
  const span = (lo?: number, hi?: number, unit = '', d = 3) => lo === undefined || hi === undefined ? 'nicht bekannt' : `${de(lo, d)} bis ${de(hi, d)} ${unit}`, spread = new Map((r.spreads ?? []).map(x => [x.label, x]))
  const curves = (r.curves ?? []).map(c => ({ c, svg: curveSvg(c) })).filter(x => x.svg)
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${esc(`Prüfstand ${r.name}`)}</title><style>
@page{size:A4;margin:16mm 14mm}body{font:12px/1.45 system-ui,Segoe UI,sans-serif;color:#171b24;background:#fff;max-width:900px;margin:24px auto;padding:0 20px}h1{font-size:22px;line-height:1.25;margin:0 0 2px;overflow-wrap:anywhere}h2{font-size:15px;margin:24px 0 6px;border-bottom:1.5px solid #171b24;padding-bottom:3px}h3{font-size:12.5px;margin:14px 0 4px}p{margin:4px 0}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums;margin:4px 0 10px}th,td{text-align:left;padding:4px 8px 4px 0;border-bottom:1px solid #dfe3ea;vertical-align:top;overflow-wrap:break-word}td.n{padding-left:8px}.n+td,.n+th{padding-left:10px}th{color:#51596a;font-weight:600;font-size:11px}.n{text-align:right;white-space:nowrap}.k{white-space:nowrap}
.cover{display:grid;grid-template-columns:max-content 1fr;gap:3px 18px;margin:12px 0}.cover dt{color:#51596a}.cover dd{margin:0}.v{border:1px solid #aab2bf;border-radius:4px;padding:8px 12px;font-size:14px;font-weight:600;margin:12px 0}.v.error,.st.error{color:#b01f1f}.v.warn,.st.warn{color:#7d5300}.v.ok,.st.ok{color:#126a34}.v.error{border-color:#c42b2b}.v.warn{border-color:#946200}
.st{white-space:nowrap}.f{padding:8px 0;border-bottom:1px solid #dfe3ea}.f>b{font-size:13px}.f>small{color:#51596a;font-size:11px;margin-left:8px}.f.error>b{color:#b01f1f}.f.warn>b{color:#7d5300}.f ul{margin:4px 0;padding-left:18px}.vl{display:flex;flex-wrap:wrap;gap:2px 22px;margin:3px 0;color:#51596a}.vl b{color:#171b24}
.plot{width:100%;height:auto;display:block}.key{display:flex;flex-wrap:wrap;gap:2px 18px;margin:2px 0 6px}.dim{color:#51596a}@media print{body{margin:0;max-width:none;padding:0}h2,h3{break-after:avoid}tr,.f,.fig,.cover{break-inside:avoid}thead{display:table-header-group}}
</style></head><body><h1>${esc(r.name)}</h1><p class="dim">Prüfstandsbericht vom ${esc(r.date)}</p>
<div class="v ${v.state}">${esc(v.text)}</div>
<dl class="cover"><dt>Einspeisung</dt><dd>${r.sources.length ? r.sources.map(q => esc(`${shortNet(q.net)} ${Number.isFinite(q.v) ? `${de(q.v)} V` : 'Spannung nicht bekannt'}${q.assumed ? ' (angenommen)' : ''}`)).join(', ') : 'nicht angeschlossen'}</dd><dt>Lastfall</dt><dd>${r.load === 'max' ? 'Volllast' : 'typische Last'}</dd><dt>Umgebung</dt><dd>${esc(de(s.ambient))} °C</dd><dt>Umfang</dt><dd>${sim} von ${sim + none.length} wirksamen Bauteilen gerechnet, ${s.nets.length} Netze</dd><dt>Grundlage</dt><dd>Rechenmodell. Es ersetzt keine Messung am Muster.</dd></dl>
${sect('Befunde', bad.length ? bad.map(finding).join('') : para(v.state === 'ok' ? 'Keine Auffälligkeit in den geprüften Punkten.' : 'Kein Fehler gefunden. Was nicht beurteilt werden konnte, steht unter „Nicht geprüft“.'))}
${good.length ? `<h3>In Ordnung</h3><ul>${good.map(f => `<li><b>${esc(f.title)}</b>. ${esc(f.text)}</li>`).join('')}</ul>` : ''}
${sect('Annahmen und offene Fragen', table(['Netz', 'Spannung', 'Herkunft'], r.sources.map(q => [q.net, { n: Number.isFinite(q.v) ? `${de(q.v)} V` : 'nicht bekannt' }, `${q.how}${q.assumed ? ' (angenommen)' : ''}`])) + table(['Last an', 'typisch', 'höchstens', 'für'], (r.state.loads ?? []).map(l => [l.net, { n: ampText(l.typ) }, { n: l.max === undefined ? 'nicht bekannt' : ampText(l.max) }, l.ref ?? 'ganzes Netz']))
  + table(['Angabe', 'Wert', 'Herkunft', 'Fundstelle'], assume.slice(0, 80).map(([a, b, c, d]) => [a, b, { k: c }, d])) + (assume.length > 80 ? para(`${assume.length - 80} weitere Annahmen stehen im Programm bei den einzelnen Ergebnissen.`) : '') + (asks.length ? `<h3>Offene Fragen</h3><ul>${mergeRefs(asks.map(i => [i.ask!])).map(([a]) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''))}
${sect('Ergebnisse', table(['Versorgung', 'Quelle', 'Soll', 'Ist', 'Streuung (98 % der Fälle)', 'Strom', 'Urteil'], s.rails.map(q => { const x = spread.get(shortNet(q.net)); return [shortNet(q.net), q.ref ?? q.from, { n: `${de(q.set)} V` }, { n: `${de(q.volts)} V` }, { n: x ? span(x.lo, x.hi, x.unit, 4) : 'nicht gerechnet' }, { n: ampMin(q.amps, q.missing) }, { s: q.state }] }))
  + (r.spreads?.length ? para(`Streuung aus ${r.spreads[0].runs} Läufen mit zufälligen Bauteilwerten im Toleranzband.${r.spreads.some(x => x.failed) ? ` Ohne Lösung: ${r.spreads.filter(x => x.failed).map(x => `${x.label} ${x.failed}`).join(', ')}.` : ''}`) : '')
  + table(['Belastung', 'Größe', 'Wert', 'Grenze', 'Herkunft', 'Urteil'], s.stress.map(x => [x.ref, x.what, { n: x.unit === 'A' ? x.doubt && x.state === 'unknown' && /^Mindestwert/.test(x.doubt) ? `≥ ${ampText(x.value)}` : ampText(x.value) : `${de(x.value, 3)} V` }, { n: x.unit === 'A' ? ampText(x.limit) : `${de(x.limit, 3)} V` }, x.from, { s: x.state }]))
  + table(['Kupfer', 'Strom', 'schmalste Stelle', 'trägt', 'Spannungsabfall', 'Urteil'], (r.copper ?? []).filter(q => q.amps !== undefined).slice(0, 60).map(q => [shortNet(q.net), { n: ampMin(q.amps!, q.atLeast) }, { n: q.w === undefined ? 'keine Bahn' : `${de(q.w, 3)} mm` }, { n: q.cap === undefined ? 'nicht bekannt' : ampText(q.cap) }, { n: !q.drop ? 'nicht bekannt' : q.drop.lo !== undefined && q.drop.hi !== undefined ? span(1000 * q.drop.lo, 1000 * q.drop.hi, 'mV', 2) : `${q.drop.bound ? '≤ ' : ''}${de(1000 * q.drop.v, 2)} mV` }, { s: q.state }]))
  + table(['Erwärmung', 'Wert', 'Verlust', 'Temperatur', 'Bereich', 'erlaubt', 'Urteil'], s.heat.slice(0, 40).map(h => [h.ref, h.value, { n: `${h.atLeast ? '≥ ' : ''}${de(h.watts, 3)} W` }, { n: h.t === undefined ? h.rated ? `${Math.round(100 * h.watts / h.rated)} % der Nennlast` : 'nicht bekannt' : `${h.atLeast ? '≥ ' : ''}${Math.round(h.t)} °C` }, { n: h.t === undefined ? '' : h.atLeast ? 'nicht bekannt' : `${Math.round(h.lo!)} bis ${Math.round(h.hi!)} °C` }, { n: `${h.tMax} °C` }, { s: h.state }])) + (s.heat.some(h => h.t !== undefined) ? para('Temperaturen als Überschlag mit dem Wärmewiderstand der Norm-Testplatine; genau rechnet „Strom & Wärme“.') : ''))}
${sect('Kurven', curves.map(({ c, svg }) => `<div class="fig"><h3>${esc(c.title)}</h3>${c.note ? para(c.note) : ''}${svg}</div>`).join(''))}
${sect('Ausprobierte Änderungen', table(['Änderung', 'vorher', 'jetzt', 'Wirkung'], r.tried.map(x => { const t = trialText(x.t); return [t.what, x.t.from, t.to, x.err ?? (x.effects.length ? x.effects.slice(0, 3).map(e => `${e.what} ${eff(e.a, e.unit)} → ${eff(e.b, e.unit)}`).join('; ') : 'keine Wirkung auf den Arbeitspunkt')] })))}
${sect('Nicht geprüft', open.map(finding).join('') + (none.length ? `<h3>Bauteile ohne Modell</h3>${table(['Bauteil', 'Wert', 'Grund'], none.map(p => [p.ref, p.value, p.model]))}` : '') + `<h3>Vom Prüfstand grundsätzlich nicht erfasst</h3><ul>${NEVER.map(n => `<li>${esc(n)}</li>`).join('')}</ul>`)}
${sect('Alle Netze', table(['Netz', 'Spannung', 'Strom', 'Zustand'], s.nets.map(n => [n.net, { n: n.state === 'schwebend' ? 'nicht bekannt' : `${n.state === 'unsicher' ? 'etwa ' : ''}${de(n.volts)} V` }, { n: n.amps === undefined || n.state !== 'bestimmt' ? 'nicht bekannt' : ampMin(n.amps, n.atLeast ?? n.missing) }, n.state + (n.why ? `: ${n.why}` : '')])))}
${sect('Verfahren und Grenzen', [...new Set(bases.map(b => b?.method).filter((m): m is string => !!m && !/^Überschlag: Umgebung/.test(m)))].map(para).join('') + ([...limits, ...s.notes, ...(r.notes ?? [])].length ? `<ul>${[...new Set([...limits, ...s.notes, ...(r.notes ?? [])])].map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : ''))}
</body></html>`
}
