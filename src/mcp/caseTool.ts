// Werkzeug „enclosure": das Gehäuse aus dem Gespräch einstellen, ansehen, prüfen und ausgeben – mit derselben Rechnung und
// denselben Einstellungen (Board.case) wie der Schritt „Gehäuse" im Fenster. So zeigt das gemeinsame Fenster jede Änderung
// sofort, und Strg+Z nimmt sie zurück. Anbauteile und fremde Gehäuse aus STEP liest nur das Fenster.
import { dirname, extname, join } from 'node:path'
import { z } from 'zod'
import { caseBomCsv } from '../core/case/bom'
import { export3mf, export3mfPlates, exportCaseStep, exportStl, safeName } from '../core/case/export'
import { wallBody } from '../core/case/fit'
import { caseHeat, fanCurve, type CaseHeatResult } from '../core/case/heat'
import { loadManifold } from '../core/case/manifold'
import { toMesh } from '../core/case/build'
import { computeCase, type CaseResult } from '../core/case/studio'
import { INSERTS } from '../core/case/tables'
import { buildTestPiece } from '../core/case/testPiece'
import { CASE_MATERIAL_IDS, defaultCase, FACE_LABEL, normalizeCase, type CaseCut, type CaseFace, type CaseSettings, type CaseText, type CaseVent, type OpeningOverride } from '../core/case/types'
import type { Board } from '../core/model'
import { mainsOf, unclearText } from '../core/safety/mains'
import type { ToolFn } from './calcTools'
import { drawCase, type CaseFrom, type Solid } from './casePicture'
import { boardPowers } from './checks3'
import { resourcePath } from './resources'
import { Shot, type Session } from './session'

