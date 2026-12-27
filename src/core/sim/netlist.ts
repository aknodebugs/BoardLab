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
  /** Das Bauteil arbeitet im Mittelwertmodell eines Schaltreglers mit: Strom und Verlust dieses Elements sind nicht die wirklichen (Klartext, was stattdessen gilt) */
  inside?: string
}

export type SimElem = (
  | { t: 'R'; a: number; b: number; r: number }
  /** esr: Serienwiderstand; u0/un: Kapazitätsverlust bei Gleichspannung, C(U) = C / (1 + (U/u0)^un) */
  | { t: 'C'; a: number; b: number; c: number; esr?: number; u0?: number; un?: number }
  /** is: Sättigungsparameter in A, Ld(i) = L / (1 + (i/is)²)^1,5 dazu 1 % Luftspule (30 % Verlust bei i = 0,522·is) */
  | { t: 'L'; a: number; b: number; l: number; rs: number; is?: number }
  | { t: 'V'; a: number; b: number; wave: Wave; rs: number }
  | { t: 'I'; a: number; b: number; wave: Wave }
  /** rs: Bahnwiderstand; bv/ibv/nvz: Durchbruch, Strom ibv bei −bv, Zuwachs um den Faktor e je nvz Volt */
  | { t: 'D'; a: number; k: number; is: number; n: number; vt: number; rs?: number; bv?: number; ibv?: number; nvz?: number }
  | { t: 'SW'; a: number; b: number; cp: number; cn: number; ron: number; roff: number; vth: number; mode: 'ctrl' | 'closed' | 'open' | 'pwm'; f: number; duty: number; delay: number; pmos: boolean; /** öffnet erst bei vth − hyst (Relais) */ hyst?: number }
  | { t: 'REG'; in: number; out: number; gnd: number; vset: number; dropout: number; iq: number; eff: number; kind: 'ldo' | 'buck' | 'boost'; rout: number
      /** Durchlasswiderstand (Abfall je Ampere), Strombegrenzung (A), Anlaufzeit (s), Einschaltschwelle am Eingang mit Hysterese (V) */
      rdrop?: number; ilim?: number; /** Rückregelung: Strom bei kurzgeschlossenem Ausgang; dazwischen fällt die Grenze geradlinig mit der Ausgangsspannung */ isc?: number; tss?: number; uvlo?: number; uvhyst?: number
      /** Rückführung: Der Regler stellt den Ausgang so, dass Knoten fb auf vref liegt (vset ist dann nur der Nennwert) */
      vref?: number; fb?: number; /** Freigabepin: Knoten und Schwelle */ en?: number; ven?: number }
  /** MOSFET a = Drain, b = Source, g = Gate: I = k·((Ugs−vt0)·Uds − Uds²/2)·(1+λ·Uds), unter der Schwelle exponentiell mit nvt; Beträge, pmos kehrt um */
  | { t: 'M'; a: number; b: number; g: number; k: number; vt0: number; lambda: number; nvt: number; pmos: boolean }
  /** Bipolartransistor a = Kollektor, b = Emitter, g = Basis: Transportmodell mit Early-Spannung vaf und Stromrückgang ikf (0 = ohne) */
  | { t: 'Q'; a: number; b: number; g: number; is: number; bf: number; br: number; vaf: number; ikf: number; vt: number; pnp: boolean }
  /** gesteuerte Stromquelle mit Begrenzung: I(a→b) = lim · tanh(gm·U(cp,cn)/lim); mit cp = a, cn = b eine Konstantstromlast */
  | { t: 'G'; a: number; b: number; cp: number; cn: number; gm: number; lim: number }
  /** Operationsverstärker/Komparator: a = Ausgang, b = negative, vcc = positive Versorgung, cp/cn = Eingänge; hi/lo = Abstand zu den Versorgungen (V); oc: Ausgang zieht nur nach unten, U_sat-Maß vs */
  | { t: 'OP'; a: number; b: number; cp: number; cn: number; vcc: number; a0: number; gbw: number; sr: number; rout: number; hi: number; lo: number; isrc: number; isink: number; oc?: boolean; vs?: number
      /** Senke nahe der negativen Versorgung: bis vk Volt nur isl Ampere, darüber mit gs A/V bis isink (LM358) */ isl?: number; vk?: number; gs?: number }
  /** Optokoppler: a/b = Kollektor/Emitter, cp/cn = Anode/Kathode der LED; Ic = ctr·I_LED·tanh(Uce/vs) */
  | { t: 'OC'; a: number; b: number; cp: number; cn: number; is: number; n: number; vt: number; ctr: number; vs: number }
) & { ref: string; meta?: Meta }

