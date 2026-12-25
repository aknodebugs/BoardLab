// Zeichnungen (SVG in mm) als PDF mit echten Linien und Texten, ohne Druckdialog – so passen sie in ein ZIP. Gelesen wird der
// Umfang, den BoardLab selbst schreibt (Schaltplanblatt, Bestückungsplan): g, path, rect, circle, text, clipPath. Was darüber
// hinausgeht, steht in `lost`, damit nie stillschweigend etwas fehlt.
export interface PdfPages { bytes: Uint8Array; /** nicht umgesetzte Bestandteile und Zeichen */ lost: string[] }

type M = [number, number, number, number, number, number]
const mul = (a: M, b: M): M => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]
const n = (v: number) => { const t = v.toFixed(3); return t.includes('.') ? t.replace(/\.?0+$/, '') || '0' : t }

/** Zeichenbreiten der Standardschriften in Tausendstel der Schriftgröße, Zeichen 32 … 126 (Adobe-Schriftmaße der PDF-Grundschriften) */
const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584]
const BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584]
/** Zeichen außerhalb von Latin-1: Stelle in WinAnsi und Breite */
const ANSI: Record<string, [number, number]> = { '€': [0x80, 556], '‚': [0x82, 222], '„': [0x84, 333], '…': [0x85, 1000], '‰': [0x89, 1000], '‘': [0x91, 222], '’': [0x92, 222], '“': [0x93, 333], '”': [0x94, 333], '•': [0x95, 350], '–': [0x96, 556], '—': [0x97, 1000], '™': [0x99, 1000] }
/** dasselbe für die Schrift Symbol */
const SYMB: Record<string, [number, number]> = { 'Ω': [0x57, 768], '\u2126': [0x57, 768], 'Δ': [0x44, 612], 'θ': [0x71, 521], 'φ': [0x6a, 603], 'ε': [0x65, 439], 'π': [0x70, 549], '−': [0x2d, 549], '≤': [0xa3, 549], '≥': [0xb3, 549], '≈': [0xbb, 549], '∞': [0xa5, 713], '→': [0xae, 987], '←': [0xac, 987], '↔': [0xab, 1042] }
const LATIN: [RegExp, number][] = [[/[ÄÀÁÂÃÅ]/, 667], [/[ÖÒÓÔÕ]/, 778], [/[ÜÙÚÛ]/, 722], [/[äàáâãåöòóôõüùúûß]/, 556], [/[èéêë]/, 556], [/[µ]/, 556], [/[°]/, 400], [/[±×÷]/, 584], [/[²³¹]/, 333], [/[·]/, 278]]

const COLORS: Record<string, string> = { black: '#000', white: '#fff' }
function rgb(c: string): string {
  let h = (COLORS[c] ?? c).replace('#', '')
  if (h.length === 3) h = [...h].map(x => x + x).join('')
  const v = parseInt(h.slice(0, 6), 16)
  return Number.isFinite(v) ? [v >> 16 & 255, v >> 8 & 255, v & 255].map(x => n(x / 255)).join(' ') : '0 0 0'
}
interface St { m: M; fill: string; stroke: string; w: number; dash: string; size: number; bold: boolean; mono: boolean; anchor: string; op: number; fop: number; cap: string; join: string }
const unesc = (t: string) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')
const nums = (t: string) => (t.match(/-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi) ?? []).map(Number)

