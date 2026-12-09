// Simulationsnetz: das, was der Löser rechnet. Knoten 0 ist Masse. Jedes Element hat die Kennung `ref` des Bauteils, aus dem es stammt
// (ein Bauteil kann mehrere Elemente haben, z. B. LED = Diode + Vorwiderstand der Sperrschicht). `meta` hält fest, woher Werte kommen
// und welche geschätzt sind – nichts wird stillschweigend angenommen.

export interface Pulse { kind: 'pulse'; v1: number; v2: number; td: number; tr: number; tf: number; pw: number; per: number }
export interface Sine { kind: 'sin'; vo: number; va: number; f: number; td: number }
export interface Dc { kind: 'dc'; v: number }
export type Wave = Dc | Pulse | Sine
export const dcWave = (v: number): Wave => ({ kind: 'dc', v })
/** Rechteck mit Frequenz f (Hz), Tastgrad duty, Pegel v1 → v2, Flanken tEdge */
export const squareWave = (v1: number, v2: number, f: number, duty = 0.5, tEdge = 1e-9, td = 0): Wave => {
  const per = 1 / f, tr = Math.min(tEdge, per * 0.01)
  return { kind: 'pulse', v1, v2, td, tr, tf: tr, pw: Math.max(0, per * duty - tr), per }
}

/** Herkunft eines Elements: Bauteil, Annahmen */
export interface Meta {
  /** Klartext, was das Element ist ("Widerstand 10 kΩ", "LED rot") */
  what?: string
  /** Parameter, die nicht aus Schaltplan oder Datenbank stammen, sondern geschätzt sind ("Vf", "Rds(on)") mit Begründung */
  est?: Record<string, string>
  /** Hilfselement (z. B. Serienwiderstand einer LED), keine eigene Fehlerliste */
  aux?: boolean
}

export type SimElem = (
  | { t: 'R'; a: number; b: number; r: number }
  | { t: 'C'; a: number; b: number; c: number }
  | { t: 'L'; a: number; b: number; l: number; rs: number }
  | { t: 'V'; a: number; b: number; wave: Wave; rs: number }
  | { t: 'I'; a: number; b: number; wave: Wave }
  | { t: 'D'; a: number; k: number; is: number; n: number; vt: number }
  | { t: 'SW'; a: number; b: number; cp: number; cn: number; ron: number; roff: number; vth: number; mode: 'ctrl' | 'closed' | 'open' | 'pwm'; f: number; duty: number; delay: number; pmos: boolean }
  | { t: 'REG'; in: number; out: number; gnd: number; vset: number; dropout: number; iq: number; eff: number; kind: 'ldo' | 'buck' | 'boost'; rout: number }
) & { ref: string; meta?: Meta }

export interface SimNetlist { nodes: string[]; elems: SimElem[] }

export const VT_DEFAULT = 0.025852

// ------------------------------------------------------------------ flache Form für den Löser (TypeScript und Rust)
export const PW = 12
export const TY = { R: 0, C: 1, L: 2, V: 3, I: 4, D: 5, SW: 6, REG: 7 } as const
export interface Compiled { ne: number; nn: number; ty: Int32Array; nd: Int32Array; par: Float64Array }

function putWave(par: Float64Array, o: number, w: Wave) {
  if (w.kind === 'dc') { par[o] = 0; par[o + 1] = w.v }
  else if (w.kind === 'pulse') { par[o] = 1; par[o + 1] = w.v1; par[o + 2] = w.v2; par[o + 3] = w.td; par[o + 4] = Math.max(w.tr, 1e-12); par[o + 5] = Math.max(w.tf, 1e-12); par[o + 6] = w.pw; par[o + 7] = w.per }
  else { par[o] = 2; par[o + 1] = w.vo; par[o + 2] = w.va; par[o + 3] = w.f; par[o + 4] = w.td }
}