const n = (lo: number, hi: number) => z.number().min(lo).max(hi).optional()
const faces = Object.keys(FACE_LABEL) as [CaseFace, ...CaseFace[]], face = z.enum(faces)
const uv = { u: z.number().optional().describe('¦mm ab Flächenmitte nach rechts, von außen gesehen'), v: z.number().optional().describe('¦mm ab Flächenmitte nach oben, von außen gesehen') }
/** Grundeinstellungen mit denselben Grenzen wie normalizeCase – dort würde ein Wert sonst still gekappt */
const settingsShape = {
  lid: z.enum(['screw', 'snap']).optional().describe('verschraubt oder Schnapphaken'), shape: z.enum(['auto', 'rect', 'contour']).optional().describe('¦Grundriss: Rechteck, Platinenkontur oder je nach Platine (Standard)'),
  mount: z.enum(['insert', 'tapping', 'none']).optional().describe('Platine auf Dome: Gewindeeinsatz, gewindeformend, keine'), material: z.enum(CASE_MATERIAL_IDS as [string, ...string[]]).optional().describe('¦Standard PETG'),
  feet: z.boolean().optional().describe('¦Mulden für vier Gummifüße'), wall_tabs: z.boolean().optional().describe('Wandlaschen'), din_clip: z.boolean().optional().describe('Hutschiene TS35'),
  wall: n(0.4, 10).describe('¦Wandstärke in mm, Standard 2,25 (5 Linien à 0,45)'), floor: n(0.4, 10).describe('¦Bodenstärke in mm, Standard 2'), top: n(0.4, 10).describe('¦Deckelstärke in mm, Standard 2'),
  clearance: n(0, 10).describe('¦Spiel Platine zur Wand in mm, Standard 0,5'), corner_radius: n(0, 30).describe('¦Eckenradius außen in mm, Standard 3'), edge: n(0, 3).describe('¦Kantenfase in mm, Standard 1'),
  air_top: n(0, 50).describe('¦Luft über dem höchsten Bauteil in mm, Standard 2'), air_bottom: n(0, 50).describe('¦Luft unter der Platine in mm, Standard 1'), pin_length: n(0, 10).describe('¦Überstand der Beinchen unten in mm, Standard 1,6'),
  split: n(-10, 60).describe('¦Trennfuge über der Platinenoberseite in mm, Standard 0'), lip_height: n(1, 10).describe('¦Falzhöhe in mm, Standard 3'), lip_fit: n(0, 1).describe('¦Spiel im Falz in mm, Standard 0,15'),
  dome_wall: n(0.8, 6).describe('¦Wand um die Einsatzbohrung in mm, Standard 2'), insert: z.string().optional().describe('¦Gewindeeinsatz der Platinenschrauben, "" = passend zum Loch'), lid_insert: z.string().optional().describe('¦Gewindeeinsatz der Deckelsäulen'),
  ribs: z.boolean().optional().describe('¦Rippen an den Domen'), rests: z.boolean().optional().describe('¦Auflagen am Rand, wenn nichts verschraubt ist'), pockets: z.boolean().optional().describe('¦Taschen außen für Gegenstecker'), opening_clearance: n(0, 5).describe('¦Spiel ringsum an Öffnungen in mm, Standard 0,5'),
  labels: z.boolean().optional().describe('Schrift neben Öffnungen'), label_size: n(2.8, 12).describe('¦Schrifthöhe in mm, Standard 4'), label_depth: n(0.2, 2).describe('¦Schrifttiefe in mm, Standard 0,6'), label_inlay: z.boolean().optional().describe('¦Schrift als farbige Einlage (Mehrfarbdruck)'),
  feet_inset: n(0, 100).describe('¦Abstand der Füße vom Rand in mm, Standard 6'), tab_width: n(4, 100).describe('¦Breite der Wandlaschen in mm, Standard 14'), tab_hole: n(1, 20).describe('¦Loch der Wandlaschen in mm, Standard 4,5'),
  colors: z.object({ base: z.string().optional(), lid: z.string().optional(), accent: z.string().optional() }).strict().optional().describe('¦Farben #rrggbb: Unterschale, Deckel, Schrift und Kappen'),
  ambient_c: n(-40, 85).describe('¦Umgebung für die Wärmerechnung in °C, Standard 25'), placement: z.enum(['tisch', 'wand', 'schiene', 'frei']).optional().describe('¦Aufstellung für die Wärmerechnung; fehlt = aus Füßen, Laschen, Clip'), infill: n(10, 100).describe('¦Füllgrad der Wände in %, Standard 100'),
  cutouts: z.array(z.object({ face, ...uv, diameter: n(1, 500), width: n(1, 500), height: n(1, 500) }).strict()).max(100).optional().describe('¦freie Ausschnitte {face, u, v, width, height} oder {diameter}; ersetzt alle, [] entfernt sie'),
  heights: z.record(z.string(), z.number().min(0).max(200)).optional().describe('¦eigene Bauhöhe in mm über der Platine: {"U1": 15.5}, 0 = wieder ableiten')
}
export const caseShape = {
  action: z.enum(['info', 'change', 'view', 'export']), settings: z.object(settingsShape).strict().optional().describe('▸lid screw|snap, mount insert|tapping|none, shape auto|rect|contour, material, wall, floor, top, clearance, feet, wall_tabs, din_clip, pockets, labels, colors, heights, cutouts …; alle: tool_help'),
  reset: z.boolean().optional().describe('¦change: vorher alles auf Startwerte'),
  openings: z.array(z.object({ key: z.string().describe('¦Kennung aus openings, meist der Bezeichner, z. B. "J1"'), on: z.boolean().optional(), label: z.string().max(60).optional().describe('¦Schrift daneben, "" = Vorschlag'), show_label: z.boolean().optional(), clearance: n(-1, 5).describe('¦Spiel ringsum in mm'), mode: z.enum(['hole', 'pipe', 'pass', 'cap']).optional().describe('LED: hole, pipe (Lichtleiter); Taster: pass, cap (Kappe)'), strain_relief: z.boolean().optional().describe('¦Zugentlastung, nur Klemmen') }).strict()).max(100).optional().describe('▸key aus info, on, label, clearance, mode hole|pipe (LED) oder pass|cap (Taster)'),
  domes: z.record(z.string(), z.boolean()).optional().describe('¦Dom an diesem Loch: {"H1": false}'),
  texts: z.array(z.object({ id: z.string().optional().describe('¦vorhandene Beschriftung ändern'), text: z.string().min(1).max(80).optional(), face: face.optional(), ...uv, size: n(2, 60).describe('¦Schrifthöhe in mm, Standard 6'), rot: z.number().min(-360).max(360).optional(), depth: n(0.2, 5).describe('¦mm, Standard 0,6'), mode: z.enum(['engraved', 'raised']).optional(), inlay: z.boolean().optional().describe('¦eigener Körper für Mehrfarbdruck'), remove: z.boolean().optional() }).strict()).max(50).optional().describe('▸Beschriftung: text, face top|bottom|front|back|left|right, u, v, size; id zum Ändern, remove'),
  vents: z.union([z.enum(['suggest', 'off']), z.array(z.object({ face, ...uv, count: n(1, 200), width: n(0.4, 20), length: n(1, 300), pitch: n(0.8, 50).describe('¦Mittenabstand in mm'), along: z.enum(['u', 'v']).optional() }).strict()).max(40)]).optional().describe('▸Lüftungsschlitze: "suggest", "off" oder Reihen {face, u, v, count, width, length}'),
  fan: z.object({ on: z.boolean().optional(), size: z.union([z.literal(25), z.literal(30), z.literal(40), z.literal(50), z.literal(60)]).optional(), face: face.optional(), ...uv, dir: z.enum(['out', 'in']).optional(), mount: z.enum(['inside', 'outside']).optional(), volt: z.union([z.literal(5), z.literal(12), z.literal(24)]).optional(), speed: z.enum(['low', 'normal', 'high']).optional() }).strict().optional().describe('▸Lüfter: size 25|30|40|50|60, face, u, v, dir out|in, on'),
  show: z.enum(['closed', 'open', 'board']).optional(), from: z.enum(['iso', 'iso_back', ...faces]).optional(), size: z.number().int().min(300).max(1600).optional().describe('¦view: längere Bildseite in Pixeln, Standard 1000'),
  format: z.enum(['3mf', 'stl', 'step', 'csv']).optional().describe('csv = Stückliste'), part: z.string().optional().describe('ein Teil aus parts oder "test" (Passstück)¦; ohne Angabe alle Teile, bei stl je Teil eine Datei'),
  path: z.string().optional().describe('¦Zielordner oder Datei; ohne Angabe neben dem Projekt'), despite_errors: z.boolean().optional().describe('trotz Fehlern schreiben, nur wenn der Nutzer es will'), overwrite: z.boolean().optional().describe('fremde Datei ersetzen, nur wenn der Nutzer es will')
}
type Args = z.infer<z.ZodObject<typeof caseShape>>
type Settings = NonNullable<Args['settings']>

