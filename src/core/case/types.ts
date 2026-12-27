// Gehäuse-Einstellungen, wie sie im Projekt gespeichert werden (Board.case).
// Was aus der Platine folgt (Dome, Öffnungen, Höhen), wird bei jeder Rechnung neu abgeleitet; gespeichert werden nur
// eigene Einstellungen – an Bauteile (Bezeichner) oder Befestigungslöcher gebunden, damit sie Platinenänderungen überleben.
import { FDM } from './tables'

export type CaseFace = 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right'
export const FACE_LABEL: Record<CaseFace, string> = { top: 'Deckel oben', bottom: 'Boden unten', front: 'Vorne', back: 'Hinten', left: 'Links', right: 'Rechts' }

/** Eigene Einstellung einer abgeleiteten Öffnung (Schlüssel: Bezeichner des Bauteils) */
export interface OpeningOverride {
  on?: boolean
  label?: string
  /** LED: Lichtloch oder Lichtleiter; Taster: Durchführung oder Tastenkappe */
  mode?: 'hole' | 'pipe' | 'pass' | 'cap'
  /** zusätzliches Spiel ringsum (mm) */
  clearance?: number
  /** Zugentlastung (Kabelbinderhalter) unter einer Klemmenöffnung */
  strain?: boolean
  /** Schrift neben der Öffnung weglassen (false) */
  text?: boolean
}
/** Eigene Einstellung eines Doms (Schlüssel: Bezeichner oder Lochposition) */
export interface DomeOverride { on?: boolean }

export interface CaseText {
  id: string; text: string; face: CaseFace
  /** Lage auf der Fläche, mm ab Flächenmitte (u nach rechts, v nach oben, von außen gesehen) */
  u: number; v: number; size: number; rot: number
  depth: number; mode: 'raised' | 'engraved'
  /** als eigener Körper (Mehrfarbdruck) */
  separate: boolean
}
export interface CaseVent {
  id: string; face: CaseFace; u: number; v: number
  /** Anzahl, Schlitzbreite, Schlitzlänge, Mittenabstand */
  n: number; w: number; l: number; pitch: number
  /** Schlitze längs (u) oder quer (v) */
  along: 'u' | 'v'
  /** aus der Lage heißer Bauteile vorgeschlagen */
  auto?: boolean
}
/** Freier Ausschnitt (Anzeige, Kabel, Schalter ohne eigene Öffnung): Rechteck w × h oder Kreis mit Durchmesser w */
export interface CaseCut { id: string; face: CaseFace; u: number; v: number; shape: 'rect' | 'circle'; w: number; h: number }
export type FanSize = 25 | 30 | 40 | 50 | 60
export type FanSpeed = 'low' | 'normal' | 'high'
/** Lüfter: Geometrie (Ausschnitt und Schraublöcher) und Kennlinie für die Wärmerechnung */
export interface CaseFan {
  on: boolean; size: FanSize; face: CaseFace; u: number; v: number
  /** Nennspannung und Drehzahlklasse (für die geschätzte Kennlinie ohne Datenblatt) */
  volt?: 5 | 12 | 24; speed?: FanSpeed
  /** bläst aus dem Gehäuse heraus (Standard) oder hinein */
  dir?: 'out' | 'in'
  /** Lüfter innen hinter der Wand (Standard; der Körper wird gegen Platine und Bauteile geprüft) oder außen aufgesetzt */
  mount?: 'inside' | 'outside'
  /** eigene Datenblattwerte: max. Volumenstrom m³/h, max. Druck Pa, Leistung W */
  own?: { q: number; p: number; pel?: number }
  /** älteres Feld (ungenutzt) */
  airflow?: number
}
export type CaseMaterial = 'PLA' | 'PETG' | 'ABS' | 'ASA' | 'PC'
export const CASE_MATERIAL_IDS: CaseMaterial[] = ['PLA', 'PETG', 'ABS', 'ASA', 'PC']
/** Wärme im Gehäuse: Randbedingungen der Rechnung (Ergebnis wird nicht gespeichert) */
export interface CaseHeat {
  /** Umgebungstemperatur außen, °C */
  ambient: number
  /** Betriebsfall: Volllast = Leistungen aus der Thermik, typisch = eigene Werte je Bauteil */
  load: 'full' | 'typical'
  typical: Record<string, number>
  /** Abstand zur Erweichung des Kunststoffs, K */
  reserve: number
  /** Ziel für die Innenluft (Vorschläge), °C; leer = Umgebung + 15 K */
  target?: number
  /** Füllgrad der Wände in % (100 = massiv) */
  infill: number
  /** Ausflusszahl der Öffnungen */
  cd: number
  /** Aufstellung des Geräts; fehlt = aus Füßen, Laschen und Hutschienen-Clip abgeleitet (lageOf in heat.ts) */
  lage?: 'tisch' | 'wand' | 'schiene' | 'frei'
}
export const defaultHeat = (): CaseHeat => ({ ambient: 25, load: 'full', typical: {}, reserve: 15, infill: 100, cd: 0.6 })
/** Anbauteil aus STEP (Hutschienen-Adapter u. ä.): Daten in Board.stepData[key] */
export interface CaseAddon {
  id: string; key: string; name: string; face: CaseFace
  u: number; v: number; rot: 0 | 90 | 180 | 270
  /** mit dem Gehäuseteil vereinigen (sonst eigenes Teil) */
  merge: boolean
}
/** Fremdes Gehäuse zur Kollisionsprüfung (Board.stepData[key]) */
export interface ForeignCase { key: string; name: string; dx: number; dy: number; dz: number; rx: 0 | 90 | 180 | 270; ry: 0 | 90 | 180 | 270; rz: 0 | 90 | 180 | 270; opacity: number }