export interface SimNetlist { nodes: string[]; elems: SimElem[] }

export const VT_DEFAULT = 0.025852

// ------------------------------------------------------------------ flache Form für den Löser (TypeScript und Rust)
export const PW = 16
export const TY = { R: 0, C: 1, L: 2, V: 3, I: 4, D: 5, SW: 6, REG: 7, M: 8, Q: 9, G: 10, OP: 11, OC: 12 } as const
const TWO_PI = 6.283185307179586
export interface Compiled { ne: number; nn: number; ty: Int32Array; nd: Int32Array; par: Float64Array }

function putWave(par: Float64Array, o: number, w: Wave) {
  if (w.kind === 'dc') { par[o] = 0; par[o + 1] = w.v }
  else if (w.kind === 'pulse') { par[o] = 1; par[o + 1] = w.v1; par[o + 2] = w.v2; par[o + 3] = w.td; par[o + 4] = Math.max(w.tr, 1e-12); par[o + 5] = Math.max(w.tf, 1e-12); par[o + 6] = w.pw; par[o + 7] = w.per }
  else { par[o] = 2; par[o + 1] = w.vo; par[o + 2] = w.va; par[o + 3] = w.f; par[o + 4] = w.td }
}

export function compile(nl: SimNetlist): Compiled {
  const ne = nl.elems.length
  const ty = new Int32Array(ne), nd = new Int32Array(ne * 4), par = new Float64Array(ne * PW)
  // unbekannter Knoten = −1: der Löser weist das Netz zurück, statt den Anschluss still auf Masse zu legen
  const idx = (n: number) => Number.isInteger(n) ? n : -1
  nl.elems.forEach((e, i) => {
    const o = i * PW, q = i * 4
    switch (e.t) {
      case 'R': ty[i] = TY.R; nd[q] = idx(e.a); nd[q + 1] = idx(e.b); par[o] = e.r; break
      case 'C': ty[i] = TY.C; nd[q] = idx(e.a); nd[q + 1] = idx(e.b); par[o] = e.c; par[o + 1] = e.esr ?? 0; par[o + 2] = e.u0 ?? 0; par[o + 3] = e.un ?? 0; break
      case 'L': ty[i] = TY.L; nd[q] = idx(e.a); nd[q + 1] = idx(e.b); par[o] = e.l; par[o + 1] = e.rs; par[o + 2] = e.is ?? 0; break
      case 'V': ty[i] = TY.V; nd[q] = idx(e.a); nd[q + 1] = idx(e.b); putWave(par, o, e.wave); par[o + 8] = e.rs; break
      case 'I': ty[i] = TY.I; nd[q] = idx(e.a); nd[q + 1] = idx(e.b); putWave(par, o, e.wave); break
      case 'D': ty[i] = TY.D; nd[q] = idx(e.a); nd[q + 1] = idx(e.k); par[o] = e.is; par[o + 1] = e.n; par[o + 2] = e.vt; par[o + 3] = e.rs ?? 0; par[o + 4] = e.bv ?? 0; par[o + 5] = e.nvz ?? 0; par[o + 6] = e.ibv ?? 0; break
      case 'SW':
        ty[i] = TY.SW; nd[q] = idx(e.a); nd[q + 1] = idx(e.b); nd[q + 2] = idx(e.cp); nd[q + 3] = idx(e.cn)
        par[o] = e.ron; par[o + 1] = e.roff; par[o + 2] = e.vth; par[o + 3] = e.mode === 'ctrl' ? 0 : e.mode === 'closed' ? 1 : e.mode === 'open' ? 2 : 3
        par[o + 4] = e.f; par[o + 5] = e.duty; par[o + 6] = e.delay; par[o + 7] = e.pmos ? -1 : 1; par[o + 8] = e.hyst ?? 0; break
      case 'REG':
        ty[i] = TY.REG; nd[q] = idx(e.in); nd[q + 1] = idx(e.out); nd[q + 2] = idx(e.gnd)
        par[o] = e.vset; par[o + 1] = e.dropout; par[o + 2] = e.iq; par[o + 3] = e.eff; par[o + 5] = e.rout; par[o + 6] = e.kind === 'ldo' ? 0 : e.kind === 'buck' ? 1 : 2
        par[o + 4] = e.rdrop ?? 0; par[o + 7] = e.ilim ?? 0; par[o + 8] = e.tss ?? 0; par[o + 9] = e.uvlo ?? 0.3; par[o + 10] = e.uvhyst ?? 0
        par[o + 11] = e.vref ?? 0; par[o + 12] = e.vref ? idx(e.fb ?? -1) : 0; par[o + 13] = e.en === undefined ? -1 : Number.isInteger(e.en) && e.en >= 0 ? e.en : -2; par[o + 14] = e.ven ?? 0; par[o + 15] = e.isc && e.ilim ? e.isc : 0; break
      case 'M': ty[i] = TY.M; nd[q] = idx(e.a); nd[q + 1] = idx(e.b); nd[q + 2] = idx(e.g); par[o] = e.k; par[o + 1] = e.vt0; par[o + 2] = e.lambda; par[o + 3] = e.nvt; par[o + 4] = e.pmos ? -1 : 1; break
      case 'Q': ty[i] = TY.Q; nd[q] = idx(e.a); nd[q + 1] = idx(e.b); nd[q + 2] = idx(e.g); par[o] = e.is; par[o + 1] = e.bf; par[o + 2] = e.br; par[o + 3] = e.vaf; par[o + 4] = e.ikf; par[o + 5] = e.pnp ? -1 : 1; par[o + 6] = e.vt; break
      case 'G': ty[i] = TY.G; nd[q] = idx(e.a); nd[q + 1] = idx(e.b); nd[q + 2] = idx(e.cp); nd[q + 3] = idx(e.cn); par[o] = e.gm; par[o + 1] = e.lim; break
      case 'OP':
        ty[i] = TY.OP; nd[q] = idx(e.a); nd[q + 1] = idx(e.b); nd[q + 2] = idx(e.cp); nd[q + 3] = idx(e.cn); par[o] = idx(e.vcc)
        par[o + 1] = e.a0; par[o + 2] = TWO_PI * e.gbw; par[o + 3] = e.sr; par[o + 4] = e.rout; par[o + 5] = e.hi; par[o + 6] = e.lo; par[o + 7] = e.isrc; par[o + 8] = e.isink; par[o + 9] = e.oc ? 1 : 0; par[o + 10] = e.vs ?? 0; par[o + 11] = e.isl ?? 0; par[o + 12] = e.vk ?? 0; par[o + 13] = e.gs ?? 0; break
      case 'OC': ty[i] = TY.OC; nd[q] = idx(e.a); nd[q + 1] = idx(e.b); nd[q + 2] = idx(e.cp); nd[q + 3] = idx(e.cn); par[o] = e.is; par[o + 1] = e.n; par[o + 2] = e.vt; par[o + 3] = e.ctr; par[o + 4] = e.vs; break
    }
  })
  return { ne, nn: nl.nodes.length, ty, nd, par }
}

