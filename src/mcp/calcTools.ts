// MCP-Werkzeuge der Rechner (Leiterbahn, Via, Impedanz, Abstand, Widerstände) sowie Lagenaufbau und Differenzpaar.
// Eigene Datei, damit die Werkzeugliste in tools.ts kurz bleibt; registriert über dieselbe tool()-Hilfe.
import { z } from 'zod'
import type { Session } from './session'

type Shape = Record<string, z.ZodTypeAny>
/** Was ein Werkzeug anfasst: true = liest nur; false = ändert das Projekt; 'replace' = ersetzt oder entfernt darin etwas; 'files' = schreibt Dateien, das Projekt bleibt */
export type ToolMode = boolean | 'files' | 'replace' | 'note'
/** Rechnen nur und legen das Ergebnis für das Gesamturteil an der Platine ab: Hat der Nutzer sie inzwischen geändert, gilt die Antwort trotzdem */
export const NOTES = new Set(['power_thermal', 'check_firmware'])
export type ToolFn = <T extends Shape>(name: string, description: string, shape: T, run: (a: z.infer<z.ZodObject<T>>) => unknown, mode?: ToolMode) => void

export function registerCalcTools(tool: ToolFn, s: Session) {
  tool('calc_trace', 'Leiterbahnbreite für einen Dauerstrom nach IPC-2221 (mm), mit Länge auch Abfall und Verlust, dazu Vias. Breiten immer hiermit rechnen¦; rise_without_plane_k = Erwärmung ohne Kupferfläche gegenüber; Kupfer und Dicke aus dem Projekt, sonst 35 µm außen, 17,5 µm innen, 1,6 mm.',
    {
      current: z.number().positive().max(1000).describe('¦Dauerstrom in A'), temp_rise: z.number().positive().max(200).optional().describe('¦zulässige Erwärmung über Umgebung in K, Standard 10'),
      copper_um: z.number().positive().optional().describe('¦Kupferdicke in µm (17,5 / 35 / 70)'), inner: z.boolean().optional().describe('¦Innenlage'),
      length_mm: z.number().positive().optional().describe('¦Bahnlänge'), ambient_c: z.number().min(-60).max(200).optional().describe('¦Standard 25'),
      via_drill: z.number().positive().optional().describe('¦Via-Bohrung in mm'), plating_um: z.number().positive().optional().describe('¦Hülsendicke in µm, Standard Projekt, sonst 18'), via_length_mm: z.number().positive().max(20).optional().describe('¦Länge des Vias in mm, Standard Platinendicke')
    }, a => s.calcTrace(a), true)
  tool('calc_impedance', 'Breite für einen Wellenwiderstand (target_ohm) oder Ω für eine Breite (width), einzeln oder als Differenzpaar. Mit layer aus dem Lagenaufbau, sonst height und er. assumptions: offene Fragen dem Nutzer stellen.¦ range_ohm: Spanne durch Fertigungstoleranzen.',
    {
      layer: z.string().optional().describe('¦"top", "bottom" oder z. B. "In2.Cu" – braucht ein offenes Projekt'), differential: z.boolean().optional(), target_ohm: z.number().positive().optional().describe('¦z. B. 50 einzeln, 90 USB, 100 Ethernet/LVDS'),
      width: z.number().positive().optional().describe('¦Breite in mm (statt target_ohm)'), gap: z.number().positive().optional().describe('¦freier Spalt im Paar in mm'),
      structure: z.enum(['microstrip', 'stripline']).optional().describe('¦ohne layer: außen oder innen'),
      height: z.number().positive().optional().describe('¦ohne layer: Abstand zur Fläche in mm'), height2: z.number().positive().optional().describe('¦Streifenleiter: Abstand nach unten, Standard wie height'),
      er: z.number().min(1).max(30).optional().describe('¦Dielektrizitätszahl, Standard 4,5'), copper_um: z.number().positive().max(1000).optional().describe('¦Kupferdicke in µm, Standard aus dem Projekt bzw. 35'),
      coplanar_gap: z.number().positive().max(100).optional().describe('¦Masse neben der Bahn: Abstand in mm')
    }, a => s.calcImpedance(a), true)
  tool('calc_clearance', 'Mindestabstand zwischen Leitern nach Spannung (IPC-2221); bei Netzspannung dazu Luft- und Kriechstrecken nach IEC 60664-1.',
    { volts: z.number().describe('¦Spannung zwischen den Leitern in V'), ac: z.boolean().optional().describe('Wechselspannung als Effektivwert¦ (Spitze = ×√2)'), where: z.enum(['outer', 'pads', 'solder_mask', 'coated', 'inner', 'high']).optional() }, a => s.calcClearance(a), true)
  tool('calc_resistors', 'Normwerte für Widerstände: nächster zu value, Spannungsteiler aus vin und vout, Rückführung eines Reglers aus vref und vout (R1 oben)¦, mit Abweichung und Querstrom.',
    {
      series: z.enum(['E6', 'E12', 'E24', 'E48', 'E96']).optional().describe('¦Standard E24'), value: z.union([z.string(), z.number()]).optional().describe('¦z. B. 5000, "4k7", "5,1 k"'),
      vin: z.number().positive().optional().describe('¦Eingang in V'), vout: z.number().positive().optional().describe('¦Ausgang in V'), vref: z.number().positive().optional().describe('Referenz des Reglers¦, z. B. 0.6, 0.8, 1.25'),
      sum_ohm: z.number().positive().optional().describe('¦R1 + R2 etwa (Standard 20 k beim Teiler, 100 k bei der Rückführung)'), count: z.number().int().min(1).max(20).optional().describe('¦Zahl der Vorschläge, Standard 5')
    }, a => s.calcResistors(a), true)
  tool('set_stackup', 'Lagenaufbau wählen, setzt auch das Innenkupfer.¦ Grundlage für calc_impedance. outer_um: 70 = dickes Außenkupfer für große Ströme, nennt den Mehrpreis. preview: nur ansehen.',
    { outer_um: z.union([z.literal(35), z.literal(70)]).optional(), inner_um: z.union([z.literal(15), z.literal(35), z.literal(70)]).optional().describe('¦Kupfer der Innenlagen in µm'), id: z.string().optional().describe('JLC04161H-7628 (-3313, -2116, -1080), JLC06161H (-7628, -1080), fr4-2l oder custom'), dielectrics: z.array(z.object({ h: z.number().positive(), er: z.number().min(1), kind: z.enum(['prepreg', 'core']).optional() })).optional().describe('¦nur bei custom: Schichten von oben nach unten'), preview: z.boolean().optional() }, a => s.setStackup(a))
  tool('set_diff_pair', 'Differenzpaar anlegen, ändern oder entfernen (z. B. USB D+/D−), samt Netzklasse; Maße in mm. Erkannte Paare wie USB_DP/USB_DM: nur name.',
    { name: z.string(), p: z.string().optional().describe('positives Netz'), n: z.string().optional().describe('negatives Netz'), gap: z.number().positive().optional().describe('Spalt in mm'), width: z.number().positive().optional().describe('Bahnbreite in mm'), skew: z.number().positive().optional().describe('erlaubter Längenunterschied in mm'), remove: z.boolean().optional() }, a => s.setDiffPair(a))
  tool('set_net_current', 'Dauerstrom eines Netzes in A eintragen; Verlegen und Bestellampel rechnen damit.¦ Ohne current: Eintrag löschen.',
    { net: z.string(), current: z.number().positive().optional() }, a => s.setNetCurrent(a))
  tool('set_net_voltage', 'Spannung eines Netzes in V eintragen, die nicht im Namen steht (VIN = 24); Prüfungen und Simulation rechnen damit.¦ Nur net: Eintrag löschen. Viele Netze in einem Aufruf: nets, null löscht.',
    { nets: z.record(z.string(), z.union([z.number(), z.array(z.number()), z.null()])).optional().describe('▸viele: {VIN: 24, VBAT: [10, 14.4]}'), net: z.string().optional(), volts: z.number().optional(), min: z.number().optional(), max: z.number().optional() }, a => { if (!a.nets === !a.net || a.nets && (a.volts ?? a.min ?? a.max) !== undefined) throw new Error('Entweder net mit volts oder nets mit mehreren: {"VIN": 24, "VBAT": [10, 14.4]}.'); return s.setNetVoltage(a.nets ? { nets: a.nets } : { ...a, net: a.net! }) })
}