export interface CaseSettings {
  /** Formatstand der Gehäuse-Einstellungen */
  v: 1
  material: CaseMaterial
  wall: number; floor: number; top: number
  clearance: number; cornerR: number
  /** Grundriss: Rechteck um die Platine, deren Kontur oder je nach Platine; Kantenfase außen (mm, 0 = scharf) */
  shape: 'auto' | 'rect' | 'contour'; edge: number
  /** Taschen in der Außenwand, damit der Gegenstecker ganz einrastet */
  pockets: boolean
  /** Auflagerippen, wenn die Platine nicht verschraubt wird */
  rest: boolean
  /** Schrift neben den Öffnungen (vertieft im Deckel) */
  labels: { on: boolean; size: number; depth: number; separate: boolean }
  airTop: number; airBottom: number
  /** Überstand bedrahteter Beinchen unter der Platine */
  pinLength: number
  /** Trennung Unterschale/Deckel über der Platinenoberseite (mm, 0 = Oberseite) */
  split: number
  lid: 'screw' | 'snap'
  lidInsert: string
  /** Spiel im Falz zwischen Deckel und Unterschale */
  fit: number
  lipH: number
  mount: 'insert' | 'tapping' | 'none'
  /** Einsatztyp für die Platinenschrauben ('' = passend zur Bohrung) */
  insert: string
  domeWall: number
  ribs: boolean
  openingClearance: number
  domes: Record<string, DomeOverride>
  /** eigene Bauhöhe je Bezeichner (mm über der Platine), geht vor Schätzung und Modell */
  heights: Record<string, number>
  openings: Record<string, OpeningOverride>
  /** Merkmale an/aus */
  feet: { on: boolean; inset: number }
  tabs: { on: boolean; width: number; hole: number }
  din: { on: boolean }
  vents: CaseVent[]
  ventsOn: boolean
  /** freie Ausschnitte */
  cuts: CaseCut[]
  fan?: CaseFan
  texts: CaseText[]
  addons: CaseAddon[]
  foreign?: ForeignCase
  colors: { base: string; lid: string; accent: string }
  heat: CaseHeat
}

const r2 = (v: number) => Math.round(v * 100) / 100
export function defaultCase(): CaseSettings {
  return {
    v: 1, material: 'PETG',
    wall: r2(5 * FDM.line), floor: 2.0, top: 2.0,
    clearance: 0.5, cornerR: 3, shape: 'auto', edge: 1, pockets: true, rest: true, labels: { on: true, size: 4, depth: 0.6, separate: false }, airTop: 2, airBottom: 1, pinLength: 1.6, split: 0,
    lid: 'screw', lidInsert: 'ck-m3x5.7', fit: 0.15, lipH: 3,
    mount: 'insert', insert: '', domeWall: 2.0, ribs: true, openingClearance: 0.5,
    domes: {}, heights: {}, openings: {},
    feet: { on: true, inset: 6 }, tabs: { on: false, width: 14, hole: 4.5 }, din: { on: false },
    vents: [], ventsOn: false, cuts: [], texts: [], addons: [],
    colors: { base: '#3b4250', lid: '#4b5466', accent: '#ffd24a' },
    heat: defaultHeat()
  }
}