export function compile(nl: SimNetlist): Compiled {
  const ne = nl.elems.length
  const ty = new Int32Array(ne), nd = new Int32Array(ne * 4), par = new Float64Array(ne * PW)
  nl.elems.forEach((e, i) => {
    const o = i * PW, q = i * 4
    switch (e.t) {
      case 'R': ty[i] = TY.R; nd[q] = e.a; nd[q + 1] = e.b; par[o] = e.r; break
      case 'C': ty[i] = TY.C; nd[q] = e.a; nd[q + 1] = e.b; par[o] = e.c; break
      case 'L': ty[i] = TY.L; nd[q] = e.a; nd[q + 1] = e.b; par[o] = e.l; par[o + 1] = e.rs; break
      case 'V': ty[i] = TY.V; nd[q] = e.a; nd[q + 1] = e.b; putWave(par, o, e.wave); par[o + 8] = e.rs; break
      case 'I': ty[i] = TY.I; nd[q] = e.a; nd[q + 1] = e.b; putWave(par, o, e.wave); break
      case 'D': ty[i] = TY.D; nd[q] = e.a; nd[q + 1] = e.k; par[o] = e.is; par[o + 1] = e.n; par[o + 2] = e.vt; break
      case 'SW':
        ty[i] = TY.SW; nd[q] = e.a; nd[q + 1] = e.b; nd[q + 2] = e.cp; nd[q + 3] = e.cn
        par[o] = e.ron; par[o + 1] = e.roff; par[o + 2] = e.vth; par[o + 3] = e.mode === 'ctrl' ? 0 : e.mode === 'closed' ? 1 : e.mode === 'open' ? 2 : 3
        par[o + 4] = e.f; par[o + 5] = e.duty; par[o + 6] = e.delay; par[o + 7] = e.pmos ? -1 : 1; break
      case 'REG':
        ty[i] = TY.REG; nd[q] = e.in; nd[q + 1] = e.out; nd[q + 2] = e.gnd
        par[o] = e.vset; par[o + 1] = e.dropout; par[o + 2] = e.iq; par[o + 3] = e.eff; par[o + 5] = e.rout; par[o + 6] = e.kind === 'ldo' ? 0 : e.kind === 'buck' ? 1 : 2; break
    }
  })
  return { ne, nn: nl.nodes.length, ty, nd, par }
}

// ------------------------------------------------------------------ Bauteiltoleranzen (Annahmen, keine Datenblattwerte)
export interface Tol { tol: number; why: string }

/** Toleranz aus dem Wert, wenn dort angegeben ("10k 1%", "100n ±5%"), sonst Annahme je Bauteilart. Alles außer der Angabe im Wert ist geschätzt. */
export function toleranceOf(e: SimElem, valueText = ''): Tol | undefined {
  const m = /(?:±|\+\/-)?\s*(\d+(?:[.,]\d+)?)\s*%/.exec(valueText)
  const given = m ? parseFloat(m[1].replace(',', '.')) / 100 : undefined
  if (given && given > 0 && given <= 0.5 && (e.t === 'R' || e.t === 'C' || e.t === 'L')) return { tol: given, why: 'Toleranz steht im Wert' }
  switch (e.t) {
    case 'R': return { tol: 0.01, why: 'geschätzt: 1 % (üblicher SMD-Widerstand der Reihen E24/E96, nicht aus dem Datenblatt)' }
    case 'C': {
      if (/C0G|NP0/i.test(valueText)) return { tol: 0.05, why: 'geschätzt: 5 % (C0G/NP0)' }
      if (/X7R|X5R|X6S|X7S|X7T/i.test(valueText)) return { tol: 0.1, why: 'geschätzt: 10 % (X5R/X7R, ohne Gleichspannungsabfall der Kapazität)' }
      return { tol: 0.2, why: 'geschätzt: 20 % (Keramik ohne Angabe oder Elko)' }
    }
    case 'L': return { tol: 0.2, why: 'geschätzt: 20 % (Speicherdrossel)' }
    case 'V': return e.rs >= 0 && e.wave.kind === 'dc' ? { tol: 0.05, why: 'geschätzt: 5 % (Einspeisung, z. B. USB-VBUS 4,75–5,25 V)' } : undefined
    case 'REG': return { tol: 0.02, why: 'geschätzt: 2 % (Referenzgenauigkeit des Reglers, nicht aus dem Datenblatt)' }
    default: return undefined
  }
}