/** Was an den Eingaben unbrauchbar ist, je Bauteil in Klartext (leer = in Ordnung). Die Grenzen sind die des Lösers (engine.ts, parOk). */
export function checkNetlist(nl: SimNetlist): string[] {
  const out: string[] = []
  const nn = nl.nodes.length
  const bad = (e: SimElem, what: string) => out.push(`${e.ref}: ${what}`)
  const neg = (e: SimElem, v: number, what: string) => { if (!(Number.isFinite(v) && v >= 0)) bad(e, `${what} fehlt oder ist negativ`) }
  const pos = (e: SimElem, v: number, what: string) => { if (!(Number.isFinite(v) && v > 0)) bad(e, `${what} fehlt oder ist nicht größer als 0`) }
  for (const e of nl.elems) {
    const nodes = e.t === 'D' ? [e.a, e.k] : e.t === 'REG' ? [e.in, e.out, e.gnd, ...(e.vref ? [e.fb ?? -1] : []), ...(e.en !== undefined ? [e.en] : [])] : e.t === 'M' || e.t === 'Q' ? [e.a, e.b, e.g]
      : e.t === 'OP' ? [e.a, e.b, e.cp, e.cn, e.vcc] : 'cp' in e ? [e.a, e.b, e.cp, e.cn] : [e.a, e.b]
    if (nodes.some(n => !Number.isInteger(n) || n < 0 || n >= nn)) bad(e, 'Anschluss an einem unbekannten Netz')
    switch (e.t) {
      case 'R': neg(e, e.r, 'Widerstand'); break
      case 'C': neg(e, e.c, 'Kapazität'); neg(e, e.esr ?? 0, 'Serienwiderstand'); neg(e, e.u0 ?? 0, 'Kennwert des Kapazitätsverlusts'); neg(e, e.un ?? 0, 'Kennwert des Kapazitätsverlusts'); break
      case 'L': neg(e, e.l, 'Induktivität'); neg(e, e.rs, 'Gleichstromwiderstand'); neg(e, e.is ?? 0, 'Sättigungsstrom'); break
      case 'D': pos(e, e.is, 'Sättigungsstrom'); pos(e, e.n * e.vt, 'Idealitätsfaktor'); neg(e, e.rs ?? 0, 'Bahnwiderstand'); neg(e, e.bv ?? 0, 'Durchbruchspannung'); if (e.bv) { pos(e, e.ibv ?? 0, 'Strom im Durchbruch'); pos(e, e.nvz ?? 0, 'Steilheit im Durchbruch') } break
      case 'SW': neg(e, e.ron, 'Einschaltwiderstand'); pos(e, e.roff, 'Sperrwiderstand')
        if (!Number.isFinite(e.vth)) bad(e, 'Schwellspannung fehlt')
        if (e.mode === 'pwm') { pos(e, e.f, 'Taktfrequenz'); if (!(e.duty >= 0 && e.duty <= 1)) bad(e, 'Tastgrad liegt nicht zwischen 0 und 1') }
        break
      case 'REG': neg(e, e.vset, 'Ausgangsspannung'); neg(e, e.dropout, 'Eingangs-Ausgangs-Differenz'); pos(e, e.eff, 'Wirkungsgrad'); neg(e, e.rout, 'Ausgangswiderstand'); if (!Number.isFinite(e.iq)) bad(e, 'Ruhestrom fehlt')
        for (const [v, w] of [[e.rdrop, 'Durchlasswiderstand'], [e.ilim, 'Strombegrenzung'], [e.tss, 'Anlaufzeit'], [e.uvlo, 'Einschaltschwelle'], [e.uvhyst, 'Hysterese der Einschaltschwelle'], [e.vref, 'Referenzspannung']] as [number | undefined, string][]) neg(e, v ?? 0, w)
        if (e.vref) pos(e, e.vset, 'Ausgangsspannung')
        break
      case 'M': pos(e, e.k, 'Steilheit'); pos(e, e.nvt, 'Unterschwellwert'); neg(e, e.lambda, 'Kanallängenmodulation'); if (!Number.isFinite(e.vt0)) bad(e, 'Schwellspannung fehlt'); break
      case 'Q': pos(e, e.is, 'Sättigungsstrom'); pos(e, e.bf, 'Stromverstärkung'); pos(e, e.br, 'Rückwärtsverstärkung'); pos(e, e.vt, 'Temperaturspannung'); neg(e, e.vaf, 'Early-Spannung'); neg(e, e.ikf, 'Kniestrom'); break
      case 'G': pos(e, e.gm, 'Steilheit'); pos(e, e.lim, 'Laststrom'); break
      case 'OP': for (const [v, w] of [[e.a0, 'Leerlaufverstärkung'], [e.gbw, 'Verstärkungs-Bandbreite-Produkt'], [e.sr, 'Anstiegsgeschwindigkeit'], [e.isrc, 'Ausgangsstrom'], [e.isink, 'Ausgangsstrom'], ...(e.oc ? [[e.vs, 'Sättigungsspannung']] : [])] as [number | undefined, string][]) pos(e, v ?? 0, w)
        neg(e, e.rout, 'Ausgangswiderstand'); neg(e, e.hi, 'Abstand zur positiven Versorgung'); neg(e, e.lo, 'Abstand zur negativen Versorgung'); break
      case 'OC': pos(e, e.is, 'Sättigungsstrom'); pos(e, e.n * e.vt, 'Idealitätsfaktor'); neg(e, e.ctr, 'Übertragungsverhältnis'); pos(e, e.vs, 'Sättigungsspannung'); break
      case 'V': case 'I': {
        if (e.t === 'V') neg(e, e.rs, 'Innenwiderstand')
        const w = e.wave
        const v = w.kind === 'dc' ? [w.v] : w.kind === 'pulse' ? [w.v1, w.v2, w.td, w.tr, w.tf, w.pw, w.per] : [w.vo, w.va, w.f, w.td]
        if (v.some(x => !Number.isFinite(x)) || (w.kind === 'pulse' && (w.pw < 0 || w.per < 0)) || (w.kind === 'sin' && w.f < 0)) bad(e, 'Quellenwerte unvollständig oder negativ')
      }
    }
  }
  return out
}