/** Startwerte und ihre Begründung (für die Oberfläche) */
export const START_NOTES: Partial<Record<keyof CaseSettings, string>> = {
  wall: 'Startwert: 5 Linien à 0,45 mm (0,4-mm-Düse)',
  floor: 'Startwert: 10 Schichten à 0,2 mm',
  top: 'Startwert: 10 Schichten à 0,2 mm',
  clearance: 'Startwert: Spiel Platine ↔ Innenwand je Seite',
  airTop: 'Startwert: Luft über dem höchsten Bauteil',
  airBottom: 'Startwert: Luft unter Bauteilen/Beinchen der Unterseite',
  pinLength: 'Startwert: Beinchenüberstand nach dem Kürzen (≈ 1,5 mm)',
  fit: 'Startwert: Spiel im Falz je Seite',
  domeWall: 'Startwert: Wand um die Einsatzbohrung (≥ Herstellerminimum)',
  openingClearance: 'Startwert: Spiel ringsum an Steckeröffnungen',
  edge: 'Startwert: Fase 45° an Deckel- und Bodenkante – druckt ohne Stützen',
  labels: 'Startwert: Schrifthöhe 4 mm, damit die Strichschrift mit 0,4-mm-Düse lesbar bleibt',
}

const isFace = (f: unknown): f is CaseFace => typeof f === 'string' && Object.keys(FACE_LABEL).includes(f)
/** Liest gespeicherte Einstellungen (auch ältere oder unvollständige) und füllt Fehlendes mit Startwerten. */
export function normalizeCase(raw: unknown): CaseSettings {
  const d = defaultCase()
  if (!raw || typeof raw !== 'object') return d
  const s = raw as Partial<CaseSettings>
  const num = (v: unknown, def: number, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def
  // Einträge aus einer fremden oder beschädigten Datei: nur flache Angaben mit den Feldern, ohne die sich nichts zeichnen lässt
  const flat = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && Object.values(x).every(q => q === undefined || typeof q === 'string' || typeof q === 'boolean' || Number.isFinite(q))
  const arr = <T>(v: unknown, text: string[], nums: string[]): T[] => Array.isArray(v) ? v.filter(x => flat(x) && text.every(k => typeof x[k] === 'string') && isFace(x.face) && ['u', 'v', ...nums].every(k => Number.isFinite(x[k]))) as T[] : []
  /** Vorgaben, überschrieben nur mit Werten derselben Art */
  const like = <T extends object>(def: T, v: unknown): T => ({ ...def, ...Object.fromEntries(Object.entries(obj(v)).filter(([k, q]) => { const o = (def as Record<string, unknown>)[k]; return typeof q === typeof o && (typeof q !== 'number' || Number.isFinite(q)) })) })
  // vor Einführung dieser Merkmale gespeicherte Gehäuse behalten ihre Form: Schon gedruckte Teile sollen weiter passen
  const old = s.shape === undefined
  const obj = <T>(v: unknown): Record<string, T> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, T> : {}
  const items = <T>(v: unknown): Record<string, T> => Object.fromEntries(Object.entries(obj<T>(v)).filter(([, x]) => flat(x)))
  return {
    v: 1,
    material: CASE_MATERIAL_IDS.includes(s.material as CaseMaterial) ? s.material! : d.material,
    wall: num(s.wall, d.wall, 0.4, 10), floor: num(s.floor, d.floor, 0.4, 10), top: num(s.top, d.top, 0.4, 10),
    clearance: num(s.clearance, d.clearance, 0, 10), cornerR: num(s.cornerR, d.cornerR, 0, 30),
    shape: s.shape === 'rect' || s.shape === 'auto' ? s.shape : 'contour', edge: old ? 0 : num(s.edge, d.edge, 0, 3), pockets: !old && s.pockets !== false, rest: !old && s.rest !== false,
    labels: { on: !old && s.labels?.on !== false, size: num(s.labels?.size, d.labels.size, 2.8, 12), depth: num(s.labels?.depth, d.labels.depth, 0.2, 2), separate: s.labels?.separate === true },
    airTop: num(s.airTop, d.airTop, 0, 50), airBottom: num(s.airBottom, d.airBottom, 0, 50), pinLength: num(s.pinLength, d.pinLength, 0, 10),
    split: num(s.split, d.split, -10, 60),
    lid: s.lid === 'snap' ? 'snap' : 'screw', lidInsert: typeof s.lidInsert === 'string' ? s.lidInsert : d.lidInsert,
    fit: num(s.fit, d.fit, 0, 1), lipH: num(s.lipH, d.lipH, 1, 10),
    mount: s.mount === 'tapping' || s.mount === 'none' ? s.mount : 'insert', insert: typeof s.insert === 'string' ? s.insert : '',
    domeWall: num(s.domeWall, d.domeWall, 0.8, 6), ribs: s.ribs !== false, openingClearance: num(s.openingClearance, d.openingClearance, 0, 5),
    domes: items<DomeOverride>(s.domes), heights: Object.fromEntries(Object.entries(obj<number>(s.heights)).filter(([, v]) => Number.isFinite(v) && v > 0 && v <= 200)), openings: Object.fromEntries(Object.entries(items<OpeningOverride>(s.openings)).map(([k, o]) => [k, typeof o.clearance === 'number' ? { ...o, clearance: num(o.clearance, 0.5, -1, 20) } : o])),
    feet: { ...like(d.feet, s.feet), inset: num(s.feet?.inset, d.feet.inset, 0, 100) }, tabs: { ...like(d.tabs, s.tabs), width: num(s.tabs?.width, d.tabs.width, 4, 100), hole: num(s.tabs?.hole, d.tabs.hole, 1, 20) }, din: like(d.din, s.din),
    vents: arr<CaseVent>(s.vents, ['id', 'face'], ['n', 'w', 'l', 'pitch']).map(x => x.n > 200 ? { ...x, n: 200 } : x), ventsOn: !!s.ventsOn,
    cuts: arr<CaseCut>(s.cuts, ['id', 'face'], ['w', 'h']).slice(0, 100).map(x => ({ id: x.id, face: x.face, u: x.u, v: x.v, shape: x.shape === 'circle' ? 'circle' : 'rect', w: num(x.w, 10, 1, 500), h: num(x.h, 10, 1, 500) })), ...(s.fan && typeof s.fan === 'object' && isFace(s.fan.face) ? { fan: normalizeFan(s.fan) } : {}),
    texts: arr<CaseText>(s.texts, ['id', 'face', 'text'], ['size', 'depth']).map(x => ({ ...x, size: num(x.size, 6, 1, 100), depth: num(x.depth, 0.6, 0.1, 10) })), addons: arr<CaseAddon>(s.addons, ['id', 'face', 'key', 'name'], []), ...(flat(s.foreign) && typeof s.foreign.key === 'string' && typeof s.foreign.name === 'string' ? { foreign: s.foreign } : {}),
    colors: like(d.colors, s.colors),
    heat: normalizeHeat(s.heat)
  }
}

const SIZES: FanSize[] = [25, 30, 40, 50, 60]
function normalizeFan(f: CaseFan): CaseFan {
  const own = f.own && f.own.q > 0 && f.own.p > 0 ? { q: f.own.q, p: f.own.p, ...(f.own.pel !== undefined && f.own.pel >= 0 ? { pel: f.own.pel } : {}) } : undefined
  return {
    ...f, on: !!f.on, u: Number.isFinite(f.u) ? f.u : 0, v: Number.isFinite(f.v) ? f.v : 0, size: SIZES.includes(f.size) ? f.size : 30,
    volt: f.volt === 5 || f.volt === 24 ? f.volt : 12, speed: f.speed === 'low' || f.speed === 'high' ? f.speed : 'normal',
    dir: f.dir === 'in' ? 'in' : 'out', mount: f.mount === 'outside' ? 'outside' : 'inside', own
  }
}
/** Wärme-Einstellungen; Projekte ohne dieses Feld (vor 0.7.0) bekommen die Startwerte */
export function normalizeHeat(raw: unknown): CaseHeat {
  const d = defaultHeat()
  if (!raw || typeof raw !== 'object') return d
  const h = raw as Partial<CaseHeat>
  const num = (v: unknown, def: number, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def
  const typical: Record<string, number> = {}
  if (h.typical && typeof h.typical === 'object') for (const [k, v] of Object.entries(h.typical)) if (typeof v === 'number' && v >= 0 && Number.isFinite(v)) typical[k] = v
  return {
    ambient: num(h.ambient, d.ambient, -40, 85), load: h.load === 'typical' ? 'typical' : 'full', typical,
    reserve: num(h.reserve, d.reserve, 0, 60), ...(typeof h.target === 'number' && Number.isFinite(h.target) ? { target: num(h.target, 50, -20, 150) } : {}),
    infill: num(h.infill, d.infill, 10, 100), cd: num(h.cd, d.cd, 0.3, 1),
    ...(h.lage === 'tisch' || h.lage === 'wand' || h.lage === 'schiene' || h.lage === 'frei' ? { lage: h.lage } : {})
  }
}