/** Hauptwert eines Elements (zur Anzeige und zum Skalieren) */
export function valueOf(e: SimElem): number | undefined {
  switch (e.t) { case 'R': return e.r; case 'C': return e.c; case 'L': return e.l; case 'V': return e.wave.kind === 'dc' ? e.wave.v : undefined; case 'REG': return e.vset; default: return undefined }
}
/** Hauptwert mit Faktor f verändern (Kopie) */
export function scaled(e: SimElem, f: number): SimElem {
  switch (e.t) {
    case 'R': return { ...e, r: e.r * f }
    case 'C': return { ...e, c: e.c * f }
    case 'L': return { ...e, l: e.l * f }
    case 'V': return e.wave.kind === 'dc' ? { ...e, wave: { kind: 'dc', v: e.wave.v * f } } : e
    case 'REG': return { ...e, vset: e.vset * f }
    default: return e
  }
}

// ------------------------------------------------------------------ Fehler
export type FaultKind = 'open' | 'short' | 'low' | 'high'
export const FAULT_TEXT: Record<FaultKind, string> = { open: 'Unterbrechung', short: 'Kurzschluss', low: 'Wert um die Toleranz kleiner', high: 'Wert um die Toleranz größer' }
const R_SHORT = 1e-3, R_OPEN = 1e9

/** Einzelfehler an Bauteil `ref` – liefert ein neues Netz oder undefined, wenn das Bauteil diesen Fehler nicht kennt. tol: Toleranz für low/high. */
export function injectFault(nl: SimNetlist, ref: string, kind: FaultKind, tol = 0): SimNetlist | undefined {
  const idx = nl.elems.map((e, i) => e.ref === ref ? i : -1).filter(i => i >= 0)
  if (!idx.length) return undefined
  const main = idx.filter(i => !nl.elems[i].meta?.aux)
  if (!main.length) return undefined
  const elems = nl.elems.slice()
  const out: SimElem[] = []
  const drop = new Set<number>()
  for (const i of main) {
    const e = nl.elems[i]
    if (kind === 'low' || kind === 'high') {
      if (valueOf(e) === undefined || !(tol > 0)) return undefined
      elems[i] = scaled(e, kind === 'low' ? 1 - tol : 1 + tol)
    } else if (kind === 'open') {
      switch (e.t) {
        case 'R': elems[i] = { ...e, r: R_OPEN }; break
        case 'C': drop.add(i); break
        case 'L': drop.add(i); break
        case 'D': drop.add(i); break
        case 'V': drop.add(i); break
        case 'I': drop.add(i); break
        case 'SW': elems[i] = { ...e, mode: 'open' }; break
        case 'REG': drop.add(i); break
      }
    } else {
      switch (e.t) {
        case 'R': case 'C': case 'L': drop.add(i); out.push({ t: 'R', ref: e.ref, a: e.a, b: e.b, r: R_SHORT, meta: { what: 'Kurzschluss', aux: true } }); break
        case 'D': drop.add(i); out.push({ t: 'R', ref: e.ref, a: e.a, b: e.k, r: R_SHORT, meta: { what: 'Kurzschluss', aux: true } }); break
        case 'SW': elems[i] = { ...e, mode: 'closed' }; break
        case 'V': out.push({ t: 'R', ref: e.ref, a: e.a, b: e.b, r: R_SHORT, meta: { what: 'Kurzschluss', aux: true } }); break
        case 'I': out.push({ t: 'R', ref: e.ref, a: e.a, b: e.b, r: R_SHORT, meta: { what: 'Kurzschluss', aux: true } }); break
        case 'REG': out.push({ t: 'R', ref: e.ref, a: e.in, b: e.out, r: R_SHORT, meta: { what: 'Durchgangsschluss Eingang–Ausgang', aux: true } }); break
      }
    }
  }
  return { nodes: nl.nodes, elems: [...elems.filter((_, i) => !drop.has(i)), ...out] }
}

