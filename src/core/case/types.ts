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
/** Lüfter (für die spätere Gehäuse-Thermik; Geometrie: Ausschnitt und Schraublöcher) */
export interface CaseFan { on: boolean; size: 25 | 30 | 40; face: CaseFace; u: number; v: number; airflow?: number }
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
  material: 'PLA' | 'PETG' | 'ABS' | 'ASA'
  wall: number; floor: number; top: number
  clearance: number; cornerR: number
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
  openings: Record<string, OpeningOverride>
  /** Merkmale an/aus */
  feet: { on: boolean; inset: number }
  tabs: { on: boolean; width: number; hole: number }
  din: { on: boolean }
  vents: CaseVent[]
  ventsOn: boolean
  fan?: CaseFan
  texts: CaseText[]
  addons: CaseAddon[]
  foreign?: ForeignCase
  colors: { base: string; lid: string; accent: string }
}

const r2 = (v: number) => Math.round(v * 100) / 100
export function defaultCase(): CaseSettings {
  return {
    v: 1, material: 'PETG',
    wall: r2(5 * FDM.line), floor: 2.0, top: 2.0,
    clearance: 0.5, cornerR: 3, airTop: 2, airBottom: 1, pinLength: 1.6, split: 0,
    lid: 'screw', lidInsert: 'ck-m3x5.7', fit: 0.15, lipH: 3,
    mount: 'insert', insert: '', domeWall: 2.0, ribs: true, openingClearance: 0.5,
    domes: {}, openings: {},
    feet: { on: true, inset: 6 }, tabs: { on: false, width: 14, hole: 4.5 }, din: { on: false },
    vents: [], ventsOn: false, texts: [], addons: [],
    colors: { base: '#3b4250', lid: '#4b5466', accent: '#ffd24a' }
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
}

/** Liest gespeicherte Einstellungen (auch ältere oder unvollständige) und füllt Fehlendes mit Startwerten. */
export function normalizeCase(raw: unknown): CaseSettings {
  const d = defaultCase()
  if (!raw || typeof raw !== 'object') return d
  const s = raw as Partial<CaseSettings>
  const num = (v: unknown, def: number, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def
  const arr = <T>(v: unknown): T[] => Array.isArray(v) ? v as T[] : []
  const obj = <T>(v: unknown): Record<string, T> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, T> : {}
  return {
    v: 1,
    material: (['PLA', 'PETG', 'ABS', 'ASA'] as const).includes(s.material as 'PLA') ? s.material! : d.material,
    wall: num(s.wall, d.wall, 0.4, 10), floor: num(s.floor, d.floor, 0.4, 10), top: num(s.top, d.top, 0.4, 10),
    clearance: num(s.clearance, d.clearance, 0, 10), cornerR: num(s.cornerR, d.cornerR, 0, 30),
    airTop: num(s.airTop, d.airTop, 0, 50), airBottom: num(s.airBottom, d.airBottom, 0, 50), pinLength: num(s.pinLength, d.pinLength, 0, 10),
    split: num(s.split, d.split, -10, 60),
    lid: s.lid === 'snap' ? 'snap' : 'screw', lidInsert: typeof s.lidInsert === 'string' ? s.lidInsert : d.lidInsert,
    fit: num(s.fit, d.fit, 0, 1), lipH: num(s.lipH, d.lipH, 1, 10),
    mount: s.mount === 'tapping' || s.mount === 'none' ? s.mount : 'insert', insert: typeof s.insert === 'string' ? s.insert : '',
    domeWall: num(s.domeWall, d.domeWall, 0.8, 6), ribs: s.ribs !== false, openingClearance: num(s.openingClearance, d.openingClearance, 0, 5),
    domes: obj<DomeOverride>(s.domes), openings: obj<OpeningOverride>(s.openings),
    feet: { ...d.feet, ...obj(s.feet) } as CaseSettings['feet'], tabs: { ...d.tabs, ...obj(s.tabs) } as CaseSettings['tabs'], din: { ...d.din, ...obj(s.din) } as CaseSettings['din'],
    vents: arr<CaseVent>(s.vents), ventsOn: !!s.ventsOn, ...(s.fan ? { fan: s.fan } : {}),
    texts: arr<CaseText>(s.texts), addons: arr<CaseAddon>(s.addons), ...(s.foreign ? { foreign: s.foreign } : {}),
    colors: { ...d.colors, ...obj<string>(s.colors) } as CaseSettings['colors']
  }
}