function transform(t: string | undefined): M {
  let m: M = [1, 0, 0, 1, 0, 0]
  for (const [, f, a] of (t ?? '').matchAll(/(\w+)\(([^)]*)\)/g)) {
    const v = nums(a), r = (v[0] ?? 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r)
    if (f === 'translate') m = mul(m, [1, 0, 0, 1, v[0], v[1] ?? 0])
    else if (f === 'scale') m = mul(m, [v[0], 0, 0, v[1] ?? v[0], 0, 0])
    else if (f === 'rotate') { const [, x = 0, y = 0] = v; m = mul(mul(mul(m, [1, 0, 0, 1, x, y]), [c, s, -s, c, 0, 0]), [1, 0, 0, 1, -x, -y]) }
  }
  return m
}
/** Kreisbogen (Endpunkt-Schreibweise) in Bézierstücke von höchstens 90° */
function arc(x0: number, y0: number, r: number, large: boolean, sweep: boolean, x: number, y: number): string {
  const dx = (x0 - x) / 2, dy = (y0 - y) / 2, d2 = dx * dx + dy * dy
  if (!d2 || !r) return `${n(x)} ${n(y)} l\n`
  r = Math.max(r, Math.sqrt(d2))
  const f = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (r * r - d2) / d2)), cx = f * dy + (x0 + x) / 2, cy = -f * dx + (y0 + y) / 2
  const a0 = Math.atan2(y0 - cy, x0 - cx)
  let da = Math.atan2(y - cy, x - cx) - a0
  if (sweep && da <= 0) da += 2 * Math.PI; if (!sweep && da >= 0) da -= 2 * Math.PI
  const k = Math.ceil(Math.abs(da) / (Math.PI / 2) - 1e-9), s = da / k, t = 4 / 3 * Math.tan(s / 4)
  let out = ''
  for (let i = 0; i < k; i++) {
    const a = a0 + i * s, b = a + s, [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)]
    out += [cx + r * (ca - t * sa), cy + r * (sa + t * ca), cx + r * (cb + t * sb), cy + r * (sb - t * cb), cx + r * cb, cy + r * sb].map(n).join(' ') + ' c\n'
  }
  return out
}
function pathOps(d: string, lost: Set<string>): string {
  let out = '', x = 0, y = 0, sx = 0, sy = 0
  for (const [, c, a] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const v = nums(a)
    if (c === 'M' || c === 'L') for (let i = 0; i + 1 < v.length; i += 2) { [x, y] = [v[i], v[i + 1]]; if (c === 'M' && !i) [sx, sy] = [x, y]; out += `${n(x)} ${n(y)} ${c === 'M' && !i ? 'm' : 'l'}\n` }
    else if (c === 'H') for (x of v) out += `${n(x)} ${n(y)} l\n`
    else if (c === 'V') for (y of v) out += `${n(x)} ${n(y)} l\n`
    else if (c === 'A') for (let i = 0; i + 6 < v.length; i += 7) { if (Math.abs(v[i] - v[i + 1]) > 1e-6) lost.add('Ellipsenbogen'); out += arc(x, y, v[i], !!v[i + 3], !!v[i + 4], v[i + 5], v[i + 6]); [x, y] = [v[i + 5], v[i + 6]] }
    else if (c === 'Z' || c === 'z') { out += 'h\n'; [x, y] = [sx, sy] } else lost.add(`Pfadbefehl ${c}`)
  }
  return out
}
/** Text in Stücke je Schrift zerlegen: F1 normal, F2 fett, F3 Festbreite, F4 Symbol */
function runs(t: string, s: St, odd: Set<string>): { font: string; hex: string; w: number }[] {
  const out: { font: string; hex: string; w: number }[] = [], base = s.mono ? s.bold ? 'F5' : 'F3' : s.bold ? 'F2' : 'F1'
  for (const c0 of t) {
    const c = c0 === 'μ' ? 'µ' : c0 === '\u00a0' ? ' ' : c0, code = c.charCodeAt(0)
    let font = base, v = code, w = 556
    if (SYMB[c]) { font = 'F4'; [v, w] = SYMB[c] }
    else if (ANSI[c]) { [v, w] = ANSI[c]; if (s.mono) w = 600 }
    else if (code >= 32 && code < 127) w = s.mono ? 600 : (s.bold ? BOLD : HELV)[code - 32]
    else if (code >= 161 && code < 256) w = s.mono ? 600 : LATIN.find(([re]) => re.test(c))?.[1] ?? 556
    else { odd.add(c); v = 63; w = s.mono ? 600 : 556 }
    const l = out.at(-1), hex = v.toString(16).padStart(2, '0')
    if (l?.font === font) { l.hex += hex; l.w += w } else out.push({ font, hex, w })
  }
  return out
}
/** Festbreitenschrift der Zeichnung ist schmaler als Courier */
const MONO = 0.55 / 0.6