// ------------------------------------------------------------------ Bauteiltoleranzen (Annahmen, keine Datenblattwerte)
export interface Tol { tol: number; why: string }

/** Toleranz aus dem Wert, wenn dort angegeben ("10k 1%", "100n ±5%"), sonst Annahme je Bauteilart. Alles außer der Angabe im Wert ist geschätzt. */
export function toleranceOf(e: SimElem, valueText = ''): Tol | undefined {
  const m = /(?:±|\+\/-)?\s*(\d+(?:[.,]\d+)?)\s*%/.exec(valueText)
  const given = m ? parseFloat(m[1].replace(',', '.')) / 100 : undefined
  if (given && given > 0 && given <= 0.5 && (e.t === 'R' || e.t === 'C' || e.t === 'L')) return { tol: given, why: 'Toleranz steht im Wert' }
  // Im Netz steht jeder ohmsche Zweig als R: Nur echte Widerstände streuen um 1 %
  const what = e.t === 'R' ? e.meta?.what ?? '' : ''
  // vorgegebene Last, geschlossene Brücke, eingestelltes Potentiometer (beide Hälften ändern sich gemeinsam): keine Streuung
  if (e.t === 'R' && (e.ref.startsWith('Last ') || /^(Brücke|Verbindung|Netzverbinder|Potentiometer|Schleifer|Kurzschluss|Unterbrechung)/.test(what))) return undefined
  if (/^(Sicherung|Ferrit)/.test(what)) return { tol: 0.5, why: `geschätzt: 50 % (Widerstand ${what.startsWith('S') ? 'der Sicherung' : 'des Ferrits'} ist selbst nur geschätzt, schwankt mit Bauform und Temperatur)` }
  if (/^(Kontakt|Ader)/.test(what)) return { tol: 0.5, why: 'geschätzt: 50 % (Widerstand der Verbindung zwischen den Platinen ist selbst nur geschätzt)' }
  if (/^Temperaturfühler/.test(what)) return { tol: 0.05, why: 'geschätzt: 5 % (Nennwert eines NTC bei 25 °C; die Temperatur selbst ist nicht berücksichtigt)' }
  if (/^Relais|spule/i.test(what)) return { tol: 0.1, why: 'geschätzt: 10 % (Spulenwiderstand)' }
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
    case 'REG': return { ...e, vset: e.vset * f, ...(e.vref ? { vref: e.vref * f } : {}) }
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
      if (!(tol > 0)) return undefined
      if (valueOf(e) === undefined) continue // gemischtes Bauteil: nur die Elemente mit Wert ändern (wie faultsFor)
      elems[i] = scaled(e, kind === 'low' ? 1 - tol : 1 + tol)
    } else if (kind === 'open') {
      // 1 GΩ statt weglassen: so bleibt der Strom durch das Bauteil messbar (er ist dann 0)
      const [x, y] = e.t === 'D' ? [e.a, e.k] : e.t === 'REG' ? [e.in, e.out] : [e.a, e.b]
      elems[i] = e.t === 'SW' ? { ...e, mode: 'open' } : { t: 'R', ref: e.ref, a: x, b: y, r: R_OPEN, meta: { what: 'Unterbrechung' } }
    } else {
      switch (e.t) {
        case 'R': case 'C': case 'L': case 'M': case 'Q': case 'G': case 'OP': case 'OC': drop.add(i); out.push({ t: 'R', ref: e.ref, a: e.a, b: e.b, r: R_SHORT, meta: { what: 'Kurzschluss' } }); break
        case 'D': drop.add(i); out.push({ t: 'R', ref: e.ref, a: e.a, b: e.k, r: R_SHORT, meta: { what: 'Kurzschluss' } }); break
        case 'SW': elems[i] = { ...e, mode: 'closed' }; break
        case 'V': out.push({ t: 'R', ref: e.ref, a: e.a, b: e.b, r: R_SHORT, meta: { what: 'Kurzschluss', aux: true } }); break
        case 'I': out.push({ t: 'R', ref: e.ref, a: e.a, b: e.b, r: R_SHORT, meta: { what: 'Kurzschluss', aux: true } }); break
        case 'REG': out.push({ t: 'R', ref: e.ref, a: e.in, b: e.out, r: R_SHORT, meta: { what: 'Durchgangsschluss Eingang–Ausgang', aux: true } }); break
      }
    }
  }
  if ((kind === 'low' || kind === 'high') && main.every(i => elems[i] === nl.elems[i])) return undefined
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