const r1 = (v: number) => Math.round(v * 10) / 10, r2 = (v: number) => Math.round(v * 100) / 100
/** Flache Namen des Werkzeugs auf die gespeicherten Einstellungen */
function applySettings(s: CaseSettings, a: Settings): CaseSettings {
  const known = (id: string | undefined, what: string, empty: boolean) => { if (id !== undefined && !(empty && id === '') && !INSERTS.some(i => i.id === id)) throw new Error(`${what}: „${id}" gibt es nicht. Möglich: ${INSERTS.map(i => `${i.id} (${i.label})`).join(', ')}.`) }
  known(a.insert, 'insert', true); known(a.lid_insert, 'lid_insert', false)
  for (const [k, v] of Object.entries(a.colors ?? {})) if (!/^#[0-9a-f]{6}$/i.test(v ?? '')) throw new Error(`colors.${k}: Farbe als "#rrggbb" angeben.`)
  const has = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>
  return {
    ...s, ...has({ lid: a.lid, shape: a.shape, mount: a.mount, material: a.material as CaseSettings['material'] | undefined, wall: a.wall, floor: a.floor, top: a.top, clearance: a.clearance, cornerR: a.corner_radius, edge: a.edge, airTop: a.air_top, airBottom: a.air_bottom, pinLength: a.pin_length, split: a.split, lipH: a.lip_height, fit: a.lip_fit, domeWall: a.dome_wall, insert: a.insert, lidInsert: a.lid_insert, ribs: a.ribs, rest: a.rests, pockets: a.pockets, openingClearance: a.opening_clearance }),
    labels: { ...s.labels, ...has({ on: a.labels, size: a.label_size, depth: a.label_depth, separate: a.label_inlay }) }, feet: { ...s.feet, ...has({ on: a.feet, inset: a.feet_inset }) }, tabs: { ...s.tabs, ...has({ on: a.wall_tabs, width: a.tab_width, hole: a.tab_hole }) }, din: { on: a.din_clip ?? s.din.on },
    colors: { ...s.colors, ...has(a.colors ?? {}) }, heat: { ...s.heat, ...has({ ambient: a.ambient_c, lage: a.placement, infill: a.infill }) }
  } as CaseSettings
}
/** Eigene Ausschnitte und Bauhöhen: nur nennen, wenn es welche gibt */
const ownOut = (s: CaseSettings) => ({ ...(s.cuts.length ? { cutouts: s.cuts } : {}), ...(Object.keys(s.heights).length ? { heights: s.heights } : {}) })
const settingsOut = (s: CaseSettings) => ({
  lid: s.lid, shape: s.shape, mount: s.mount, material: s.material, feet: s.feet.on, wall_tabs: s.tabs.on, din_clip: s.din.on, wall: s.wall, floor: s.floor, top: s.top, clearance: s.clearance, corner_radius: s.cornerR, edge: s.edge, air_top: s.airTop, air_bottom: s.airBottom, pin_length: s.pinLength, split: s.split, lip_height: s.lipH, lip_fit: s.fit,
  dome_wall: s.domeWall, insert: s.insert, lid_insert: s.lidInsert, ribs: s.ribs, rests: s.rest, pockets: s.pockets, opening_clearance: s.openingClearance, labels: s.labels.on, label_size: s.labels.size, label_depth: s.labels.depth, label_inlay: s.labels.separate, ambient_c: s.heat.ambient, infill: s.heat.infill, ...(s.heat.lage ? { placement: s.heat.lage } : {})
})

// ---------- Rechnen ----------
interface Done { board: Board; s: CaseSettings; res: CaseResult; heat?: CaseHeatResult; heatErr?: string }
let last: Done | undefined
/** eigene Verlustleistungen, die im Schritt Thermik eingetragen und im Projekt gespeichert sind */
const userPowers = (b: Board): Record<string, number> => { try { const p = JSON.parse(b.inputs?.v.power ?? '{}') as unknown; return p && typeof p === 'object' ? Object.fromEntries(Object.entries(p).filter(([, v]) => typeof v === 'number' && Number.isFinite(v) && v >= 0)) as Record<string, number> : {} } catch { return {} } }
async function compute(b: Board, s: CaseSettings, wantHeat: boolean): Promise<Done> {
  if (!b.outline.length || !(b.outline[0]?.length >= 3)) throw new Error('Die Platine hat noch keinen Umriss. Erst mit set_outline anlegen, dann passt ein Gehäuse darum.')
  const same = last && last.board === b && JSON.stringify(last.s) === JSON.stringify(s) ? last : undefined, wasmUrl = resourcePath('geometry') || undefined
  const user = userPowers(b), p = boardPowers(b, user, s.heat.ambient)
  const out: Done = same ?? { board: b, s, res: await computeCase(b, s, { powers: p.eff, wasmUrl }) }
  if (wantHeat && !out.heat && !out.heatErr) try {
    const pp = new Map(p.pp.map(x => [x.ref, x])), res = out.res
    const parts = Object.entries(p.eff).map(([ref, power]) => {
      const r = p.res.get(ref), q = pp.get(ref)
      return { ref, power, ...(r ? { rb: r.rb, uRb: r.uRb, ...(Number.isFinite(r.ra) ? { ra: r.ra } : {}), tMax: r.tMax, tMaxSrc: r.data?.tjMax !== undefined ? 'eingebaute Bauteildaten (Datenblatt)' : 'Schätzwert der Bauform' } : {}), ...(q?.pLo !== undefined ? { pLo: q.pLo, pHi: q.pHi } : {}) }
    })
    out.heat = caseHeat(b, s, { ...wallBody(res.faces), faces: res.faces, levels: res.levels, domes: res.domes, boxes: res.boxes, ventSuggest: res.ventSuggest, ventOpen: res.ventOpen }, parts, { lage: s.heat.lage })
  } catch (e) { console.error('[BoardLab] Gehäuse, Wärme:', e); out.heatErr = (e as Error).message }
  return last = out
}

// ---------- Ändern ----------
function changed(s0: CaseSettings, a: Args, res: CaseResult): CaseSettings {
  let s = applySettings(s0, a.settings ?? {})
  if (a.openings) {
    const next: Record<string, OpeningOverride> = { ...s.openings }
    for (const o of a.openings) {
      const at = res.openings.find(x => x.key === o.key)
      if (!at) throw new Error(`Öffnung „${o.key}" gibt es nicht. ${res.openings.length ? `Vorhanden: ${res.openings.map(x => x.key).join(', ')}.` : 'Diese Platine hat keine Stecker, Taster oder LEDs mit Öffnung.'} Öffnungen entstehen aus den Bauteilen; ein freier Ausschnitt ohne Bauteil geht mit settings.cutouts.`)
      if (o.mode && !at.mode) throw new Error(`Öffnung ${o.key}: mode passt nicht hierher, nur zu LEDs und Tastern im Deckel.`)
      if (o.mode && !((at.what === 'led' && (o.mode === 'hole' || o.mode === 'pipe')) || (at.what === 'switch' && (o.mode === 'pass' || o.mode === 'cap')))) throw new Error(`Öffnung ${o.key}: mode "${o.mode}" passt nicht. hole und pipe gelten für LEDs, pass und cap für Taster.`)
      if (o.strain_relief !== undefined && at.what !== 'terminal') throw new Error(`Öffnung ${o.key}: Eine Zugentlastung gibt es nur an Klemmen.`)
      const { label: old, ...rest } = next[o.key] ?? {}, label = o.label === undefined ? old : o.label || undefined
      next[o.key] = { ...rest, ...(label !== undefined ? { label } : {}), ...(o.on !== undefined ? { on: o.on } : {}), ...(o.show_label !== undefined ? { text: o.show_label } : {}), ...(o.clearance !== undefined ? { clearance: o.clearance } : {}), ...(o.mode ? { mode: o.mode } : {}), ...(o.strain_relief !== undefined ? { strain: o.strain_relief } : {}) }
    }
    s = { ...s, openings: next }
  }
  const cut = a.settings?.cutouts, tall = a.settings?.heights
  if (cut) s = { ...s, cuts: cut.map((c, i): CaseCut => {
    if (!c.diameter && !(c.width && c.height)) throw new Error(`settings.cutouts[${i}]: diameter oder width und height in mm angeben.`)
    return { id: 'c' + (i + 1), face: c.face, u: c.u ?? 0, v: c.v ?? 0, shape: c.diameter ? 'circle' : 'rect', w: c.diameter ?? c.width!, h: c.diameter ?? c.height! }
  }) }
  if (tall) {
    const bad = Object.keys(tall).filter(k => !res.boxes.some(x => x.ref === k))
    if (bad.length) throw new Error(`Bauteil ${bad.join(', ')} hat keinen Körper im Gehäuse oder gibt es nicht.`)
    s = { ...s, heights: Object.fromEntries(Object.entries({ ...s.heights, ...tall }).filter(([, v]) => v > 0)) }
  }
  if (a.domes) {
    const bad = Object.keys(a.domes).filter(k => !res.holes.some(h => h.key === k))
    if (bad.length) throw new Error(`Befestigungsloch ${bad.join(', ')} gibt es nicht. ${res.holes.length ? `Vorhanden: ${res.holes.map(h => h.key).join(', ')}.` : 'Die Platine hat keine; mit add_hole setzen.'}`)
    s = { ...s, domes: { ...s.domes, ...Object.fromEntries(Object.entries(a.domes).map(([k, on]) => [k, { on }])) } }
  }
  if (a.texts) {
    let list = [...s.texts]
    for (const t of a.texts) {
      const old = t.id ? list.find(x => x.id === t.id) : undefined
      if (t.id && !old) throw new Error(`Beschriftung „${t.id}" gibt es nicht. ${list.length ? `Vorhanden: ${list.map(x => `${x.id} („${x.text}")`).join(', ')}.` : 'Für eine neue id weglassen.'}`)
      if (t.remove) { if (!old) throw new Error('Zum Entfernen einer Beschriftung ihre id angeben.'); list = list.filter(x => x !== old); continue }
      if (!old && !t.text) throw new Error('Eine neue Beschriftung braucht text.')
      let id = 't1'; for (let i = 1; list.some(x => x.id === id); i++) id = 't' + (i + 1)
      const base: CaseText = old ?? { id, text: '', face: 'top', u: 0, v: 0, size: 6, rot: 0, depth: 0.6, mode: 'engraved', separate: false }
      const now: CaseText = { ...base, ...Object.fromEntries(Object.entries({ text: t.text, face: t.face, u: t.u, v: t.v, size: t.size, rot: t.rot, depth: t.depth, mode: t.mode, separate: t.inlay }).filter(([, v]) => v !== undefined)) }
      list = old ? list.map(x => x === old ? now : x) : [...list, now]
    }
    s = { ...s, texts: list }
  }
  if (a.vents === 'off') s = { ...s, ventsOn: false }
  else if (a.vents === 'suggest') { if (!res.ventSuggest.length) throw new Error('Kein Vorschlag für Lüftungsschlitze: Es ist kein warmes Bauteil bekannt oder kein Platz frei. Eigene Reihen als Liste angeben.'); s = { ...s, ventsOn: true, vents: res.ventSuggest } }
  else if (a.vents) s = { ...s, ventsOn: a.vents.length > 0, vents: a.vents.map((v, i): CaseVent => ({ id: 'v' + (i + 1), face: v.face, u: v.u ?? 0, v: v.v ?? 0, n: Math.round(v.count ?? 5), w: v.width ?? 1.6, l: v.length ?? 14, pitch: v.pitch ?? 3.6, along: v.along ?? 'u' })) }
  if (a.fan) s = { ...s, fan: { size: 30, face: 'back', u: 0, v: 0, ...s.fan, ...Object.fromEntries(Object.entries(a.fan).filter(([, v]) => v !== undefined)), on: a.fan.on ?? true } }
  return normalizeCase(s)
}

// ---------- Antwort ----------
/** Was die Rechnung nicht beurteilt; bei Netzspannung deutlich mehr */
function protection(b: Board, d: Done): string[] {
  const mains = mainsOf(b), hot = [...mains.hot.keys()].map(i => b.nets[i]).filter(Boolean), open = [...d.res.openings.filter(o => o.on).map(o => o.key), ...(d.s.ventsOn && d.s.vents.length ? ['Lüftungsschlitze'] : []), ...(d.s.cuts.length ? ['freie Ausschnitte'] : []), ...(d.s.fan?.on ? ['Lüfter'] : [])]
  return [
    ...(hot.length ? [`Netzspannung auf der Platine (${hot.slice(0, 6).join(', ')}): Der Schutz gegen Berühren ist nicht geprüft. Offen sind ${open.slice(0, 12).join(', ') || 'keine Öffnungen'}; Abstand von dort und von den Metallschrauben und Einsätzen zu den Netzteilen, Brandverhalten des Kunststoffs und Zugentlastung muss eine Fachkraft beurteilen. Nicht ohne diese Prüfung in Betrieb nehmen.`] : []),
    ...(!hot.length && mains.unclear.length ? [unclearText(b, mains.unclear) + ' Auch der Schutz gegen Berühren ist dann nicht geprüft.'] : []),
    'Schutzart (IP), Festigkeit und Brandverhalten sind nicht geprüft; Bauteile sind Quader aus Footprint und (oft geschätzter) Höhe.'
  ]
}
/** Teile, die nur das Fenster kennt */
const missingAddons = (s: CaseSettings) => s.addons.length ? [`Anbauteile aus STEP (${s.addons.map(a => a.name).join(', ')}) liest nur das BoardLab-Fenster; hier fehlen sie in Bild, Prüfung und Datei.`] : []
function report(b: Board, d: Done) {
  const { res, s, heat } = d, by = (l: string) => res.checks.filter(c => c.level === l).map(c => `${c.title}: ${c.detail}`)
  const warm = heat && heat.totalPower > 0
  return {
    saved_in_project: !!b.case, size_mm: { width: r1(res.size.w), depth: r1(res.size.d), height: r1(res.size.h) }, ...(res.full.w - res.size.w > 0.5 || res.full.d - res.size.d > 0.5 || res.full.h - res.size.h > 0.5 ? { size_with_attachments_mm: { width: r1(res.full.w), depth: r1(res.full.d), height: r1(res.full.h) } } : {}), parts: res.parts.map(p => ({ id: p.id, name: p.name, print: p.printNote })),
    checks: { errors: by('error'), warnings: by('warn'), not_checked: by('unknown'), ok: res.checks.filter(c => c.level === 'ok').length },
    notes: [...res.notes.filter(x => !/^Anbauteil /.test(x)), ...missingAddons(s), ...(s.foreign ? [`Im Fenster liegt das fremde Gehäuse „${s.foreign.name}" über der Platine und verdeckt dieses.`] : [])],
    heat: !heat ? { state: 'nicht geprüft', why: d.heatErr ?? 'nicht gerechnet' } : !warm ? { state: 'nicht geprüft', why: 'Keine Verlustleistung bekannt. In BoardLab im Schritt Thermik eintragen.', missing: heat.missing.map(m => m.text) }
      : { summary: heat.sentence, air_c: r1(heat.air), errors: heat.checks.filter(c => c.level === 'error').map(c => `${c.title}: ${c.detail}`), warnings: heat.checks.filter(c => c.level === 'warn').map(c => `${c.title}: ${c.detail}`), suggestions: heat.suggestions, missing: heat.missing.map(m => m.text) },
    not_checked: protection(b, d)
  }
}
const openingsOut = (d: Done) => d.res.openings.map(o => ({
  key: o.key, kind: o.what, where: o.kind === 'side' ? 'Seitenwand' : o.kind === 'bottom' ? 'Boden' : 'Deckel', on: o.on, size_mm: o.kind === 'side' ? [r1(o.width ?? 0), r1(o.z1 - o.z0)] : o.d ? r1(o.d) : [r1((o.hl ?? 0) * 2), r1((o.hw ?? 0) * 2)], ...(o.mode ? { mode: o.mode } : {}),
  ...(o.marks?.length ? { label: o.marks.map(m => m.text).join(' '), ...(o.marks.some(m => !m.ok) ? { label_missing: o.marks.find(m => !m.ok)!.why } : {}) } : {})
}))

async function view(b: Board, d: Done, a: Args): Promise<Shot> {
  const show = a.show ?? 'closed', from = (a.from ?? 'iso') as CaseFrom, w = await loadManifold(resourcePath('geometry') || undefined)
  const solids: Solid[] = show === 'board' ? [] : d.res.parts.map(p => ({ mesh: p.mesh, color: p.color, ...(show === 'open' && p.withLid ? { lift: d.res.size.h * 0.85 + 8 } : {}) }))
  if (show !== 'closed' || d.res.openings.some(o => o.on)) {
    const loops = b.outline.filter(l => l.length >= 3).map(l => l.map(p => [p.x, -p.y] as [number, number]))
    solids.push({ mesh: toMesh(new w.CrossSection(loops, 'EvenOdd').extrude(d.res.levels.T).translate([0, 0, -d.res.levels.T])), color: '#1f7a45' })
    for (const x of d.res.boxes) solids.push({ mesh: toMesh(w.Manifold.cube([2 * x.hl, 2 * x.hw, Math.max(0.05, x.z1 - x.z0)], true).rotate([0, 0, x.rot]).translate([x.c.x, x.c.y, (x.z0 + x.z1) / 2])), color: '#a9b0bb' })
  }
  const size = `${r1(d.res.size.w)} x ${r1(d.res.size.d)} x ${r1(d.res.size.h)} mm`.replaceAll('.', ',')
  const pic = drawCase(solids, from, a.size, `${show === 'board' ? 'Nur Platine, Gehäuse ' : ''}${size}, ${from === 'iso' ? 'von vorn rechts oben' : from === 'iso_back' ? 'von hinten links oben' : 'Blick auf: ' + FACE_LABEL[from]}`), { errors, warnings, not_checked } = report(b, d).checks
  return new Shot(pic.png, { show, from, width: pic.width, height: pic.height, size_mm: report(b, d).size_mm, legend: 'Schale und Deckel in ihren Farben, Platine grün, Bauteile graue Quader (Höhe oft geschätzt)', ...(errors.length ? { errors } : {}), ...(warnings.length || not_checked.length ? { open_points: `${warnings.length} Warnungen, ${not_checked.length} nicht geprüft: action "info" nennt sie.` } : {}), ...(missingAddons(d.s).length ? { notes: missingAddons(d.s) } : {}) })
}

async function write(s: Session, b: Board, d: Done, a: Args) {
  const format = a.format ?? '3mf', ext = '.' + format, test = a.part === 'test', bad = report(b, d).checks.errors
  const open = d.res.checks.filter(c => c.id === 'solid' && c.level !== 'ok')
  if (open.length && !test) throw new Error(`Nicht geschrieben: ${open.map(c => c.detail).join('; ')}. So ein Körper lässt sich nicht drucken.`)
  if (bad.length && !test && !a.despite_errors && format !== 'csv') throw new Error(`Nicht geschrieben, das Gehäuse hat Fehler: ${bad.join(' | ')} – mit action "change" beheben. Will der Nutzer die Datei trotzdem, despite_errors: true.`)
  if (d.s.addons.some(x => x.merge) && !test && format !== 'csv') throw new Error(`Nicht geschrieben: ${missingAddons(d.s)[0]} Die Datei bitte im Fenster ausgeben (Gehäuse, Ausgabe).`)
  if (test && (format === 'step' || format === 'csv')) throw new Error('Das Passstück gibt es als 3mf oder stl.')
  const name = b.name || 'Gehaeuse', stem = safeName(name) || 'Gehaeuse', all = d.res.parts
  const pick = a.part && !test ? all.filter(p => p.id === a.part || p.name === a.part) : all
  if (!pick.length) throw new Error(`Das Teil „${a.part}" gibt es nicht. Vorhanden: ${all.map(p => p.id).join(', ')}, test.`)
  const files: { name: string; make: () => string | Uint8Array }[] = [], w = await loadManifold(resourcePath('geometry') || undefined)
  let info = ''
  if (test) {
    const t = buildTestPiece(w, b, d.s); info = t.info
    files.push({ name: `${stem}_Passstueck${ext}`, make: () => format === 'stl' ? exportStl(t.part) : export3mf([t.part], 'Passstück') })
  } else if (format === 'csv') files.push({ name: `${stem}_Gehaeuse_Stueckliste.csv`, make: () => '\ufeff' + caseBomCsv(d.res.bom) })
  else if (format === 'stl') for (const p of pick) files.push({ name: `${stem}_${safeName(p.name)}.stl`, make: () => exportStl(p) })
  else {
    const own = `${stem}_${a.part ? safeName(pick[0].name) : 'Gehaeuse'}`
    // 3MF: was nicht zusammen auf eine Druckplatte passt, kommt in eine weitere Datei
    if (format === 'step') files.push({ name: own + ext, make: () => exportCaseStep(pick, name) })
    else { const plates = export3mfPlates(pick, name); plates.forEach((p, i) => files.push({ name: `${own}${plates.length > 1 ? `_Platte${i + 1}` : ''}${ext}`, make: () => p })) }
  }
  const where = a.path?.trim() ?? '', asFile = extname(where).toLowerCase() === ext
  if (asFile && files.length > 1 && format === 'stl') throw new Error('Bei stl entsteht je Teil eine Datei: einen Ordner angeben oder mit part ein Teil wählen.')
  if (!asFile && /^\.(3mf|stl|step|stp|csv)$/i.test(extname(where))) throw new Error(`Die Datei endet auf ${extname(where)}, format ist aber ${format}.`)
  const base = where || s.files.project || s.files.home(), dir = s.files.folder(asFile ? dirname(where) === '.' ? s.files.project || s.files.home() : dirname(where) : base)
  // alle Ziele prüfen, bevor die erste Datei geschrieben wird
  const to = files.map((f, i) => ({ ...f, path: s.files.target(asFile ? join(dir, files.length > 1 ? where.split(/[\\/]/).pop()!.replace(/(\.3mf)$/i, `_Platte${i + 1}$1`) : where.split(/[\\/]/).pop()!) : join(dir, f.name), [ext], a.overwrite) }))
  if (new Set(to.map(f => f.path.toLowerCase())).size < to.length) throw new Error('Zwei Teile ergäben denselben Dateinamen: mit part einzeln ausgeben.')
  const data = to.map(f => f.make())
  to.forEach((f, i) => s.files.write(f.path, data[i]))
  return {
    files: to.map(f => f.path), ...(info ? { info } : {}), ...(bad.length && !test ? { errors: bad } : {}),
    ...(format === 'step' ? { note: 'STEP in Einbaulage, passt zum STEP der Platine. Rundungen sind ebene Facetten; zum Drucken 3mf nehmen.' } : format === 'csv' ? {} : { note: (format === '3mf' && !test && files.length > 1 ? `Auf ${files.length} Druckplatten verteilt, je Platte eine Datei. ` : '') + 'Teile liegen in Drucklage. Maße sind Startwerte für eine 0,4-mm-Düse: vor dem ganzen Gehäuse das Passstück (part "test") drucken und Einsatz und Stecker probieren.' }),
    ...(d.s.addons.length ? { missing: missingAddons(d.s) } : {}), not_checked: protection(b, d)
  }
}

export async function enclosure(s: Session, a: Args): Promise<unknown> {
  const b = s.need(), edits = ['settings', 'reset', 'openings', 'domes', 'texts', 'vents', 'fan'] as const, used = edits.filter(k => a[k] !== undefined)
  if (a.action !== 'change' && used.length) throw new Error(`${used.join(', ')} gehört zu action "change". Nichts geändert.`)
  if (a.action === 'change') {
    if (!used.length) throw new Error(`change braucht mindestens eine Angabe: ${edits.join(', ')}.`)
    const s0 = a.reset ? defaultCase() : normalizeCase(b.case), now = await compute(b, s0, false)
    // Der Vorschlag für Schlitze richtet sich nach den übrigen Änderungen desselben Aufrufs (Wandmontage, Öffnungen)
    const half = a.vents === 'suggest' ? changed(s0, { ...a, vents: undefined }, now.res) : undefined, next = half ? changed(half, { action: 'change', vents: 'suggest' }, (await compute(b, half, false)).res) : changed(s0, a, now.res), done = await compute(b, next, true)
    // erst rechnen, dann übernehmen: Was sich nicht bauen lässt, landet nicht im Projekt
    const board = s.board = { ...b, case: next }; last = { ...done, board }
    return { changed: JSON.stringify(normalizeCase(b.case)) !== JSON.stringify(next) || !b.case, ...report(board, last), ...(a.settings?.cutouts || a.settings?.heights ? { settings: ownOut(next) } : {}), ...(a.openings ? { openings: openingsOut(last) } : {}), ...(next.texts.length && a.texts ? { texts: next.texts } : {}), next: 'Mit action "view" ansehen. Fehler und Warnungen dem Nutzer nennen; Strg+Z im Fenster nimmt die Änderung zurück.' }
  }
  const d = await compute(b, normalizeCase(b.case), a.action === 'info')
  if (a.action === 'view') return view(b, d, a)
  if (a.action === 'export') return write(s, b, d, a)
  return {
    ...report(b, d), settings: { ...settingsOut(d.s), ...ownOut(d.s) }, openings: openingsOut(d), holes: d.res.holes.map(h => ({ key: h.key, drill: r2(h.drill), thread: h.thread ?? null, dome: h.on })), ...(d.s.texts.length ? { texts: d.s.texts } : {}), ...(d.s.ventsOn ? { vents: d.s.vents } : {}), ...(d.s.fan?.on ? { fan: { ...d.s.fan, curve: fanCurve(d.s.fan).src } } : {}),
    shopping: d.res.bom.filter(l => l.kind === 'kauf').map(l => `${l.qty} × ${l.name}${l.spec ? ` (${l.spec})` : ''}`)
  }
}

export function registerCaseTool(tool: ToolFn, s: Session) {
  tool('enclosure', 'Gehäuse zum 3D-Drucken um die Platine: ansehen (view, Bild), einstellen (change: Deckel, Maße, Öffnungen für Stecker, Beschriftung, Lüftung), prüfen (info: Einstellungen, Fehler, Wärme) und als 3MF, STL oder STEP ausgeben (export).¦ Entsteht aus Umriss, Löchern, Bauteilhöhen und Steckern und folgt jeder Änderung der Platine. Gespeichert wird im Projekt wie im Schritt „Gehäuse"; Anbauteile und fremde Gehäuse aus STEP lädt nur das Fenster.', caseShape, a => enclosure(s, a), false)
}