/** Je SVG eine Seite. Maße aus dem viewBox, in Millimetern. */
export function svgPdf(svgs: readonly string[], title = ''): PdfPages {
  const lost = new Set<string>(), odd = new Set<string>(), gs = new Map<string, string>(), pages: { w: number; h: number; ops: string }[] = []
  for (const svg of svgs) {
    const vb = nums(/viewBox=['"]([^'"]*)['"]/.exec(svg)?.[1] ?? '0 0 210 297'), [, , W, H] = vb
    let ops = `q 1 J 1 j ${n(72 / 25.4)} 0 0 ${n(-72 / 25.4)} 0 ${n(H * 72 / 25.4)} cm\n`
    const stack: { st: St; q: boolean }[] = [], clips = new Map<string, string>()
    let st: St = { m: [1, 0, 0, 1, 0, 0], fill: '#000', stroke: 'none', w: 1, dash: '', size: 3, bold: false, mono: false, anchor: 'start', op: 1, fop: 1, cap: '0', join: '0' }, clip = '', text: { x: number; y: number; m: M; st: St; t: string } | null = null
    const alpha = (s: St, fill: boolean) => { const f = s.op * (fill ? s.fop : 1), key = `${n(f)} ${n(s.op)}`; if (f === 1 && s.op === 1) return ''; if (!gs.has(key)) gs.set(key, `G${gs.size + 1}`); return `/${gs.get(key)} gs\n` }
    const paint = (s: St, m: M | null, body: string, closed = false) => {
      const f = s.fill !== 'none', k = s.stroke !== 'none' && s.w > 0
      if (!f && !k) return
      ops += `q ${alpha(s, f)}${m ? m.map(n).join(' ') + ' cm\n' : ''}${f ? rgb(s.fill) + ' rg ' : ''}${k ? `${rgb(s.stroke)} RG ${n(s.w)} w ${s.cap} J ${s.join} j ${s.dash ? `[${nums(s.dash).map(n).join(' ')}] 0 d ` : ''}` : ''}\n${body}${f && k ? 'B*' : f ? 'f*' : closed ? 's' : 'S'}\nQ\n`
    }
    for (const [, end, tag, raw, self, plain] of svg.matchAll(/<(\/?)([a-zA-Z]+)((?:\s+[\w:-]+\s*=\s*(?:'[^']*'|"[^"]*"))*)\s*(\/?)>|([^<]+)/g)) {
      if (plain !== undefined) { if (text) text.t += unesc(plain); continue }
      if (end) {
        if (tag === 'text' && text) {
          const parts = runs(text.t, text.st, odd), s = text.st, k = s.mono ? MONO : 1, w = parts.reduce((a, p) => a + p.w * (p.font === 'F4' ? 1 : k), 0) / 1000 * s.size
          const x = text.x - (s.anchor === 'middle' ? w / 2 : s.anchor === 'end' ? w : 0), m = text.m
          if (s.fill !== 'none' && parts.length) ops += `q ${alpha(s, true)}${m.map(n).join(' ')} cm ${rgb(s.fill)} rg BT 1 0 0 -1 ${n(x)} ${n(text.y)} Tm\n${parts.map(p => `${n(p.font === 'F4' || !s.mono ? 100 : MONO * 100)} Tz /${p.font} ${n(s.size)} Tf <${p.hex}> Tj`).join('\n')}\nET Q\n`
          text = null
        }
        if (tag === 'clipPath') clip = ''
        if (tag === 'g' || tag === 'clipPath' || tag === 'text') { const p = stack.pop(); if (p) { if (p.q) ops += 'Q\n'; st = p.st } }
        continue
      }
      const a: Record<string, string> = {}
      for (const [, k, v1, v2] of raw.matchAll(/([\w:-]+)\s*=\s*(?:'([^']*)'|"([^"]*)")/g)) a[k] = unesc(v1 ?? v2 ?? '')
      const v = (k: string, d = 0) => { const x = parseFloat(a[k] ?? ''); return Number.isFinite(x) ? x : d }
      const s: St = {
        ...st, m: transform(a.transform), fill: a.fill ?? st.fill, stroke: a.stroke ?? st.stroke, w: a['stroke-width'] === undefined ? st.w : v('stroke-width'), dash: a['stroke-dasharray'] ?? st.dash, size: a['font-size'] === undefined ? st.size : v('font-size', st.size),
        bold: a['font-weight'] === undefined ? st.bold : parseInt(a['font-weight']) >= 600 || a['font-weight'] === 'bold', mono: a['font-family'] === undefined ? st.mono : /mono|consolas|courier|menlo/i.test(a['font-family']), anchor: a['text-anchor'] ?? st.anchor,
        op: st.op * v('opacity', 1), fop: a['fill-opacity'] === undefined ? st.fop : v('fill-opacity', 1), cap: a['stroke-linecap'] ? a['stroke-linecap'] === 'round' ? '1' : '0' : st.cap, join: a['stroke-linejoin'] ? a['stroke-linejoin'] === 'round' ? '1' : '0' : st.join
      }
      const rect = () => `${n(v('x'))} ${n(v('y'))} ${n(v('width'))} ${n(v('height'))} re\n`
      if (clip) { if (tag === 'rect') clips.set(clip, rect()); else lost.add('Ausschnittsform'); continue }
      if (tag === 'svg') st = { ...s, m: [1, 0, 0, 1, 0, 0] }
      else if (tag === 'g') {
        if (self) continue
        const c = clips.get(/url\(#([^)]+)\)/.exec(a['clip-path'] ?? '')?.[1] ?? '')
        stack.push({ st, q: !!(a.transform || c) })
        if (a.transform || c) ops += `q ${c ? c + 'W n ' : ''}${a.transform ? s.m.map(n).join(' ') + ' cm' : ''}\n`
        st = s
      } else if (tag === 'clipPath') { stack.push({ st, q: false }); clip = a.id ?? '?' }
      else if (tag === 'text') { stack.push({ st, q: false }); text = { x: v('x'), y: v('y'), m: s.m, st: s, t: '' } }
      else if (tag === 'path') paint(s, a.transform ? s.m : null, pathOps(a.d ?? '', lost))
      else if (tag === 'rect') paint(s, a.transform ? s.m : null, rect())
      else if (tag === 'circle') { const x = v('cx'), y = v('cy'), r = v('r'); paint(s, a.transform ? s.m : null, `${n(x + r)} ${n(y)} m\n${arc(x + r, y, r, false, true, x - r, y)}${arc(x - r, y, r, false, true, x + r, y)}h\n`) }
      else lost.add(`Element ${tag}`)
    }
    pages.push({ w: W * 72 / 25.4, h: H * 72 / 25.4, ops: ops + 'Q' })
  }
  // Aufbau: 1 Katalog, 2 Seitenbaum, 3 … 7 Schriften, 8 Angaben, danach je Seite Blatt und Inhalt
  const font = (name: string, enc = true) => `<</Type/Font/Subtype/Type1/BaseFont/${name}${enc ? '/Encoding/WinAnsiEncoding' : ''}>>`
  const res = `<</Font<</F1 3 0 R/F2 4 0 R/F3 5 0 R/F4 6 0 R/F5 7 0 R>>${gs.size ? `/ExtGState<<${[...gs].map(([k, id]) => `/${id}<</ca ${k.split(' ')[0]}/CA ${k.split(' ')[1]}>>`).join('')}>>` : ''}>>`
  const head = [...title].map(c => c.charCodeAt(0).toString(16).padStart(4, '0')).join('')
  const obj = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${9 + 2 * i} 0 R`).join(' ')}]>>`, font('Helvetica'), font('Helvetica-Bold'), font('Courier'), font('Symbol', false), font('Courier-Bold'), `<</Title<feff${head}>/Producer(BoardLab)>>`,
    ...pages.flatMap((p, i) => [`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${n(p.w)} ${n(p.h)}]/Resources ${res}/Contents ${10 + 2 * i} 0 R>>`, `<</Length ${p.ops.length}>>\nstream\n${p.ops}\nendstream`])]
  let out = '%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n'
  const at = obj.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p }), xref = out.length
  out += `xref\n0 ${obj.length + 1}\n0000000000 65535 f \n${at.map(p => String(p).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${obj.length + 1}/Root 1 0 R/Info 8 0 R>>\nstartxref\n${xref}\n%%EOF\n`
  return { bytes: Uint8Array.from(out, c => c.charCodeAt(0) & 255), lost: [...lost, ...(odd.size ? [`${odd.size} Schriftzeichen (als „?“): ${[...odd].slice(0, 8).join(' ')}${odd.size > 8 ? ' …' : ''}`] : [])] }
}