/** Fehlerarten, die ein Bauteil kennt (alle Elemente des Bauteils zusammen) */
export function faultsFor(nl: SimNetlist, ref: string, tol: number): FaultKind[] {
  const main = nl.elems.filter(e => e.ref === ref && !e.meta?.aux)
  if (!main.length) return []
  const res: FaultKind[] = ['open', 'short']
  if (tol > 0 && main.some(e => valueOf(e) !== undefined)) res.push('low', 'high')
  return res
}

// ------------------------------------------------------------------ SPICE-Export (Text, ngspice-kompatibel – nicht mit ngspice geprüft)
const sp = (v: number) => (Number.isFinite(v) ? String(+v.toPrecision(9)) : '0')
const spWave = (w: Wave) => w.kind === 'dc' ? `DC ${sp(w.v)}`
  : w.kind === 'pulse' ? `PULSE(${sp(w.v1)} ${sp(w.v2)} ${sp(w.td)} ${sp(w.tr)} ${sp(w.tf)} ${sp(w.pw)} ${sp(w.per)})`
  : `SIN(${sp(w.vo)} ${sp(w.va)} ${sp(w.f)} ${sp(w.td)})`
const safe = (s: string) => s.replace(/[^A-Za-z0-9_]/g, '_')

/** Netzliste im SPICE-Format (.cir). Knotennamen = Netznamen (Sonderzeichen → _). Regler als Verhaltensquellen. */
export function toSpice(nl: SimNetlist, o: { title?: string; tstop?: number; tstep?: number; probes?: string[] } = {}): string {
  const nodeName = (i: number) => i === 0 ? '0' : 'n_' + safe(nl.nodes[i])
  const L: string[] = [`* ${o.title ?? 'BoardLab Simulationsnetz'}`, '* Erzeugt von BoardLab (Modell, kein Ersatz für Messung). Geschätzte Werte sind in den Kommentaren genannt.', '* Hinweis: mit ngspice nicht geprüft; Regler als Verhaltensquellen (B-Quellen), Eingangsstrom nur als Näherung.']
  const models: string[] = []
  const used = new Set<string>()
  const name = (prefix: string, ref: string) => { const r = safe(ref); const base = r.toUpperCase().startsWith(prefix) ? r : prefix + '_' + r; let n = base; let k = 1; while (used.has(n.toUpperCase())) n = base + '_' + k++; used.add(n.toUpperCase()); return n }
  nl.elems.forEach((e, i) => {
    const est = e.meta?.est && Object.keys(e.meta.est).length ? '  ; geschätzt: ' + Object.keys(e.meta.est).join(', ') : ''
    switch (e.t) {
      case 'R': L.push(`${name('R', e.ref)} ${nodeName(e.a)} ${nodeName(e.b)} ${sp(e.r)}${est}`); break
      case 'C': L.push(`${name('C', e.ref)} ${nodeName(e.a)} ${nodeName(e.b)} ${sp(e.c)}${est}`); break
      case 'L': {
        const n = name('L', e.ref)
        if (e.rs > 0) { L.push(`${n} ${nodeName(e.a)} ${n}_x ${sp(e.l)}`, `R_${n}_s ${n}_x ${nodeName(e.b)} ${sp(e.rs)}${est}`) } else L.push(`${n} ${nodeName(e.a)} ${nodeName(e.b)} ${sp(e.l)}${est}`)
        break
      }
      case 'V': {
        const n = name('V', e.ref)
        if (e.rs > 0) { L.push(`${n} ${n}_x ${nodeName(e.b)} ${spWave(e.wave)}`, `R_${n}_i ${nodeName(e.a)} ${n}_x ${sp(e.rs)}${est}`) } else L.push(`${n} ${nodeName(e.a)} ${nodeName(e.b)} ${spWave(e.wave)}${est}`)
        break
      }
      case 'I': L.push(`${name('I', e.ref)} ${nodeName(e.a)} ${nodeName(e.b)} ${spWave(e.wave)}${est}`); break
      case 'D': { const m = `D_${i}`; models.push(`.model ${m} D(Is=${sp(e.is)} N=${sp(e.n)})`); L.push(`${name('D', e.ref)} ${nodeName(e.a)} ${nodeName(e.k)} ${m}${est}`); break }
      case 'SW': {
        const m = `SW_${i}`
        const n = name('S', e.ref)
        if (e.mode === 'ctrl') {
          // gesteuerter Schalter: Schwelle vth; für P-Kanal Steueranschlüsse vertauschen
          models.push(`.model ${m} SW(Ron=${sp(e.ron)} Roff=${sp(e.roff)} Vt=${sp(e.vth)} Vh=0)`)
          L.push(`${n} ${nodeName(e.a)} ${nodeName(e.b)} ${e.pmos ? nodeName(e.cn) + ' ' + nodeName(e.cp) : nodeName(e.cp) + ' ' + nodeName(e.cn)} ${m}${est}`)
        } else {
          const ctrl = `${n}_c`
          models.push(`.model ${m} SW(Ron=${sp(e.ron)} Roff=${sp(e.roff)} Vt=0.5 Vh=0)`)
          const w = e.mode === 'closed' ? 'DC 1' : e.mode === 'open' ? 'DC 0' : `PULSE(0 1 ${sp(e.delay)} 1n 1n ${sp(Math.max(0, e.duty / e.f - 1e-9))} ${sp(1 / e.f)})`
          L.push(`V_${ctrl} ${ctrl} 0 ${w}`, `${n} ${nodeName(e.a)} ${nodeName(e.b)} ${ctrl} 0 ${m}${est}`)
        }
        break
      }
      case 'REG': {
        const n = name('B', e.ref)
        const vin = `(V(${nodeName(e.in)})-V(${nodeName(e.gnd)}))`
        const v = e.kind === 'boost' ? `{${sp(e.vset)}}` : `{min(${sp(e.vset)}, max(${vin}-${sp(e.dropout)}, 0))}`
        L.push(`* Regler ${e.ref} (${e.kind === 'ldo' ? 'Linearregler' : e.kind === 'buck' ? 'Schaltregler abwärts' : 'Aufwärtswandler'}): ideale Ausgangsquelle mit ${sp(e.rout)} Ω Innenwiderstand${est}`)
        L.push(`${n} ${n}_x ${nodeName(e.gnd)} V=${v}`, `R_${n}_o ${n}_x ${nodeName(e.out)} ${sp(e.rout)}`)
        // Eingangsstrom: Linearregler = Ausgangsstrom + Ruhestrom; Schaltregler über Wirkungsgrad (Näherung)
        const k = e.kind === 'ldo' ? '1' : `${sp(e.vset)}/(${sp(e.eff)}*max(${vin},0.5))`
        L.push(`G_${n}_in ${nodeName(e.in)} ${nodeName(e.gnd)} value={-I(${n})*${k}+${sp(e.iq)}}`)
        break
      }
    }
  })
  L.push(...models)
  if (o.tstop) L.push(`.tran ${sp(o.tstep ?? o.tstop / 500)} ${sp(o.tstop)}`)
  else L.push('.op')
  if (o.probes?.length) L.push(`.print ${o.tstop ? 'tran' : 'op'} ${o.probes.map(p => `V(n_${safe(p)})`).join(' ')}`)
  L.push('.end')
  return L.join('\n') + '\n'
}
