// MCP-Werkzeuge der Rechner (Leiterbahn, Via, Impedanz, Abstand, Widerstände) sowie Lagenaufbau und Differenzpaar.
// Eigene Datei, damit die Werkzeugliste in tools.ts kurz bleibt; registriert über dieselbe tool()-Hilfe.
import { z } from 'zod'
import type { Session } from './session'

type Shape = Record<string, z.ZodTypeAny>
/** Was ein Werkzeug anfasst: true = liest nur; false = ändert das Projekt; 'replace' = ersetzt oder entfernt darin etwas; 'files' = schreibt Dateien, das Projekt bleibt */
export type ToolMode = boolean | 'files' | 'replace'
export type ToolFn = <T extends Shape>(name: string, description: string, shape: T, run: (a: z.infer<z.ZodObject<T>>) => unknown, mode?: ToolMode) => void

export function registerCalcTools(tool: ToolFn, s: Session) {
  tool('calc_trace', 'Leiterbahnbreite für einen Dauerstrom nach IPC-2221 (mm), mit Länge auch Widerstand, Spannungsabfall und Verlust, dazu Belastbarkeit und Zahl der Vias. rise_without_plane_k = Erwärmung ohne Kupferfläche auf der Gegenseite. Breiten immer hiermit rechnen statt schätzen; Kupfer und Dicke kommen aus dem offenen Projekt, sonst 35 µm außen, 17,5 µm innen, 1,6 mm.',
    {
      current: z.number().positive().max(1000).describe('Dauerstrom in A'), temp_rise: z.number().positive().max(200).optional().describe('zulässige Erwärmung der Bahn über die Umgebung in °C (= K), Standard 10. „bei 20 °C Erwärmung" heißt temp_rise: 20'),
      copper_um: z.number().positive().optional().describe('Kupferdicke in µm (17,5 / 35 / 70)'), inner: z.boolean().optional().describe('Innenlage (kühlt schlechter); auf 2 Lagen wird außen gerechnet'),
      length_mm: z.number().positive().optional().describe('Länge der Bahn für Widerstand und Abfall'), ambient_c: z.number().min(-60).max(200).optional().describe('Umgebung in °C, Standard 25'),
      via_drill: z.number().positive().optional().describe('Via-Bohrung in mm'), plating_um: z.number().positive().optional().describe('Hülsendicke in µm, Standard aus dem Projekt, sonst 18 (JLC-Mindestmaß)'), via_length_mm: z.number().positive().max(20).optional().describe('Länge des Vias in mm, Standard Platinendicke')
    }, a => s.calcTrace(a), true)
  tool('calc_impedance', 'Breite für einen Wellenwiderstand (target_ohm) oder Ω für eine Breite (width), einzeln oder als Differenzpaar. Mit layer aus dem Lagenaufbau des Projekts, sonst aus height und er. Feldrechnung im Querschnitt; range_ohm ist die Spanne durch Fertigungstoleranzen, assumptions nennt Annahmen – offene Fragen darin dem Nutzer stellen.',
    {
      layer: z.string().optional().describe('"top", "bottom" oder z. B. "In2.Cu" – braucht ein offenes Projekt'), differential: z.boolean().optional(), target_ohm: z.number().positive().optional().describe('z. B. 50 einzeln, 90 USB, 100 Ethernet/LVDS'),
      width: z.number().positive().optional().describe('Breite in mm (statt target_ohm)'), gap: z.number().positive().optional().describe('freier Spalt im Paar in mm'),
      structure: z.enum(['microstrip', 'stripline']).optional().describe('ohne layer: Bahn außen über Fläche oder innen zwischen zwei Flächen'),
      height: z.number().positive().optional().describe('ohne layer: Abstand Bahn ↔ Fläche in mm (beim Streifenleiter nach oben)'), height2: z.number().positive().optional().describe('Streifenleiter: Abstand nach unten, Standard wie height'),
      er: z.number().min(1).max(30).optional().describe('Dielektrizitätszahl, Standard 4,5'), copper_um: z.number().positive().max(1000).optional().describe('Kupferdicke in µm, Standard aus dem Projekt bzw. 35'),
      coplanar_gap: z.number().positive().max(100).optional().describe('Masse auf derselben Lage neben der Bahn: freier Abstand in mm (senkt den Wert)')
    }, a => s.calcImpedance(a), true)
  tool('calc_clearance', 'Mindestabstand zwischen Leitern nach Spannung (IPC-2221 Tab. 6-1, mm) für blanke Bahnen, blanke Pads, unter Lötstopplack, mit Schutzlack, innen und große Höhe; bei Netzspannung dazu Luft- und Kriechstrecken nach IEC 60664-1.',
    { volts: z.number().describe('Spannung zwischen den Leitern in V'), ac: z.boolean().optional().describe('Wechselspannung als Effektivwert (Spitze = ×√2)'), where: z.enum(['outer', 'pads', 'solder_mask', 'coated', 'inner', 'high']).optional() }, a => s.calcClearance(a), true)
  tool('calc_resistors', 'Normwerte für Widerstände: nächster Wert zu value, Spannungsteiler aus vin und vout oder Rückführung eines Reglers aus vref und vout (R1 oben, R2 unten), mit Abweichung und Querstrom.',
    {
      series: z.enum(['E6', 'E12', 'E24', 'E48', 'E96']).optional().describe('Standard E24'), value: z.union([z.string(), z.number()]).optional().describe('z. B. 5000, "4k7", "5,1 k"'),
      vin: z.number().positive().optional().describe('Eingang in V'), vout: z.number().positive().optional().describe('Ausgang in V'), vref: z.number().positive().optional().describe('Referenz des Reglers, z. B. 0.6, 0.8, 1.25'),
      sum_ohm: z.number().positive().optional().describe('R1 + R2 etwa (Standard 20 k beim Teiler, 100 k bei der Rückführung)'), count: z.number().int().min(1).max(20).optional().describe('Zahl der Vorschläge, Standard 5')
    }, a => s.calcResistors(a), true)
  tool('set_stackup', 'Lagenaufbau wählen (Grundlage für calc_impedance); setzt auch das Innenkupfer. get_rules zeigt den aktuellen, preview: true zeigt nur die Änderung.',
    { id: z.string().describe('JLC04161H-7628, JLC04161H-3313, JLC04161H-2116, JLC04161H-1080, JLC06161H, JLC06161H-7628, JLC06161H-1080, fr4-2l oder custom'), dielectrics: z.array(z.object({ h: z.number().positive(), er: z.number().min(1), kind: z.enum(['prepreg', 'core']).optional() })).optional().describe('nur bei custom: Schichten von oben nach unten'), preview: z.boolean().optional() }, a => s.setStackup(a))
  tool('set_diff_pair', 'Differenzpaar anlegen, ändern oder entfernen (z. B. USB D+/D−), samt eigener Netzklasse; Maße in mm. Erkannte Paare wie USB_DP/USB_DM genügen mit name.',
    { name: z.string(), p: z.string().optional().describe('positives Netz'), n: z.string().optional().describe('negatives Netz'), gap: z.number().positive().optional().describe('Spalt in mm'), width: z.number().positive().optional().describe('Bahnbreite in mm'), skew: z.number().positive().optional().describe('erlaubter Längenunterschied in mm'), remove: z.boolean().optional() }, a => s.setDiffPair(a))
  tool('set_net_current', 'Dauerstrom eines Netzes in A eintragen; Verlegen, „Strom je Leiterbahn" und die Bestellampel rechnen damit. Ohne current wird der Eintrag gelöscht.',
    { net: z.string().describe('Netzname, z. B. "VIN"'), current: z.number().positive().optional().describe('Dauerstrom in A; weglassen = Eintrag löschen') }, a => s.setNetCurrent(a))
}