// ------------------------------------------------------------------ SPICE-Export (Text; örtlich mit einem SPICE gegengerechnet, siehe tests/simModels.ts)
const sp = (v: number) => (Number.isFinite(v) ? String(+v.toPrecision(9)) : '0')
const spWave = (w: Wave) => w.kind === 'dc' ? `DC ${sp(w.v)}`
  : w.kind === 'pulse' ? `PULSE(${sp(w.v1)} ${sp(w.v2)} ${sp(w.td)} ${sp(w.tr)} ${sp(w.tf)} ${sp(w.pw)} ${sp(w.per)})`
  : `SIN(${sp(w.vo)} ${sp(w.va)} ${sp(w.f)} ${sp(w.td)})`
const safe = (s: string) => s.replace(/[^A-Za-z0-9_]/g, '_')

/** Netzliste im SPICE-Format (.cir). Knotennamen = Netznamen (Sonderzeichen → _). Regler als Verhaltensquellen. */
export function toSpice(nl: SimNetlist, o: { title?: string; tstop?: number; tstep?: number; probes?: string[] } = {}): string {
  // Sonderzeichen werden zu _; „+5V“ und „−5V“ dürfen dabei nicht zu einem Knoten verschmelzen
  const names = ['0'], taken = new Set(['0'])
  for (let i = 1; i < nl.nodes.length; i++) { const base = 'n_' + safe(nl.nodes[i]); let n = base, k = 2; while (taken.has(n.toUpperCase())) n = `${base}_${k++}`; taken.add(n.toUpperCase()); names.push(n) }
  const nodeName = (i: number) => names[i]
  const L: string[] = [`* ${(o.title || 'BoardLab Simulationsnetz').replace(/[\r\n]+/g, ' ')}`, '* Erzeugt von BoardLab (Modell, kein Ersatz für Messung). Geschätzte Werte sind in den Kommentaren genannt.', '* Geschrieben fuer ngspice und LTspice: Kommentare am Zeilenende mit ;, keine Klammerausdruecke, Funktionen nur in B-Quellen.', '* Regler sind Verhaltensquellen (B-Quellen); eine nahezu ideale Diode am Ausgang laesst wie in BoardLab keinen Rueckstrom zu.', '.temp 26.85', '.options tnom=26.85']
  const models: string[] = []
  const used = new Set<string>()
  const name = (prefix: string, ref: string) => { const r = safe(ref); const base = r.toUpperCase().startsWith(prefix) ? r : prefix + '_' + r; let n = base; let k = 1; while (used.has(n.toUpperCase())) n = base + '_' + k++; used.add(n.toUpperCase()); return n }
  nl.elems.forEach((e, i) => {
    const est = e.meta?.est && Object.keys(e.meta.est).length ? '  ; geschätzt: ' + Object.keys(e.meta.est).join(', ') : ''
    const ron = e.t === 'SW' ? Math.max(e.ron, 1e-6) : 0 // 0 Ohm lehnen SPICE-Programme ab oder ersetzen sie durch einen eigenen Wert
    switch (e.t) {
      case 'R': L.push(`${name('R', e.ref)} ${nodeName(e.a)} ${nodeName(e.b)} ${sp(Math.max(e.r, 1e-6))}${est}`); break
      case 'C': {
        const n = name('C', e.ref)
        if (e.u0) L.push(`* ${n}: Kapazitaetsverlust bei Gleichspannung nicht uebernommen, C(U) = C0/(1+(U/${sp(e.u0)})^${sp(e.un ?? 1)})`)
        if (e.esr) L.push(`${n} ${nodeName(e.a)} ${n}_x ${sp(e.c)}`, `R_${n}_esr ${n}_x ${nodeName(e.b)} ${sp(e.esr)}${est}`); else L.push(`${n} ${nodeName(e.a)} ${nodeName(e.b)} ${sp(e.c)}${est}`)
        break
      }
      case 'L': {
        const n = name('L', e.ref)
        if (e.is) L.push(`* ${n}: Saettigung nicht uebernommen, Ld(I) = L/(1+(I/${sp(e.is)})^2)^1.5`)
        if (e.rs > 0) { L.push(`${n} ${nodeName(e.a)} ${n}_x ${sp(e.l)}`, `R_${n}_s ${n}_x ${nodeName(e.b)} ${sp(e.rs)}${est}`) } else L.push(`${n} ${nodeName(e.a)} ${nodeName(e.b)} ${sp(e.l)}${est}`)
        break
      }
      case 'V': {
        const n = name('V', e.ref)
        if (e.rs > 0) { L.push(`${n} ${n}_x ${nodeName(e.b)} ${spWave(e.wave)}`, `R_${n}_i ${nodeName(e.a)} ${n}_x ${sp(e.rs)}${est}`) } else L.push(`${n} ${nodeName(e.a)} ${nodeName(e.b)} ${spWave(e.wave)}${est}`)
        break
      }
      case 'I': L.push(`${name('I', e.ref)} ${nodeName(e.a)} ${nodeName(e.b)} ${spWave(e.wave)}${est}`); break
      case 'D': { const m = `D_${i}`; models.push(`.model ${m} D(Is=${sp(e.is)} N=${sp(e.n * e.vt / VT_DEFAULT)}${e.rs ? ` Rs=${sp(e.rs)}` : ''}${e.bv ? ` Bv=${sp(e.bv)} Ibv=${sp(e.ibv ?? 1e-3)} Nbv=${sp((e.nvz ?? 0.026) / e.vt)}` : ''})`); L.push(`${name('D', e.ref)} ${nodeName(e.a)} ${nodeName(e.k)} ${m}${est}`); break }
      case 'SW': {
        const m = `SW_${i}`
        const n = name('S', e.ref)
        if (e.mode === 'ctrl') {
          // gesteuerter Schalter: Schwelle vth; für P-Kanal Steueranschlüsse vertauschen
          models.push(`.model ${m} SW(Ron=${sp(ron)} Roff=${sp(e.roff)} Vt=${sp(e.vth - (e.hyst ?? 0) / 2)} Vh=${sp((e.hyst ?? 0) / 2)})`)
          L.push(`${n} ${nodeName(e.a)} ${nodeName(e.b)} ${e.pmos ? nodeName(e.cn) + ' ' + nodeName(e.cp) : nodeName(e.cp) + ' ' + nodeName(e.cn)} ${m}${est}`)
        } else {
          const ctrl = `${n}_c`
          models.push(`.model ${m} SW(Ron=${sp(ron)} Roff=${sp(e.roff)} Vt=0.5 Vh=0)`)
          // Flanke 1 ns, bei schnellem Takt ein Hundertstel der Periode; geschaltet wird in der Flankenmitte
          const tr = Math.min(1e-9, 0.01 / Math.max(e.f, 1e-3))
          const w = e.mode === 'closed' ? 'DC 1' : e.mode === 'open' ? 'DC 0' : `PULSE(0 1 ${sp(e.delay)} ${sp(tr)} ${sp(tr)} ${sp(Math.max(0, e.duty / e.f - tr))} ${sp(1 / e.f)})`
          L.push(`V_${ctrl} ${ctrl} 0 ${w}`, `${n} ${nodeName(e.a)} ${nodeName(e.b)} ${ctrl} 0 ${m}${est}`)
        }
        break
      }
      // MOSFET ohne den weichen Auslauf unter der Schwelle (Level 1)
      case 'M': { const m = `M_${i}`; models.push(`.model ${m} ${e.pmos ? 'PMOS' : 'NMOS'}(Level=1 Kp=${sp(e.k)} Vto=${sp(e.pmos ? -e.vt0 : e.vt0)} Lambda=${sp(e.lambda)})`); L.push(`${name('M', e.ref)} ${nodeName(e.a)} ${nodeName(e.g)} ${nodeName(e.b)} ${nodeName(e.b)} ${m} L=1 W=1${est}`); break }
      case 'Q': { const m = `Q_${i}`; models.push(`.model ${m} ${e.pnp ? 'PNP' : 'NPN'}(Is=${sp(e.is)} Bf=${sp(e.bf)} Br=${sp(e.br)}${e.vaf ? ` Vaf=${sp(e.vaf)}` : ''}${e.ikf ? ` Ikf=${sp(e.ikf)}` : ''})`); L.push(`${name('Q', e.ref)} ${nodeName(e.a)} ${nodeName(e.g)} ${nodeName(e.b)} ${m}${est}`); break }
      case 'G': L.push(`${name('B', e.ref)} ${nodeName(e.a)} ${nodeName(e.b)} I=${sp(e.lim)}*tanh(${sp(e.gm / e.lim)}*V(${nodeName(e.cp)},${nodeName(e.cn)}))${est}`); break
      case 'OC': {
        const m = `D_${i}`, n = name('D', e.ref); models.push(`.model ${m} D(Is=${sp(e.is)} N=${sp(e.n)})`)
        L.push(`V_${n}_s ${nodeName(e.cp)} ${n}_x 0`, `${n} ${n}_x ${nodeName(e.cn)} ${m}`, `B_${n}_c ${nodeName(e.a)} ${nodeName(e.b)} I=${sp(e.ctr)}*I(V_${n}_s)*tanh(max(0,V(${nodeName(e.a)},${nodeName(e.b)}))/${sp(e.vs)})${est}`); break
      }
      case 'OP': {
        // innere Stufe: Kondensator 1 F, Strom = Anstiegsgeschwindigkeit · tanh, danach Begrenzung auf die Versorgungen
        const n = name('B', e.ref), vee = nodeName(e.b), hi = e.oc ? '1' : `V(${nodeName(e.vcc)},${vee})-${sp(e.hi)}`, lo = e.oc ? '0' : sp(e.lo), w = TWO_PI * e.gbw
        L.push(`${n}_i ${vee} ${n}_y I=${sp(e.sr)}*tanh(${sp(w / e.sr)}*V(${nodeName(e.cp)},${nodeName(e.cn)}))`, `C_${n} ${n}_y ${vee} 1`, `R_${n} ${n}_y ${vee} ${sp(e.a0 / w)}`)
        if (e.oc) L.push(`${n} ${nodeName(e.a)} ${vee} I=(1-max(0,min(1,0.5+V(${n}_y,${vee}))))*${sp(e.isink)}*tanh(V(${nodeName(e.a)},${vee})/${sp(e.vs ?? 1)})${est}`)
        else L.push(...(e.isl ? [`* ${e.ref}: schwache Senke nahe der negativen Versorgung nicht uebernommen`] : []), `${n} ${n}_x ${vee} V=max(${lo},min(${hi},V(${n}_y,${vee})))`, `R_${n}_o ${n}_x ${nodeName(e.a)} ${sp(Math.max(e.rout, 1e-3))}${est}`)
        break
      }
      case 'REG': {
        if (e.ilim || e.tss || e.uvlo || e.en !== undefined) L.push(`* Regler ${e.ref}: Strombegrenzung${e.ilim ? ` ${sp(e.ilim)} A` : ''}, Anlauf, Einschaltschwelle und Freigabe nicht uebernommen${e.vref ? '; feste Ausgangsspannung statt Rueckfuehrteiler' : ''}`)
        // Verhaltensquellen mit den Gleichungen des Lösers: Ausgang hinter Rout und einer Messquelle für den Laststrom, der Eingang nimmt
        // beim Linearregler denselben Strom auf, beim Schaltregler den aus der Leistungsbilanz. Ohne geschweifte Klammern – darin rechnet SPICE
        // nur mit Konstanten. Das Einschalten bei 0,3 V ist als Rampe bis 0,8 V geschrieben, ein harter Sprung konvergiert dort nicht.
        const n = name('B', e.ref), g = nodeName(e.gnd), out = nodeName(e.out), rout = Math.max(e.rout, 1e-3)
        const vin = `(V(${nodeName(e.in)})-V(${g}))`, en = `min(1,max(0,2*${vin}-0.6))`
        const k = e.kind === 'ldo' ? '1' : `V(${n}_x,${g})/(${sp(e.eff)}*max(${vin},0.8))`
        L.push(`* Regler ${e.ref} (${e.kind === 'ldo' ? 'Linearregler' : e.kind === 'buck' ? 'Schaltregler abwaerts' : 'Aufwaertswandler'}): Ausgang mit ${sp(rout)} Ohm Innenwiderstand, V_..._m misst den Laststrom, B_..._in ist der Eingangsstrom${est}`)
        models.push(`.model D_${n}_ideal D(Is=1e-12 N=0.005)`)
        L.push(`${n} ${n}_x ${g} V=0.0033+${en}*${e.kind === 'boost' ? sp(e.vset) : `min(${sp(e.vset)},max(${vin}-${sp(e.dropout)},0))`}`)
        L.push(`V_${n}_m ${n}_x ${n}_y 0`, `D_${n}_r ${n}_y ${n}_z D_${n}_ideal`, `R_${n}_o ${n}_z ${out} ${sp(rout)}`)
        L.push(`${n}_in ${nodeName(e.in)} ${g} I=${en}*${sp(e.iq)}+${k}*max(0,I(V_${n}_m))`)
        break
      }
    }
  })
  // Schwebende Wechselspannungsquelle (Trafowicklung vor der Brücke): Sperren alle Dioden, hat sie keinen Bezug zu Masse, und LTspice bleibt mit
  // immer kleineren Schritten stehen. Derselbe Leitwert wie im eigenen Löser (1 pS) gibt ihr einen.
  const loose = new Set(nl.elems.flatMap(e => (e.t === 'V' || e.t === 'I') && e.wave.kind !== 'dc' && e.a !== 0 && e.b !== 0 ? [e.a, e.b] : []))
  for (const k of loose) L.push(`${name('R', 'gmin_' + k)} ${nodeName(k)} 0 1e12  ; Bezug zu Masse, 1 pS wie im Loeser`)
  L.push(...models)
  if (o.tstop) L.push(`.tran ${sp(o.tstep ?? o.tstop / 500)} ${sp(o.tstop)}`)
  else L.push('.op')
  // im Arbeitspunkt gibt SPICE alle Knoten von selbst aus; .print kennt nur DC, AC, TRAN …
  if (o.probes?.length && o.tstop) L.push(`.print tran ${o.probes.map(p => nl.nodes.indexOf(p)).filter(i => i > 0).map(i => `V(${nodeName(i)})`).join(' ')}`)
  L.push('.end')
  return L.join('\n') + '\n'
}
